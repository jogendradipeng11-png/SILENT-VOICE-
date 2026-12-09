import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { WebSocketServer, WebSocket } from 'ws';

const PORT = Number(process.env.PORT) || 3000;
const app = express();

// Trust Render / reverse-proxy headers (HTTPS termination, X-Forwarded-For)
app.set('trust proxy', 1);
app.use(express.json({ limit: '25mb' }));

type RequestedProvider = 'auto' | 'gemini' | 'grok' | 'local';
type ResolvedProvider = 'gemini' | 'grok' | 'local';

const ALLOWED_PROVIDERS = new Set<RequestedProvider>(['auto', 'gemini', 'grok', 'local']);

function normalizeProvider(raw: unknown): RequestedProvider {
  if (typeof raw === 'string' && ALLOWED_PROVIDERS.has(raw as RequestedProvider)) {
    return raw as RequestedProvider;
  }
  return 'auto';
}

function getGrokApiKey(): string | undefined {
  return process.env.GROK_API_KEY?.trim() || process.env.XAI_API_KEY?.trim() || undefined;
}

function getValidatedLocalModelUrl(): string | null {
  const raw = process.env.LOCAL_MODEL_URL?.trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return raw.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function getProviderAvailability() {
  const gemini = Boolean(process.env.GEMINI_API_KEY?.trim());
  const grok = Boolean(getGrokApiKey());
  const local = Boolean(getValidatedLocalModelUrl());
  return {
    gemini,
    grok,
    local,
    onDeviceCache: true,
  };
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isTransientApiError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('high demand') ||
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('ECONNRESET') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('fetch failed')
  );
}

async function withGeminiRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries && isTransientApiError(err)) {
        const delayMs = 650 * Math.pow(2, attempt);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

/**
 * Calls gemini-4-hydrogen first, and automatically falls back to free-tier gemini-3.1-flash-lite
 * if gemini-4-hydrogen hits a transient 429/503 burst, keeping lip-reading and sign translation ultra-fast.
 */
async function generateGeminiJsonWithFallback(
  ai: GoogleGenAI,
  contents: Parameters<GoogleGenAI['models']['generateContent']>[0]['contents'],
  responseSchema: Record<string, unknown>
): Promise<Record<string, unknown>> {
  try {
    const response = await withGeminiRetry(
      () =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema,
          },
        }),
      1
    );
    return extractJsonObject(response.text ?? '{}');
  } catch (err) {
    if (!isTransientApiError(err)) {
      throw err;
    }
    const fallbackResponse = await withGeminiRetry(
      () =>
        ai.models.generateContent({
          model: 'gemini-3.1-flash-lite',
          contents,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
            responseMimeType: 'application/json',
            responseSchema,
          },
        }),
      1
    );
    return extractJsonObject(fallbackResponse.text ?? '{}');
  }
}

function formatReadableError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  if (!raw) return fallback;
  if (raw.includes('503') || raw.includes('UNAVAILABLE') || raw.includes('high demand')) {
    return 'AI service is temporarily busy. Please try again in a moment — offline mode remains ready.';
  }
  if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED')) {
    return 'AI rate limit reached momentarily. Please wait a few seconds and try again.';
  }
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED')) {
    return 'Server AI key needs attention in Settings > Secrets. Offline mode remains available.';
  }
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string } };
    if (parsed?.error?.message) return parsed.error.message;
  } catch {
    // Plain string message
  }
  return raw.slice(0, 220);
}

function extractJsonObject(rawText: string): Record<string, unknown> {
  const trimmed = rawText.trim();
  const cleaned = trimmed
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    const first = cleaned.indexOf('{');
    const last = cleaned.lastIndexOf('}');
    if (first >= 0 && last > first) {
      return JSON.parse(cleaned.slice(first, last + 1)) as Record<string, unknown>;
    }
    throw new Error('Model returned an invalid JSON payload.');
  }
}

async function callOpenAICompatibleJson(options: {
  endpointUrl: string;
  apiKey?: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  imageDataUrls?: string[];
}): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (options.apiKey) {
    headers.Authorization = `Bearer ${options.apiKey}`;
  }

  const userContent =
    options.imageDataUrls && options.imageDataUrls.length > 0
      ? [
          ...options.imageDataUrls.map((url) => ({
            type: 'image_url',
            image_url: { url },
          })),
          { type: 'text', text: options.userPrompt },
        ]
      : options.userPrompt;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 28_000);

  try {
    const response = await fetch(options.endpointUrl, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model: options.model,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: options.systemPrompt },
          { role: 'user', content: userContent },
        ],
      }),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(
        `Provider returned HTTP ${response.status}${errText ? `: ${errText.slice(0, 180)}` : ''}`
      );
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = payload.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error('Provider returned an empty response.');
    }
    return extractJsonObject(content);
  } finally {
    clearTimeout(timer);
  }
}

function resolveProviderOrder(requested: RequestedProvider): ResolvedProvider[] {
  const avail = getProviderAvailability();
  if (requested !== 'auto') {
    if (!avail[requested]) {
      throw new Error(
        `The "${requested}" provider is not configured on the server. Add its server environment variable in Render or AI Studio Secrets, or switch to Auto / Offline Cache.`
      );
    }
    return [requested];
  }

  const order: ResolvedProvider[] = [];
  if (avail.gemini) order.push('gemini');
  if (avail.grok) order.push('grok');
  if (avail.local) order.push('local');

  if (order.length === 0) {
    throw new Error(
      'No server-side AI provider is configured (GEMINI_API_KEY, GROK_API_KEY, or LOCAL_MODEL_URL). Using on-device offline cache.'
    );
  }
  return order;
}

async function runWithProviderFallback<T>(
  requested: RequestedProvider,
  runner: (provider: ResolvedProvider) => Promise<T>
): Promise<{ data: T; providerUsed: ResolvedProvider }> {
  const order = resolveProviderOrder(requested);
  let lastError: unknown = null;
  for (const provider of order) {
    try {
      const data = await runner(provider);
      return { data, providerUsed: provider };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('All configured AI providers failed.');
}

app.get('/api/health', (_req, res) => {
  const providers = getProviderAvailability();
  res.json({
    status: 'ok',
    onlineAiAvailable: providers.gemini || providers.grok || providers.local,
    providers,
  });
});

interface LipReadRequestBody {
  frames?: unknown;
  targetLanguage?: string;
  languageName?: string;
  cameraFacing?: unknown;
  provider?: unknown;
  userLearnedPhrases?: unknown;
  recentHistory?: unknown;
  detectedKinematics?: {
    avgAperture?: number;
    peakAperture?: number;
    motionDirection?: string;
    syllableBursts?: number;
    detectedGesture?: string;
    faceExpression?: string;
    signLanguageCue?: string;
  };
}

app.post('/api/lip-read', async (req, res) => {
  try {
    const body = req.body as LipReadRequestBody;
    const rawFrames = Array.isArray(body.frames) ? body.frames : [];
    const targetLanguage = typeof body.targetLanguage === 'string' ? body.targetLanguage.slice(0, 24) : 'en-IN';
    const languageName = typeof body.languageName === 'string' ? body.languageName.slice(0, 80) : 'English';
    const cameraFacing = body.cameraFacing === 'environment' ? 'back camera (reading another person)' : 'front camera (self-communication)';
    const requestedProvider = normalizeProvider(body.provider);

    if (rawFrames.length === 0 || rawFrames.length > 6) {
      res.status(400).json({ error: 'Provide between 1 and 6 camera frames for face, lip, and sign language analysis.' });
      return;
    }

    const imageParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];
    const validDataUrls: string[] = [];
    for (const f of rawFrames) {
      if (typeof f !== 'string' || f.length > 2_500_000) {
        res.status(400).json({ error: 'Invalid or oversized frame payload.' });
        return;
      }
      const match = f.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
      if (!match) {
        res.status(400).json({ error: 'Frames must be base64-encoded JPEG, PNG, or WebP images.' });
        return;
      }
      imageParts.push({
        inlineData: {
          mimeType: match[1],
          data: match[2],
        },
      });
      validDataUrls.push(f);
    }

    const learnedPhrases = Array.isArray(body.userLearnedPhrases)
      ? body.userLearnedPhrases.filter((p): p is string => typeof p === 'string').slice(0, 25)
      : [];
    const recentHistory = Array.isArray(body.recentHistory)
      ? body.recentHistory.filter((p): p is string => typeof p === 'string').slice(0, 8)
      : [];
    const kin = body.detectedKinematics ?? {};

    const promptText = [
      'You are an ultra-fast assistive visual speech (lip-reading), complete facial expression, and Sign Language (Indian Sign Language ISL & American Sign Language ASL) interpreter helping a person who cannot speak or write communicate in real time across ALL 200+ languages of India (all 22 Eighth Schedule official languages plus regional/state/tribal languages like Bhojpuri, Rajasthani, Haryanvi, Tulu, Kodava, Khasi, Mizo, Garo, Gondi, Bhili, Chhattisgarhi, Awadhi, Nagamese, Ladakhi, etc.) and all world languages.',
      `Camera source: ${cameraFacing}. Analyze the ${imageParts.length} chronological full-frame images examining: (1) lip & mouth shapes, (2) complete facial expression (eyes, eyebrows, cheeks, emotion, urgency/pain/smile), and (3) hand/arm Sign Language (ISL & ASL handshapes, finger positions, palm orientation, and cultural gestures).`,
      `Output the most likely intended phrase in ${languageName} (locale ${targetLanguage}) using its authentic native script (or natural local spelling if Latin-written).`,
      learnedPhrases.length > 0
        ? `User's personally trained phrases (strongly prioritize matching if lips/signs align): ${learnedPhrases.join(' | ')}`
        : '',
      recentHistory.length > 0 ? `Recent conversation context: ${recentHistory.join(' ; ')}` : '',
      `Measured on-device kinematics: avgAperture=${Number(kin.avgAperture ?? 0).toFixed(2)}, peakAperture=${Number(kin.peakAperture ?? 0).toFixed(2)}, syllables=${Number(kin.syllableBursts ?? 0)}, motion=${String(kin.motionDirection ?? 'steady')}, gesture=${String(kin.detectedGesture ?? 'None')}, faceCue=${String(kin.faceExpression ?? 'Neutral')}, signCue=${String(kin.signLanguageCue ?? 'None')}.`,
      'Recognize ISL & ASL signs (e.g., water cup/W-chin, help fist-on-palm, thank you chin-out, food fingers-to-mouth, pain pointing/grimace, yes nod/fist-nod, no head-shake/index-middle-tap, namaste joined palms, stop/wait raised palm, family/phone handshape) combined with full facial expression and lip shapes.',
      'Return strict JSON with keys:',
      '- transcript (string): natural, non-empty phrase in target language that best matches the observed lip shapes, face expression, and signs (NEVER return an empty string)',
      '- englishMeaning (string): concise English meaning',
      `- writtenAnswer (string): A clear, warm, helpful written reply / answer in ${languageName} responding directly to what the person just mouthed or signed (if they asked a question, answer it clearly; if they stated a need, confirm and assist clearly)`,
      `- suggestedReplies (array of 3 strings): 3 short natural written replies in ${languageName} ready to tap, speak aloud, or send on WhatsApp`,
      '- visemeSequence (string): concise observed lip movement cue',
      '- faceExpression (string): concise complete facial expression description (eyes, eyebrows, emotion/tone)',
      '- signLanguage (string): concise ISL/ASL hand sign or gesture recognized (or "None")',
      '- gesture (string): short gesture summary',
      '- fastExplanation (string): 1 short, warm, clear sentence explaining the combined face expression, lip movement, and sign meaning for instant fast read-aloud',
      '- confidence (integer 0-100)',
      '- alternatives (array of 3 short alternative phrases in target language)',
    ]
      .filter(Boolean)
      .join('\n');

    const { data, providerUsed } = await runWithProviderFallback(requestedProvider, async (provider) => {
      if (provider === 'gemini') {
        const ai = getGeminiClient();
        return generateGeminiJsonWithFallback(
          ai,
          {
            parts: [...imageParts, { text: promptText }],
          },
          {
            type: Type.OBJECT,
            properties: {
              transcript: { type: Type.STRING },
              englishMeaning: { type: Type.STRING },
              writtenAnswer: { type: Type.STRING },
              suggestedReplies: { type: Type.ARRAY, items: { type: Type.STRING } },
              visemeSequence: { type: Type.STRING },
              faceExpression: { type: Type.STRING },
              signLanguage: { type: Type.STRING },
              gesture: { type: Type.STRING },
              fastExplanation: { type: Type.STRING },
              confidence: { type: Type.INTEGER },
              alternatives: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: [
              'transcript',
              'englishMeaning',
              'writtenAnswer',
              'suggestedReplies',
              'visemeSequence',
              'faceExpression',
              'signLanguage',
              'gesture',
              'fastExplanation',
              'confidence',
              'alternatives',
            ],
          }
        );
      }

      if (provider === 'grok') {
        return callOpenAICompatibleJson({
          endpointUrl: 'https://api.x.ai/v1/chat/completions',
          apiKey: getGrokApiKey(),
          model: process.env.GROK_VISION_MODEL?.trim() || 'grok-2-vision-1212',
          systemPrompt: 'You are a fast assistive lip-reading, complete facial expression, and ISL/ASL sign language JSON API. Always respond with valid JSON only.',
          userPrompt: promptText,
          imageDataUrls: validDataUrls,
        });
      }

      const localBase = getValidatedLocalModelUrl();
      if (!localBase) throw new Error('LOCAL_MODEL_URL is not configured.');
      return callOpenAICompatibleJson({
        endpointUrl: `${localBase}/chat/completions`,
        apiKey: process.env.LOCAL_MODEL_API_KEY?.trim() || undefined,
        model: process.env.LOCAL_MODEL_NAME?.trim() || 'llama3.2-vision',
        systemPrompt: 'You are a fast assistive lip-reading, complete facial expression, and ISL/ASL sign language JSON API. Always respond with valid JSON only.',
        userPrompt: promptText,
        imageDataUrls: validDataUrls,
      });
    });

    const cleanTranscript =
      typeof data.transcript === 'string' && data.transcript.trim().length > 0
        ? data.transcript.trim()
        : typeof data.englishMeaning === 'string' && data.englishMeaning.trim().length > 0
        ? data.englishMeaning.trim()
        : 'Hello, I understand you.';

    const cleanWrittenAnswer =
      typeof data.writtenAnswer === 'string' && data.writtenAnswer.trim().length > 0
        ? data.writtenAnswer.trim()
        : typeof data.fastExplanation === 'string' && data.fastExplanation.trim().length > 0
        ? data.fastExplanation.trim()
        : `Understood: ${cleanTranscript}`;

    const cleanSuggestedReplies = Array.isArray(data.suggestedReplies)
      ? data.suggestedReplies.filter((r): r is string => typeof r === 'string' && r.trim().length > 0).slice(0, 4)
      : [];

    res.json({
      ...data,
      transcript: cleanTranscript,
      englishMeaning:
        typeof data.englishMeaning === 'string' && data.englishMeaning.trim().length > 0
          ? data.englishMeaning.trim()
          : cleanTranscript,
      writtenAnswer: cleanWrittenAnswer,
      suggestedReplies: cleanSuggestedReplies,
      alternatives: Array.isArray(data.alternatives)
        ? data.alternatives.filter((a): a is string => typeof a === 'string' && a.trim().length > 0).slice(0, 3)
        : [],
      confidence:
        typeof data.confidence === 'number' && Number.isFinite(data.confidence)
          ? Math.max(10, Math.min(100, Math.round(data.confidence)))
          : 78,
      providerUsed,
    });
  } catch (err: unknown) {
    const rawMsg = err instanceof Error ? err.message : '';
    const status = rawMsg.includes('not configured') ? 503 : 500;
    res.status(status).json({ error: formatReadableError(err, 'Online lip-reading request failed.') });
  }
});

app.post('/api/jarvis-explain', async (req, res) => {
  try {
    const {
      phrase,
      languageCode,
      languageName,
      visemeSequence,
      gesture,
      faceExpression,
      signLanguage,
      contextMode,
      provider,
    } = req.body as {
      phrase?: string;
      languageCode?: string;
      languageName?: string;
      visemeSequence?: string;
      gesture?: string;
      faceExpression?: string;
      signLanguage?: string;
      contextMode?: 'lip-output' | 'heard-caption' | 'training';
      provider?: unknown;
    };

    if (!phrase || typeof phrase !== 'string' || phrase.trim().length === 0) {
      res.status(400).json({ error: 'Provide a phrase for Jarvis to explain.' });
      return;
    }

    const cleanPhrase = phrase.trim().slice(0, 600);
    const langName = typeof languageName === 'string' ? languageName.slice(0, 80) : 'English';
    const langCode = typeof languageCode === 'string' ? languageCode.slice(0, 24) : 'en-IN';
    const visemeInfo = typeof visemeSequence === 'string' ? visemeSequence.slice(0, 200) : '';
    const gestureInfo = typeof gesture === 'string' ? gesture.slice(0, 120) : '';
    const faceInfo = typeof faceExpression === 'string' ? faceExpression.slice(0, 160) : '';
    const signInfo = typeof signLanguage === 'string' ? signLanguage.slice(0, 160) : '';
    const modeLabel = contextMode ?? 'lip-output';
    const requestedProvider = normalizeProvider(provider);

    const prompt = [
      'You are Jarvis, a fast, calm, empathetic assistive communication guide built into SilentVoice for people who communicate via complete facial expressions, lip-reading, and Sign Language (ISL & ASL) across ALL 200+ Indian languages and all world languages.',
      `Context: ${modeLabel === 'heard-caption' ? 'Someone nearby just spoke this phrase and the hearing-impaired user wants Jarvis to explain it clearly and suggest replies.' : modeLabel === 'training' ? 'The user is training their personal lip, face, and sign model on this phrase and wants clear coaching.' : 'The user just mouthed, expressed, or signed this phrase and wants Jarvis to explain its full meaning, complete face expression, lip movement, and sign language clearly.'}`,
      `Phrase: "${cleanPhrase}"`,
      `Target Language: ${langName} (${langCode})`,
      visemeInfo ? `Observed Lip Movement: ${visemeInfo}` : '',
      faceInfo ? `Observed Complete Face Expression: ${faceInfo}` : '',
      signInfo && signInfo !== 'None' ? `Observed Sign Language (ISL/ASL): ${signInfo}` : '',
      gestureInfo && gestureInfo !== 'None' ? `Observed Gesture: ${gestureInfo}` : '',
      'Return strict JSON with keys:',
      '1) plainMeaning (string): Clear, simple explanation of what this phrase communicates.',
      '2) pronunciationGuide (string): Easy-to-read Latin syllable pronunciation guide.',
      '3) faceExpressionGuide (string): Complete face explanation covering eyes, eyebrows, cheeks, and emotional tone.',
      '4) signLanguageGuide (string): Clear Indian Sign Language (ISL) and ASL hand-sign explanation for this phrase.',
      '5) lipMovementGuide (array of 3 strings): 3 concise step-by-step mouth/lip shapes (visemes) for lip-reading.',
      '6) gestureTip (string): One practical companion gesture tip.',
      `7) suggestedReplies (array of 3 strings): 3 short natural follow-up replies in ${langName}.`,
    ]
      .filter(Boolean)
      .join('\n');

    const { data, providerUsed } = await runWithProviderFallback(requestedProvider, async (prov) => {
      if (prov === 'gemini') {
        const ai = getGeminiClient();
        const response = await withGeminiRetry(() =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: prompt,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  plainMeaning: { type: Type.STRING },
                  pronunciationGuide: { type: Type.STRING },
                  faceExpressionGuide: { type: Type.STRING },
                  signLanguageGuide: { type: Type.STRING },
                  lipMovementGuide: { type: Type.ARRAY, items: { type: Type.STRING } },
                  gestureTip: { type: Type.STRING },
                  suggestedReplies: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: [
                  'plainMeaning',
                  'pronunciationGuide',
                  'faceExpressionGuide',
                  'signLanguageGuide',
                  'lipMovementGuide',
                  'gestureTip',
                  'suggestedReplies',
                ],
              },
            },
          })
        );
        return JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
      }

      if (prov === 'grok') {
        return callOpenAICompatibleJson({
          endpointUrl: 'https://api.x.ai/v1/chat/completions',
          apiKey: getGrokApiKey(),
          model: process.env.GROK_TEXT_MODEL?.trim() || 'grok-3-mini',
          systemPrompt: 'You are Jarvis, a fast assistive communication guide for face, lips, and sign language. Respond with strict JSON only.',
          userPrompt: prompt,
        });
      }

      const localBase = getValidatedLocalModelUrl();
      if (!localBase) throw new Error('LOCAL_MODEL_URL is not configured.');
      return callOpenAICompatibleJson({
        endpointUrl: `${localBase}/chat/completions`,
        apiKey: process.env.LOCAL_MODEL_API_KEY?.trim() || undefined,
        model: process.env.LOCAL_MODEL_NAME?.trim() || 'llama3.2-vision',
        systemPrompt: 'You are Jarvis, a fast assistive communication guide for face, lips, and sign language. Respond with strict JSON only.',
        userPrompt: prompt,
      });
    });

    res.json({
      phrase: cleanPhrase,
      languageName: langName,
      languageCode: langCode,
      ...data,
      mode: 'online-jarvis',
      providerUsed,
    });
  } catch (err: unknown) {
    const rawMsg = err instanceof Error ? err.message : '';
    const status = rawMsg.includes('not configured') ? 503 : 500;
    res.status(status).json({ error: formatReadableError(err, 'Jarvis Explain request failed.') });
  }
});

app.post('/api/translate', async (req, res) => {
  try {
    const { text, sourceLanguage, targetLanguage, targetLanguageName, languageName, provider } = req.body as {
      text?: string;
      sourceLanguage?: string;
      targetLanguage?: string;
      targetLanguageName?: string;
      languageName?: string;
      provider?: unknown;
    };

    if (!text || typeof text !== 'string' || text.trim().length === 0) {
      res.status(400).json({ error: 'Text to translate is required.' });
      return;
    }

    const cleanText = text.trim().slice(0, 1000);
    const rawLangName =
      typeof targetLanguageName === 'string' && targetLanguageName.trim()
        ? targetLanguageName
        : typeof languageName === 'string' && languageName.trim()
        ? languageName
        : 'English';
    const langName = rawLangName.slice(0, 60);
    const langCode = typeof targetLanguage === 'string' ? targetLanguage.slice(0, 20) : 'en-IN';
    const src = typeof sourceLanguage === 'string' ? sourceLanguage.slice(0, 60) : 'auto-detected language';
    const requestedProvider = normalizeProvider(provider);

    const prompt = `Translate the following assistive communication phrase from ${src} into natural, clear ${langName} (${langCode}). Return strict JSON with keys: translatedText (string) and transliteration (string, optional Latin phonetic guide or empty string).\n\nPhrase: "${cleanText}"`;

    const { data, providerUsed } = await runWithProviderFallback(requestedProvider, async (prov) => {
      if (prov === 'gemini') {
        const ai = getGeminiClient();
        const response = await withGeminiRetry(() =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: prompt,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  translatedText: { type: Type.STRING },
                  transliteration: { type: Type.STRING },
                },
                required: ['translatedText', 'transliteration'],
              },
            },
          })
        );
        return JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
      }

      if (prov === 'grok') {
        return callOpenAICompatibleJson({
          endpointUrl: 'https://api.x.ai/v1/chat/completions',
          apiKey: getGrokApiKey(),
          model: process.env.GROK_TEXT_MODEL?.trim() || 'grok-3-mini',
          systemPrompt: 'You are a multilingual assistive translator. Respond with strict JSON only.',
          userPrompt: prompt,
        });
      }

      const localBase = getValidatedLocalModelUrl();
      if (!localBase) throw new Error('LOCAL_MODEL_URL is not configured.');
      return callOpenAICompatibleJson({
        endpointUrl: `${localBase}/chat/completions`,
        apiKey: process.env.LOCAL_MODEL_API_KEY?.trim() || undefined,
        model: process.env.LOCAL_MODEL_NAME?.trim() || 'llama3.2-vision',
        systemPrompt: 'You are a multilingual assistive translator. Respond with strict JSON only.',
        userPrompt: prompt,
      });
    });

    res.json({
      ...data,
      providerUsed,
    });
  } catch (err: unknown) {
    const rawMsg = err instanceof Error ? err.message : '';
    const status = rawMsg.includes('not configured') ? 503 : 500;
    res.status(status).json({ error: formatReadableError(err, 'Translation request failed.') });
  }
});

const ALLOWED_SIGN_POSES = [
  'namaste',
  'hello_salute',
  'wave',
  'nod_yes',
  'shake_no',
  'drink_water',
  'eat_food',
  'help_lift',
  'thank_you',
  'please_chest',
  'sorry',
  'pain',
  'doctor',
  'hospital_cross',
  'call_phone',
  'wait_palm',
  'come_here',
  'go_away',
  'home',
  'family',
  'mother_chin',
  'father_forehead',
  'friend_hook',
  'name_tap',
  'work_tap',
  'school_clap',
  'want_pull',
  'need_bend',
  'like_pull',
  'more_tap',
  'finish_flip',
  'understand',
  'speak_slowly',
  'question',
  'where_wag',
  'what_palms',
  'who_chin',
  'when_circle',
  'why_forehead',
  'how_roll',
  'point_self',
  'point_you',
  'love_heart',
  'good_thumb',
  'money',
  'restroom',
  'sleep',
  'time_watch',
  'fingerspell',
  'open_explain',
] as const;

app.post('/api/speech-to-sign', async (req, res) => {
  try {
    const { sentence, sourceLanguageName, targetUserLanguageName, signSystem, provider } = req.body as {
      sentence?: string;
      sourceLanguageName?: string;
      targetUserLanguageName?: string;
      signSystem?: string;
      provider?: unknown;
    };

    if (!sentence || typeof sentence !== 'string' || sentence.trim().length === 0) {
      res.status(400).json({ error: 'Provide a sentence to convert into Sign Language.' });
      return;
    }

    const cleanSentence = sentence.trim().slice(0, 600);
    const srcLang = typeof sourceLanguageName === 'string' && sourceLanguageName.trim()
      ? sourceLanguageName.slice(0, 80)
      : 'Any of 208 Indian & World Languages';
    const replyLang =
      typeof (req.body as { replyLanguageName?: unknown }).replyLanguageName === 'string' &&
      (req.body as { replyLanguageName?: string }).replyLanguageName!.trim()
        ? (req.body as { replyLanguageName: string }).replyLanguageName.slice(0, 80)
        : srcLang;
    const userLang =
      typeof targetUserLanguageName === 'string' && targetUserLanguageName.trim()
        ? targetUserLanguageName.slice(0, 80)
        : replyLang;
    const targetSignSystem = signSystem === 'ASL' ? 'ASL' : 'ISL';
    const requestedProvider = normalizeProvider(provider);

    const prompt = [
      `You are a HandSpeak-trained ${targetSignSystem === 'ISL' ? 'Indian Sign Language (ISL)' : 'American Sign Language (ASL)'} linguist, polyglot of ALL 208 Indian languages (including official, regional, and tribal languages such as Bhojpuri, Maithili, Santali, Tulu, Kashmiri, Marwari, Manipuri, Khasi, Mizo, Odia, Assamese, Gondi, Konkani, Dogri, Rajasthani, Chhattisgarhi, Haryanvi, Garhwali, Kumaoni, Bengali, Tamil, Telugu, Malayalam, Kannada, Marathi, Gujarati, Punjabi, Urdu, Nepali, etc.) and all world languages, and a 3D Sign Animator choreographer helping a deaf / sign-language user understand another person's voice or written message.`,
      `Input sentence (hinted language: ${srcLang} — auto-detect the true spoken/written language if different): "${cleanSentence}"`,
      `Apply HandSpeak's 5 Sign Language Parameters (Handshape, Location, Movement, Palm Orientation, and Non-Manual Signals / Facial Grammar) and authentic ${targetSignSystem} Topic-Comment syntax:`,
      '- For WH-questions (WHO, WHAT, WHERE, WHEN, WHY, HOW), place the WH-sign at the END of the clause using its dedicated pose (where_wag, what_palms, who_chin, when_circle, why_forehead, how_roll) with questionType="wh" (furrowed eyebrows).',
      '- For Yes/No questions (Are you..., Did you..., Can you...), set questionType="yes-no" (raised eyebrows + slight forward lean) on the final clause.',
      '- Use specific dictionary poses whenever matching (hello_salute for ASL Hello, namaste for ISL Namaste, please_chest for Please, sorry for Sorry, name_tap for Name, friend_hook for Friend, work_tap for Work, school_clap for School, hospital_cross for Hospital, want_pull for Want, need_bend for Need, like_pull for Like, more_tap for More, finish_flip for Finish/Done, mother_chin for Mother, father_forehead for Father).',
      '- For proper nouns, names, or numbers, use pose="fingerspell" with uppercase characters in fingerspellLetters (our 3D Man articulates every A-Z letter and 0-9 digit!).',
      `Each step MUST pick the exact closest pose from this list: ${ALLOWED_SIGN_POSES.join(', ')}.`,
      'Return strict JSON with keys:',
      '- detectedLanguage (string): The exact Indian or world language detected in the input sentence.',
      '- englishMeaning (string): Clear plain English translation of the complete sentence.',
      `- userLanguageTranslation (string): Natural, accurate translation of the complete sentence into ${userLang} so the user understands it immediately in their own language.`,
      '- glossSentence (string): Concise uppercase gloss sequence separated by " → ".',
      '- facialGrammarSummary (string): One short sentence specifying the HandSpeak NMS facial grammar (furrowed brows for WH-question, raised brows for Yes/No question, or relaxed statement).',
      `- suggestedReplies (array of 3 to 4 short natural answer strings in ${replyLang}): Helpful direct replies ready to tap, speak to the other person, or send on WhatsApp.`,
      '- steps (array of 1 to 10 objects), each with:',
      '  - gloss (string): Short uppercase sign gloss label.',
      '  - spokenWord (string): Corresponding word/phrase from the sentence.',
      '  - pose (string): Exact pose key from the allowed list above.',
      `  - handMotion (string): Clear 1-sentence ${targetSignSystem} movement instruction.`,
      '  - facialCue (string): Short Non-Manual Signal (eyebrows, head tilt, mouthing).',
      '  - handshapeLabel (string): Exact HandSpeak handshape name (e.g. "Flat B-Hand", "W-Hand", "1-Hand", "S-Fist", "Claw 5-Hands").',
      '  - locationLabel (string): Body/signing-space location (e.g. "Forehead", "Chin", "Center Chest", "Neutral Space").',
      '  - palmOrientation (string): Palm direction (e.g. "Palm outward", "Palms upward", "Palm inward").',
      '  - questionType (string): One of "wh", "yes-no", or "statement".',
      '  - fingerspellLetters (array of strings): Only if pose is "fingerspell", list uppercase A-Z/0-9 characters; otherwise [].',
    ].join('\n');

    const { data, providerUsed } = await runWithProviderFallback(requestedProvider, async (prov) => {
      if (prov === 'gemini') {
        const ai = getGeminiClient();
        return generateGeminiJsonWithFallback(ai, prompt, {
          type: Type.OBJECT,
          properties: {
            detectedLanguage: { type: Type.STRING },
            englishMeaning: { type: Type.STRING },
            userLanguageTranslation: { type: Type.STRING },
            glossSentence: { type: Type.STRING },
            facialGrammarSummary: { type: Type.STRING },
            suggestedReplies: { type: Type.ARRAY, items: { type: Type.STRING } },
            steps: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  gloss: { type: Type.STRING },
                  spokenWord: { type: Type.STRING },
                  pose: { type: Type.STRING, enum: [...ALLOWED_SIGN_POSES] },
                  handMotion: { type: Type.STRING },
                  facialCue: { type: Type.STRING },
                  handshapeLabel: { type: Type.STRING },
                  locationLabel: { type: Type.STRING },
                  palmOrientation: { type: Type.STRING },
                  questionType: { type: Type.STRING, enum: ['wh', 'yes-no', 'statement'] },
                  fingerspellLetters: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: ['gloss', 'spokenWord', 'pose', 'handMotion', 'facialCue'],
              },
            },
          },
          required: [
            'detectedLanguage',
            'englishMeaning',
            'userLanguageTranslation',
            'glossSentence',
            'facialGrammarSummary',
            'suggestedReplies',
            'steps',
          ],
        });
      }

      if (prov === 'grok') {
        return callOpenAICompatibleJson({
          endpointUrl: 'https://api.x.ai/v1/chat/completions',
          apiKey: getGrokApiKey(),
          model: process.env.GROK_TEXT_MODEL?.trim() || 'grok-3-mini',
          systemPrompt: 'You are a fast HandSpeak-trained 208-language ISL/ASL Sign Language translator JSON API. Respond with valid JSON only.',
          userPrompt: prompt,
        });
      }

      const localBase = getValidatedLocalModelUrl();
      if (!localBase) throw new Error('LOCAL_MODEL_URL is not configured.');
      return callOpenAICompatibleJson({
        endpointUrl: `${localBase}/chat/completions`,
        apiKey: process.env.LOCAL_MODEL_API_KEY?.trim() || undefined,
        model: process.env.LOCAL_MODEL_NAME?.trim() || 'llama3.2-vision',
        systemPrompt: 'You are a fast HandSpeak-trained 208-language ISL/ASL Sign Language translator JSON API. Respond with valid JSON only.',
        userPrompt: prompt,
      });
    });

    const poseSet = new Set<string>(ALLOWED_SIGN_POSES);
    const rawSteps = Array.isArray(data.steps) ? data.steps : [];
    const safeSteps = rawSteps.slice(0, 10).map((s: unknown) => {
      const item = (s ?? {}) as Record<string, unknown>;
      const rawPose = typeof item.pose === 'string' ? item.pose : 'open_explain';
      const qType =
        item.questionType === 'wh' || item.questionType === 'yes-no' || item.questionType === 'statement'
          ? item.questionType
          : undefined;
      return {
        gloss: typeof item.gloss === 'string' ? item.gloss : 'SIGN',
        spokenWord: typeof item.spokenWord === 'string' ? item.spokenWord : '',
        pose: poseSet.has(rawPose) ? rawPose : 'open_explain',
        handMotion: typeof item.handMotion === 'string' ? item.handMotion : 'Show clear open hand gesture.',
        facialCue: typeof item.facialCue === 'string' ? item.facialCue : 'Calm attentive gaze',
        handshapeLabel: typeof item.handshapeLabel === 'string' ? item.handshapeLabel : undefined,
        locationLabel: typeof item.locationLabel === 'string' ? item.locationLabel : undefined,
        palmOrientation: typeof item.palmOrientation === 'string' ? item.palmOrientation : undefined,
        questionType: qType,
        fingerspellLetters: Array.isArray(item.fingerspellLetters)
          ? item.fingerspellLetters.filter((l): l is string => typeof l === 'string').slice(0, 12)
          : undefined,
      };
    });

    const safeReplies = Array.isArray(data.suggestedReplies)
      ? data.suggestedReplies
          .filter((r): r is string => typeof r === 'string' && r.trim().length > 0)
          .map((r) => r.trim())
          .slice(0, 4)
      : undefined;

    const detectedLang =
      typeof data.detectedLanguage === 'string' && data.detectedLanguage.trim()
        ? data.detectedLanguage.trim()
        : srcLang;
    const englishMeaning = typeof data.englishMeaning === 'string' ? data.englishMeaning : cleanSentence;
    const userLanguageTranslation =
      typeof data.userLanguageTranslation === 'string' && data.userLanguageTranslation.trim()
        ? data.userLanguageTranslation.trim()
        : englishMeaning;

    res.json({
      originalSentence: cleanSentence,
      englishMeaning,
      userLanguageTranslation,
      detectedLanguage: detectedLang,
      sourceLanguageName: detectedLang,
      signSystem: targetSignSystem,
      glossSentence: typeof data.glossSentence === 'string' ? data.glossSentence : safeSteps.map((s) => s.gloss).join(' → '),
      facialGrammarSummary:
        typeof data.facialGrammarSummary === 'string'
          ? data.facialGrammarSummary
          : 'Maintain clear eye contact and matching eyebrow grammar while showing each sign.',
      steps: safeSteps,
      suggestedReplies: safeReplies,
      mode: 'online-ai',
      providerUsed,
    });
  } catch (err: unknown) {
    const rawMsg = err instanceof Error ? err.message : '';
    const status = rawMsg.includes('not configured') ? 503 : 500;
    res.status(status).json({ error: formatReadableError(err, 'Speech-to-sign translation failed.') });
  }
});

app.post('/api/analyze-sign-video', async (req, res) => {
  try {
    const { frames, targetLanguage, languageName, durationSec, provider } = req.body as {
      frames?: unknown;
      targetLanguage?: string;
      languageName?: string;
      durationSec?: unknown;
      provider?: unknown;
    };

    const rawFrames = Array.isArray(frames) ? frames : [];
    if (rawFrames.length === 0 || rawFrames.length > 12) {
      res.status(400).json({ error: 'Provide between 1 and 12 chronological video frames for sign video analysis.' });
      return;
    }

    const imageParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];
    const validDataUrls: string[] = [];
    for (const f of rawFrames) {
      if (typeof f !== 'string' || f.length > 2_500_000) {
        res.status(400).json({ error: 'Invalid or oversized video frame.' });
        return;
      }
      const match = f.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
      if (!match) {
        res.status(400).json({ error: 'Video frames must be base64-encoded JPEG, PNG, or WebP images.' });
        return;
      }
      imageParts.push({ inlineData: { mimeType: match[1], data: match[2] } });
      validDataUrls.push(f);
    }

    const langCode = typeof targetLanguage === 'string' ? targetLanguage.slice(0, 24) : 'en-IN';
    const langName = typeof languageName === 'string' ? languageName.slice(0, 80) : 'English';
    const dur = typeof durationSec === 'number' && Number.isFinite(durationSec) ? Math.max(0.5, Math.min(180, durationSec)) : 0;
    const requestedProvider = normalizeProvider(provider);

    const promptText = [
      'You are an expert Indian Sign Language (ISL), American Sign Language (ASL), lip-reading, and complete facial-expression interpreter analyzing a sign-language video message (e.g., sent via WhatsApp or recorded directly).',
      `Examine all ${imageParts.length} chronological video keyframes${dur > 0 ? ` spanning ${dur.toFixed(1)} seconds` : ''} carefully from first frame to last frame.`,
      'Trace every handshape, finger movement, palm orientation, body/head gesture, eyebrow/eye facial grammar, and mouth/lip articulation across the entire video sequence.',
      `Translate the complete intended message naturally and accurately into ${langName} (locale ${langCode}) using its authentic native script.`,
      'Return strict JSON with keys:',
      '- transcript (string): Complete, natural translated sentence in the target language.',
      '- englishMeaning (string): Exact, clear English meaning of the complete video message.',
      '- completeExplanation (string): Thorough, crystal-clear 2-3 sentence explanation of everything the signer expressed, including tone, urgency, and context.',
      '- faceExpression (string): Complete facial expression summary (eyebrows, eyes, cheeks, emotion, question/statement markers).',
      '- lipMovements (string): Summary of observed mouth/lip articulation and visemes.',
      '- signBreakdown (array of objects with keys "sign" and "meaning"): Chronological step-by-step list of each sign or gesture observed in the video.',
      '- confidence (integer 0-100): Confidence score based on visual clarity.',
      `- suggestedReplies (array of 3 strings): 3 natural, helpful replies in ${langName} ready to send back via WhatsApp.`,
    ].join('\n');

    const { data, providerUsed } = await runWithProviderFallback(requestedProvider, async (prov) => {
      if (prov === 'gemini') {
        const ai = getGeminiClient();
        const response = await withGeminiRetry(() =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: {
              parts: [...imageParts, { text: promptText }],
            },
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  transcript: { type: Type.STRING },
                  englishMeaning: { type: Type.STRING },
                  completeExplanation: { type: Type.STRING },
                  faceExpression: { type: Type.STRING },
                  lipMovements: { type: Type.STRING },
                  signBreakdown: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        sign: { type: Type.STRING },
                        meaning: { type: Type.STRING },
                      },
                      required: ['sign', 'meaning'],
                    },
                  },
                  confidence: { type: Type.INTEGER },
                  suggestedReplies: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: [
                  'transcript',
                  'englishMeaning',
                  'completeExplanation',
                  'faceExpression',
                  'lipMovements',
                  'signBreakdown',
                  'confidence',
                  'suggestedReplies',
                ],
              },
            },
          })
        );
        return JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
      }

      if (prov === 'grok') {
        return callOpenAICompatibleJson({
          endpointUrl: 'https://api.x.ai/v1/chat/completions',
          apiKey: getGrokApiKey(),
          model: process.env.GROK_VISION_MODEL?.trim() || 'grok-2-vision-1212',
          systemPrompt: 'You are an expert ISL/ASL sign-language video and lip-reading interpreter. Respond with strict JSON only.',
          userPrompt: promptText,
          imageDataUrls: validDataUrls.slice(0, 6),
        });
      }

      const localBase = getValidatedLocalModelUrl();
      if (!localBase) throw new Error('LOCAL_MODEL_URL is not configured.');
      return callOpenAICompatibleJson({
        endpointUrl: `${localBase}/chat/completions`,
        apiKey: process.env.LOCAL_MODEL_API_KEY?.trim() || undefined,
        model: process.env.LOCAL_MODEL_NAME?.trim() || 'llama3.2-vision',
        systemPrompt: 'You are an expert ISL/ASL sign-language video and lip-reading interpreter. Respond with strict JSON only.',
        userPrompt: promptText,
        imageDataUrls: validDataUrls.slice(0, 6),
      });
    });

    res.json({
      ...data,
      languageCode: langCode,
      languageName: langName,
      mode: 'online-ai',
      providerUsed,
    });
  } catch (err: unknown) {
    const rawMsg = err instanceof Error ? err.message : '';
    const status = rawMsg.includes('not configured') ? 503 : 500;
    res.status(status).json({ error: formatReadableError(err, 'Sign video analysis failed.') });
  }
});

app.post('/api/transcribe-audio-to-sign', async (req, res) => {
  try {
    const { audioDataUrl, sourceLanguageName, targetUserLanguageName, replyLanguageName, signSystem } = req.body as {
      audioDataUrl?: unknown;
      sourceLanguageName?: string;
      targetUserLanguageName?: string;
      replyLanguageName?: string;
      signSystem?: string;
    };

    if (typeof audioDataUrl !== 'string' || audioDataUrl.length === 0 || audioDataUrl.length > 18_000_000) {
      res.status(400).json({ error: 'Provide a valid voice message audio file (under 12 MB).' });
      return;
    }

    const match = audioDataUrl.match(/^data:(audio\/[a-zA-Z0-9.+-]+|video\/webm|application\/ogg)(?:;[^,]*)?;base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      res.status(400).json({ error: 'Unsupported audio format. Open a WhatsApp voice note (.ogg, .opus, .m4a, .mp3, .wav, or .webm).' });
      return;
    }

    const rawMime = match[1].toLowerCase();
    const mimeType =
      rawMime === 'application/ogg' || rawMime === 'audio/opus'
        ? 'audio/ogg'
        : rawMime === 'audio/x-m4a' || rawMime === 'audio/m4a'
        ? 'audio/mp4'
        : rawMime === 'video/webm'
        ? 'audio/webm'
        : rawMime;
    const base64Audio = match[2];
    const srcLang =
      typeof sourceLanguageName === 'string' && sourceLanguageName.trim()
        ? sourceLanguageName.slice(0, 80)
        : 'Auto-detect any of 208 Indian & world languages';
    const replyLang =
      typeof replyLanguageName === 'string' && replyLanguageName.trim()
        ? replyLanguageName.slice(0, 80)
        : srcLang;
    const userLang =
      typeof targetUserLanguageName === 'string' && targetUserLanguageName.trim()
        ? targetUserLanguageName.slice(0, 80)
        : replyLang;
    const targetSignSystem = signSystem === 'ASL' ? 'ASL' : 'ISL';

    const prompt = [
      `Listen carefully to this voice recording in ${srcLang} (or auto-detect ANY of the 208 Indian official, regional, and tribal languages such as Hindi, Bhojpuri, Maithili, Santali, Tulu, Kashmiri, Marwari, Manipuri, Khasi, Mizo, Odia, Assamese, Gondi, Konkani, Dogri, Bengali, Tamil, Telugu, Malayalam, Kannada, Marathi, Gujarati, Punjabi, Urdu, Nepali, Rajasthani, Chhattisgarhi, Haryanvi, or ANY world language).`,
      'IMPORTANT: Only transcribe real spoken words actually heard in the audio. If the audio is silent or has no intelligible human speech, return originalSentence as "" and steps as [].',
      '1) Transcribe the complete spoken message accurately in its original spoken language.',
      `2) Translate the complete meaning into ${userLang} (userLanguageTranslation) and clear English (englishMeaning).`,
      `3) Choreograph authentic HandSpeak 5-parameter ${targetSignSystem === 'ISL' ? 'Indian Sign Language (ISL)' : 'American Sign Language (ASL)'} visual sign steps (with WH-questions at end + furrowed brows, Yes/No questions with raised brows, fingerspelling A-Z/0-9 for names/numbers).`,
      `Each step MUST pick the exact closest visual pose from this list: ${ALLOWED_SIGN_POSES.join(', ')}.`,
      'Return strict JSON with keys:',
      '- originalSentence (string): Exact transcription of the voice recording (or "" if silent).',
      '- detectedLanguage (string): Name of the exact Indian or world language spoken in the audio.',
      '- englishMeaning (string): Clear plain English translation of the complete message.',
      `- userLanguageTranslation (string): Natural, accurate translation of the complete message into ${userLang}.`,
      '- glossSentence (string): Concise uppercase sign gloss sequence separated by " → ".',
      '- facialGrammarSummary (string): Short sentence describing the HandSpeak NMS facial expression grammar.',
      `- suggestedReplies (array of 3 to 4 short natural answer strings in ${replyLang}): Helpful direct answers ready to speak back to the other person or send on WhatsApp.`,
      '- steps (array of 0 to 10 objects) with gloss, spokenWord, pose, handMotion, facialCue, handshapeLabel, locationLabel, palmOrientation, questionType ("wh"|"yes-no"|"statement"), and fingerspellLetters.',
    ].join('\n');

    const ai = getGeminiClient();
    const parsed = await generateGeminiJsonWithFallback(
      ai,
      {
        parts: [
          {
            inlineData: {
              mimeType,
              data: base64Audio,
            },
          },
          { text: prompt },
        ],
      },
      {
        type: Type.OBJECT,
        properties: {
          originalSentence: { type: Type.STRING },
          detectedLanguage: { type: Type.STRING },
          englishMeaning: { type: Type.STRING },
          userLanguageTranslation: { type: Type.STRING },
          glossSentence: { type: Type.STRING },
          facialGrammarSummary: { type: Type.STRING },
          suggestedReplies: { type: Type.ARRAY, items: { type: Type.STRING } },
          steps: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                gloss: { type: Type.STRING },
                spokenWord: { type: Type.STRING },
                pose: { type: Type.STRING, enum: [...ALLOWED_SIGN_POSES] },
                handMotion: { type: Type.STRING },
                facialCue: { type: Type.STRING },
                handshapeLabel: { type: Type.STRING },
                locationLabel: { type: Type.STRING },
                palmOrientation: { type: Type.STRING },
                questionType: { type: Type.STRING, enum: ['wh', 'yes-no', 'statement'] },
                fingerspellLetters: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
              required: ['gloss', 'spokenWord', 'pose', 'handMotion', 'facialCue'],
            },
          },
        },
        required: [
          'originalSentence',
          'detectedLanguage',
          'englishMeaning',
          'userLanguageTranslation',
          'glossSentence',
          'facialGrammarSummary',
          'suggestedReplies',
          'steps',
        ],
      }
    );

    const poseSet = new Set<string>(ALLOWED_SIGN_POSES);
    const rawSteps = Array.isArray(parsed.steps) ? parsed.steps : [];
    const safeSteps = rawSteps.slice(0, 10).map((s: unknown) => {
      const item = (s ?? {}) as Record<string, unknown>;
      const rawPose = typeof item.pose === 'string' ? item.pose : 'open_explain';
      const qType =
        item.questionType === 'wh' || item.questionType === 'yes-no' || item.questionType === 'statement'
          ? item.questionType
          : undefined;
      return {
        gloss: typeof item.gloss === 'string' ? item.gloss : 'SIGN',
        spokenWord: typeof item.spokenWord === 'string' ? item.spokenWord : '',
        pose: poseSet.has(rawPose) ? rawPose : 'open_explain',
        handMotion: typeof item.handMotion === 'string' ? item.handMotion : 'Show clear open hand gesture.',
        facialCue: typeof item.facialCue === 'string' ? item.facialCue : 'Calm attentive gaze',
        handshapeLabel: typeof item.handshapeLabel === 'string' ? item.handshapeLabel : undefined,
        locationLabel: typeof item.locationLabel === 'string' ? item.locationLabel : undefined,
        palmOrientation: typeof item.palmOrientation === 'string' ? item.palmOrientation : undefined,
        questionType: qType,
        fingerspellLetters: Array.isArray(item.fingerspellLetters)
          ? item.fingerspellLetters.filter((l): l is string => typeof l === 'string').slice(0, 12)
          : undefined,
      };
    });

    const safeReplies = Array.isArray(parsed.suggestedReplies)
      ? parsed.suggestedReplies
          .filter((r): r is string => typeof r === 'string' && r.trim().length > 0)
          .map((r) => r.trim())
          .slice(0, 4)
      : undefined;

    const detectedLang =
      typeof parsed.detectedLanguage === 'string' && parsed.detectedLanguage.trim()
        ? parsed.detectedLanguage.trim()
        : srcLang;
    const englishMeaning = typeof parsed.englishMeaning === 'string' ? parsed.englishMeaning : '';
    const userLanguageTranslation =
      typeof parsed.userLanguageTranslation === 'string' && parsed.userLanguageTranslation.trim()
        ? parsed.userLanguageTranslation.trim()
        : englishMeaning;

    res.json({
      originalSentence: typeof parsed.originalSentence === 'string' ? parsed.originalSentence : '',
      englishMeaning,
      userLanguageTranslation,
      detectedLanguage: detectedLang,
      sourceLanguageName: detectedLang,
      signSystem: targetSignSystem,
      glossSentence:
        typeof parsed.glossSentence === 'string'
          ? parsed.glossSentence
          : safeSteps.map((s) => s.gloss).join(' → '),
      facialGrammarSummary:
        typeof parsed.facialGrammarSummary === 'string'
          ? parsed.facialGrammarSummary
          : 'Maintain clear eye contact and matching eyebrow grammar while showing each sign.',
      steps: safeSteps,
      suggestedReplies: safeReplies,
      mode: 'online-ai',
      providerUsed: 'gemini',
    });
  } catch (err: unknown) {
    const rawMsg = err instanceof Error ? err.message : '';
    const status = rawMsg.includes('not configured') ? 503 : 500;
    res.status(status).json({ error: formatReadableError(err, 'Voice message to sign translation failed.') });
  }
});

// ============================================================================
// Real-Time Phone-Number Direct Call & WebRTC Signaling Hub (/ws/call)
// ============================================================================
interface CallClientSession {
  ws: WebSocket;
  phoneKey: string;
  phoneDisplay: string;
  name: string;
  role: 'sign' | 'voice';
  languageCode: string;
  signSystem: 'ISL' | 'ASL';
  cameraMode: '3d-avatar' | 'live-camera';
  show3DInterpreter: boolean;
  avatarProfile?: Record<string, unknown>;
  busyCallId: string | null;
  alive: boolean;
}

interface ActiveCallSession {
  callId: string;
  callerKey: string;
  calleeKey: string;
  status: 'ringing' | 'connected';
  createdAt: number;
}

function normalizePhoneKeyServer(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 5) return '';
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

function sendWsJson(ws: WebSocket | undefined, payload: Record<string, unknown>): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // ignore send error on closing socket
  }
}

function attachCallSignalingServer(httpServer: http.Server): () => void {
  const wss = new WebSocketServer({ server: httpServer, path: '/ws/call' });
  const clients = new Map<string, CallClientSession>();
  const socketToPhone = new Map<WebSocket, string>();
  const activeCalls = new Map<string, ActiveCallSession>();

  const buildPublicPresenceList = () =>
    Array.from(clients.values()).map((c) => ({
      phoneKey: c.phoneKey,
      phoneDisplay: c.phoneDisplay,
      name: c.name,
      role: c.role,
      languageCode: c.languageCode,
      signSystem: c.signSystem,
      busy: Boolean(c.busyCallId),
      avatarProfile: c.avatarProfile,
    }));

  const broadcastPresence = () => {
    const onlineUsers = buildPublicPresenceList();
    for (const c of clients.values()) {
      sendWsJson(c.ws, { type: 'presence:list', onlineUsers });
    }
  };

  const endCallSession = (callId: string, endedByKey?: string, reason?: string) => {
    const session = activeCalls.get(callId);
    if (!session) return;
    activeCalls.delete(callId);

    const caller = clients.get(session.callerKey);
    const callee = clients.get(session.calleeKey);
    if (caller && caller.busyCallId === callId) caller.busyCallId = null;
    if (callee && callee.busyCallId === callId) callee.busyCallId = null;

    if (caller && session.callerKey !== endedByKey) {
      sendWsJson(caller.ws, { type: 'call:ended', callId, reason: reason || 'Call ended' });
    }
    if (callee && session.calleeKey !== endedByKey) {
      sendWsJson(callee.ws, { type: 'call:ended', callId, reason: reason || 'Call ended' });
    }
    broadcastPresence();
  };

  const getPeerForSender = (callId: string, senderKey: string): CallClientSession | null => {
    const session = activeCalls.get(callId);
    if (!session) return null;
    if (session.callerKey === senderKey) return clients.get(session.calleeKey) ?? null;
    if (session.calleeKey === senderKey) return clients.get(session.callerKey) ?? null;
    return null;
  };

  // Heartbeat keeps connections healthy behind Render / cloud reverse proxies
  const heartbeat = setInterval(() => {
    for (const [phoneKey, client] of clients.entries()) {
      if (!client.alive) {
        if (client.busyCallId) {
          endCallSession(client.busyCallId, phoneKey, 'Connection lost');
        }
        clients.delete(phoneKey);
        socketToPhone.delete(client.ws);
        try {
          client.ws.terminate();
        } catch {
          // ignore
        }
        continue;
      }
      client.alive = false;
      try {
        client.ws.ping();
      } catch {
        // ignore
      }
    }
  }, 25_000);

  wss.on('connection', (ws) => {
    ws.on('pong', () => {
      const key = socketToPhone.get(ws);
      if (key) {
        const c = clients.get(key);
        if (c) c.alive = true;
      }
    });

    ws.on('message', (rawBuf) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(rawBuf)) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = typeof msg.type === 'string' ? msg.type : '';

      if (type === 'register') {
        const phoneKey = normalizePhoneKeyServer(msg.phone);
        const name = typeof msg.name === 'string' ? msg.name.trim().slice(0, 60) : '';
        const phoneDisplay = typeof msg.phone === 'string' ? msg.phone.trim().slice(0, 24) : '';
        if (!phoneKey || !name) {
          sendWsJson(ws, { type: 'error', message: 'Enter your name and a valid phone number to sign in.' });
          return;
        }

        // Replace any previous stale socket under the same phone number cleanly
        const prev = clients.get(phoneKey);
        if (prev && prev.ws !== ws) {
          socketToPhone.delete(prev.ws);
          try {
            prev.ws.close(1000, 'Signed in from another tab');
          } catch {
            // ignore
          }
        }

        const session: CallClientSession = {
          ws,
          phoneKey,
          phoneDisplay,
          name,
          role: msg.role === 'voice' ? 'voice' : 'sign',
          languageCode: typeof msg.languageCode === 'string' ? msg.languageCode.slice(0, 20) : 'en-IN',
          signSystem: msg.signSystem === 'ASL' ? 'ASL' : 'ISL',
          cameraMode: msg.cameraMode === 'live-camera' ? 'live-camera' : '3d-avatar',
          show3DInterpreter: msg.show3DInterpreter !== false,
          avatarProfile:
            msg.avatarProfile && typeof msg.avatarProfile === 'object'
              ? (msg.avatarProfile as Record<string, unknown>)
              : undefined,
          busyCallId: prev?.busyCallId ?? null,
          alive: true,
        };

        clients.set(phoneKey, session);
        socketToPhone.set(ws, phoneKey);

        sendWsJson(ws, {
          type: 'registered',
          self: {
            phoneKey: session.phoneKey,
            phoneDisplay: session.phoneDisplay,
            name: session.name,
            role: session.role,
            languageCode: session.languageCode,
            signSystem: session.signSystem,
          },
          onlineUsers: buildPublicPresenceList(),
        });
        broadcastPresence();
        return;
      }

      const senderKey = socketToPhone.get(ws);
      if (!senderKey) {
        sendWsJson(ws, { type: 'error', message: 'Please log in with your name and phone number first.' });
        return;
      }
      const sender = clients.get(senderKey);
      if (!sender) return;
      sender.alive = true;

      if (type === 'call:initiate') {
        const targetKey = normalizePhoneKeyServer(msg.targetPhone);
        const callId =
          typeof msg.callId === 'string' && msg.callId.trim()
            ? msg.callId.trim().slice(0, 64)
            : `call_${Date.now().toString(36)}`;

        if (!targetKey) {
          sendWsJson(ws, { type: 'call:unavailable', reason: 'Please enter a valid phone number.' });
          return;
        }
        if (targetKey === senderKey) {
          sendWsJson(ws, {
            type: 'call:unavailable',
            reason: 'Enter another person’s phone number to place a call.',
          });
          return;
        }
        if (sender.busyCallId) {
          sendWsJson(ws, { type: 'call:unavailable', reason: 'End your current call first.' });
          return;
        }

        const target = clients.get(targetKey);
        if (!target || target.ws.readyState !== WebSocket.OPEN) {
          sendWsJson(ws, {
            type: 'call:unavailable',
            targetPhone: typeof msg.targetPhone === 'string' ? msg.targetPhone : targetKey,
            reason:
              'That phone number is not currently online on the Call page. Share the Direct Call Link so they open Call with their number.',
          });
          return;
        }
        if (target.busyCallId) {
          sendWsJson(ws, {
            type: 'call:unavailable',
            targetPhone: target.phoneDisplay,
            reason: `${target.name} is currently on another call.`,
          });
          return;
        }

        if (msg.cameraMode === 'live-camera' || msg.cameraMode === '3d-avatar') {
          sender.cameraMode = msg.cameraMode;
        }
        if (msg.avatarProfile && typeof msg.avatarProfile === 'object') {
          sender.avatarProfile = msg.avatarProfile as Record<string, unknown>;
        }

        const callSession: ActiveCallSession = {
          callId,
          callerKey: sender.phoneKey,
          calleeKey: target.phoneKey,
          status: 'ringing',
          createdAt: Date.now(),
        };
        activeCalls.set(callId, callSession);
        sender.busyCallId = callId;
        target.busyCallId = callId;

        sendWsJson(sender.ws, {
          type: 'call:ringing',
          callId,
          peer: {
            phoneKey: target.phoneKey,
            phoneDisplay: target.phoneDisplay,
            name: target.name,
            role: target.role,
            languageCode: target.languageCode,
            signSystem: target.signSystem,
            cameraMode: target.cameraMode,
            show3DInterpreter: target.show3DInterpreter,
            avatarProfile: target.avatarProfile,
          },
        });

        sendWsJson(target.ws, {
          type: 'call:incoming',
          callId,
          caller: {
            phoneKey: sender.phoneKey,
            phoneDisplay: sender.phoneDisplay,
            name: sender.name,
            role: sender.role,
            languageCode: sender.languageCode,
            signSystem: sender.signSystem,
            cameraMode: sender.cameraMode,
            show3DInterpreter: sender.show3DInterpreter,
            avatarProfile: sender.avatarProfile,
          },
        });

        broadcastPresence();
        return;
      }

      if (type === 'call:accept') {
        const callId = typeof msg.callId === 'string' ? msg.callId : '';
        const session = activeCalls.get(callId);
        if (!session || session.calleeKey !== senderKey) return;

        if (msg.cameraMode === 'live-camera' || msg.cameraMode === '3d-avatar') {
          sender.cameraMode = msg.cameraMode;
        }
        if (typeof msg.show3DInterpreter === 'boolean') {
          sender.show3DInterpreter = msg.show3DInterpreter;
        }
        if (msg.avatarProfile && typeof msg.avatarProfile === 'object') {
          sender.avatarProfile = msg.avatarProfile as Record<string, unknown>;
        }

        session.status = 'connected';
        const caller = clients.get(session.callerKey);
        if (!caller) {
          endCallSession(callId, senderKey, 'Caller disconnected');
          return;
        }

        sendWsJson(caller.ws, {
          type: 'call:accepted',
          callId,
          isInitiator: true,
          peer: {
            phoneKey: sender.phoneKey,
            phoneDisplay: sender.phoneDisplay,
            name: sender.name,
            role: sender.role,
            languageCode: sender.languageCode,
            signSystem: sender.signSystem,
            cameraMode: sender.cameraMode,
            show3DInterpreter: sender.show3DInterpreter,
            avatarProfile: sender.avatarProfile,
          },
        });

        sendWsJson(sender.ws, {
          type: 'call:accepted',
          callId,
          isInitiator: false,
          peer: {
            phoneKey: caller.phoneKey,
            phoneDisplay: caller.phoneDisplay,
            name: caller.name,
            role: caller.role,
            languageCode: caller.languageCode,
            signSystem: caller.signSystem,
            cameraMode: caller.cameraMode,
            show3DInterpreter: caller.show3DInterpreter,
            avatarProfile: caller.avatarProfile,
          },
        });
        return;
      }

      if (type === 'call:decline') {
        const callId = typeof msg.callId === 'string' ? msg.callId : '';
        const session = activeCalls.get(callId);
        if (!session) return;
        activeCalls.delete(callId);
        const caller = clients.get(session.callerKey);
        const callee = clients.get(session.calleeKey);
        if (caller && caller.busyCallId === callId) caller.busyCallId = null;
        if (callee && callee.busyCallId === callId) callee.busyCallId = null;
        if (caller && session.callerKey !== senderKey) {
          sendWsJson(caller.ws, {
            type: 'call:declined',
            callId,
            reason: typeof msg.reason === 'string' ? msg.reason : `${sender.name} declined the call.`,
          });
        }
        broadcastPresence();
        return;
      }

      if (type === 'call:end') {
        const callId = typeof msg.callId === 'string' ? msg.callId : sender.busyCallId || '';
        if (callId) {
          endCallSession(callId, senderKey, `${sender.name} ended the call.`);
        }
        return;
      }

      if (type === 'rtc:offer' || type === 'rtc:answer' || type === 'rtc:ice') {
        const callId = typeof msg.callId === 'string' ? msg.callId : sender.busyCallId || '';
        const peer = getPeerForSender(callId, senderKey);
        if (peer) {
          sendWsJson(peer.ws, { ...msg, callId, fromPhoneKey: senderKey });
        }
        return;
      }

      if (type === 'call:mode') {
        if (msg.cameraMode === 'live-camera' || msg.cameraMode === '3d-avatar') {
          sender.cameraMode = msg.cameraMode;
        }
        if (typeof msg.show3DInterpreter === 'boolean') {
          sender.show3DInterpreter = msg.show3DInterpreter;
        }
        const callId = typeof msg.callId === 'string' ? msg.callId : sender.busyCallId || '';
        const peer = getPeerForSender(callId, senderKey);
        if (peer) {
          sendWsJson(peer.ws, {
            type: 'call:mode',
            callId,
            cameraMode: sender.cameraMode,
            show3DInterpreter: sender.show3DInterpreter,
            fromName: sender.name,
          });
        }
        return;
      }

      if (type === 'call:avatar') {
        if (msg.avatarProfile && typeof msg.avatarProfile === 'object') {
          sender.avatarProfile = msg.avatarProfile as Record<string, unknown>;
        }
        const callId = typeof msg.callId === 'string' ? msg.callId : sender.busyCallId || '';
        const peer = getPeerForSender(callId, senderKey);
        if (peer) {
          sendWsJson(peer.ws, {
            type: 'call:avatar',
            callId,
            avatarProfile: sender.avatarProfile,
          });
        }
        return;
      }

      if (type === 'call:speech-sign' || type === 'call:reply-voice') {
        const callId = typeof msg.callId === 'string' ? msg.callId : sender.busyCallId || '';
        const peer = getPeerForSender(callId, senderKey);
        if (peer) {
          sendWsJson(peer.ws, {
            ...msg,
            callId,
            fromName: sender.name,
            fromRole: sender.role,
          });
        }
        return;
      }
    });

    ws.on('close', () => {
      const phoneKey = socketToPhone.get(ws);
      socketToPhone.delete(ws);
      if (!phoneKey) return;
      const existing = clients.get(phoneKey);
      if (existing && existing.ws === ws) {
        if (existing.busyCallId) {
          endCallSession(existing.busyCallId, phoneKey, `${existing.name} disconnected.`);
        }
        clients.delete(phoneKey);
        broadcastPresence();
      }
    });
  });

  return () => {
    clearInterval(heartbeat);
    wss.close();
  };
}

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    // Replace any legacy /sw.js from earlier sessions in dev so stale Vite dep hashes cannot split React
    app.get('/sw.js', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.send(
        `self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('silentvoice-offline')).map((k) => caches.delete(k))))
      .then(() => self.registration.unregister())
      .then(() => self.clients.matchAll({ type: 'window' }))
      .then((clients) => clients.forEach((c) => c.navigate(c.url)))
  );
});`
      );
    });

    // Serve a WebSocket-free /@vite/client shim in dev middleware mode so CSS injection
    // (updateStyle/removeStyle) and React Fast Refresh stubs work without opening a failing
    // port-24678 HMR WebSocket through the reverse proxy.
    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.send(`const sheetsMap = new Map();
const linkSheetsMap = new Map();
if ('document' in globalThis) {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}
let lastInsertedStyle;
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement('afterend', style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll(\`link[rel="stylesheet"][data-vite-dev-id="\${CSS.escape(id)}"]\`).forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  const noop = () => {};
  return {
    data: {},
    accept: noop,
    acceptExports: noop,
    dispose: noop,
    prune: noop,
    decline: noop,
    invalidate: noop,
    on: noop,
    off: noop,
    send: noop,
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return \`\${pathname}?\${queryToInject}\${search ? '&' + search.slice(1) : ''}\${hash || ''}\`;
}
export class ErrorOverlay extends HTMLElement {
  close() { this.remove(); }
}
`);
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('sw.js') || filePath.endsWith('registerSW.js')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.endsWith('.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json');
          }
        },
      })
    );

    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API route not found.' });
        return;
      }
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`SilentVoice server running at http://0.0.0.0:${PORT}`);
  });

  const closeCallHub = attachCallSignalingServer(server);

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, shutting down gracefully...`);
    closeCallHub();
    server.close(() => {
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start SilentVoice server:', err);
  process.exit(1);
});
