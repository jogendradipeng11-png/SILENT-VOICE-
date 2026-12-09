import 'dotenv/config';
import express from 'express';
import path from 'path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const PORT = Number(process.env.PORT) || 3000;
const app = express();

// Trust Render / reverse-proxy headers (HTTPS termination, X-Forwarded-For)
app.set('trust proxy', 1);
app.use(express.json({ limit: '12mb' }));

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
  provider?: unknown;
  userLearnedPhrases?: unknown;
  recentHistory?: unknown;
  detectedKinematics?: {
    avgAperture?: number;
    peakAperture?: number;
    motionDirection?: string;
    syllableBursts?: number;
    detectedGesture?: string;
  };
}

app.post('/api/lip-read', async (req, res) => {
  try {
    const body = req.body as LipReadRequestBody;
    const rawFrames = Array.isArray(body.frames) ? body.frames : [];
    const targetLanguage = typeof body.targetLanguage === 'string' ? body.targetLanguage.slice(0, 20) : 'en-IN';
    const languageName = typeof body.languageName === 'string' ? body.languageName.slice(0, 60) : 'English';
    const requestedProvider = normalizeProvider(body.provider);

    if (rawFrames.length === 0 || rawFrames.length > 6) {
      res.status(400).json({ error: 'Provide between 1 and 6 camera frames for lip and gesture analysis.' });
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
      'You are an assistive visual speech (lip-reading) and gesture recognition engine helping a person who cannot speak or write communicate in real time across all 22 official Indian languages (Hindi, Assamese, Bengali, Bodo, Dogri, Gujarati, Kannada, Kashmiri, Konkani, Maithili, Malayalam, Manipuri/Meitei, Marathi, Nepali, Odia, Punjabi, Sanskrit, Santali, Sindhi, Tamil, Telugu, Urdu) and all world languages.',
      `Analyze the ${imageParts.length} chronological camera frames showing mouth/lip shapes, facial expressions, and any hand/head gestures.`,
      `Output the most likely intended phrase in ${languageName} (locale ${targetLanguage}) using its authentic native script.`,
      learnedPhrases.length > 0
        ? `The user frequently uses these personally trained phrases (strongly prioritize matching these if lip shapes or gestures align): ${learnedPhrases.join(' | ')}`
        : '',
      recentHistory.length > 0 ? `Recent conversation context: ${recentHistory.join(' ; ')}` : '',
      `Measured on-device kinematics during capture: average mouth aperture=${Number(kin.avgAperture ?? 0).toFixed(2)}, peak aperture=${Number(kin.peakAperture ?? 0).toFixed(2)}, syllable bursts=${Number(kin.syllableBursts ?? 0)}, head/hand motion=${String(kin.motionDirection ?? 'steady')}, local gesture cue=${String(kin.detectedGesture ?? 'None')}.`,
      'Recognize both global and Indian gestures (e.g., joined palms Namaste, head nod/wobble for yes, head shake for no, wave, open palm stop, drinking cup gesture for water, pointing for pain/help).',
      'Return strict JSON with keys: transcript (string), englishMeaning (string), visemeSequence (string), gesture (string), confidence (integer 0-100), alternatives (array of 3 strings).',
    ]
      .filter(Boolean)
      .join('\n');

    const { data, providerUsed } = await runWithProviderFallback(requestedProvider, async (provider) => {
      if (provider === 'gemini') {
        const ai = getGeminiClient();
        const response = await ai.models.generateContent({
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
                visemeSequence: { type: Type.STRING },
                gesture: { type: Type.STRING },
                confidence: { type: Type.INTEGER },
                alternatives: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
              required: ['transcript', 'englishMeaning', 'visemeSequence', 'gesture', 'confidence', 'alternatives'],
            },
          },
        });
        return JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
      }

      if (provider === 'grok') {
        return callOpenAICompatibleJson({
          endpointUrl: 'https://api.x.ai/v1/chat/completions',
          apiKey: getGrokApiKey(),
          model: process.env.GROK_VISION_MODEL?.trim() || 'grok-2-vision-1212',
          systemPrompt: 'You are an assistive lip-reading and gesture JSON API. Always respond with valid JSON only.',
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
        systemPrompt: 'You are an assistive lip-reading and gesture JSON API. Always respond with valid JSON only.',
        userPrompt: promptText,
        imageDataUrls: validDataUrls,
      });
    });

    res.json({
      ...data,
      providerUsed,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Online lip-reading request failed.';
    const status = message.includes('not configured') ? 503 : 500;
    res.status(status).json({ error: message });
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
      contextMode,
      provider,
    } = req.body as {
      phrase?: string;
      languageCode?: string;
      languageName?: string;
      visemeSequence?: string;
      gesture?: string;
      contextMode?: 'lip-output' | 'heard-caption' | 'training';
      provider?: unknown;
    };

    if (!phrase || typeof phrase !== 'string' || phrase.trim().length === 0) {
      res.status(400).json({ error: 'Provide a phrase for Jarvis to explain.' });
      return;
    }

    const cleanPhrase = phrase.trim().slice(0, 600);
    const langName = typeof languageName === 'string' ? languageName.slice(0, 60) : 'English';
    const langCode = typeof languageCode === 'string' ? languageCode.slice(0, 20) : 'en-IN';
    const visemeInfo = typeof visemeSequence === 'string' ? visemeSequence.slice(0, 200) : '';
    const gestureInfo = typeof gesture === 'string' ? gesture.slice(0, 120) : '';
    const modeLabel = contextMode ?? 'lip-output';
    const requestedProvider = normalizeProvider(provider);

    const prompt = [
      'You are Jarvis, a calm, articulate, empathetic assistive communication guide built into SilentVoice for people who communicate by lip-reading and gestures across all 22 Indian languages and world languages.',
      `Context: ${modeLabel === 'heard-caption' ? 'Someone nearby just spoke this phrase and the hearing-impaired user wants Jarvis to explain it clearly and suggest replies.' : modeLabel === 'training' ? 'The user is training their personal lip-reading model on this phrase and wants clear lip-shape coaching.' : 'The user just mouthed or selected this phrase and wants Jarvis to explain its meaning, lip articulation, and pronunciation clearly.'}`,
      `Phrase: "${cleanPhrase}"`,
      `Target Language: ${langName} (${langCode})`,
      visemeInfo ? `Observed Lip Viseme Cue: ${visemeInfo}` : '',
      gestureInfo && gestureInfo !== 'None' ? `Observed Gesture: ${gestureInfo}` : '',
      'Return strict JSON with keys:',
      '1) plainMeaning (string): Clear, simple explanation of what this phrase communicates.',
      '2) pronunciationGuide (string): Easy-to-read Latin syllable pronunciation guide.',
      '3) lipMovementGuide (array of 3 strings): 3 concise step-by-step mouth/lip shapes (visemes) for lip-reading.',
      '4) gestureTip (string): One practical hand or head gesture tip.',
      `5) suggestedReplies (array of 3 strings): 3 short natural follow-up replies in ${langName} (native script).`,
    ]
      .filter(Boolean)
      .join('\n');

    const { data, providerUsed } = await runWithProviderFallback(requestedProvider, async (prov) => {
      if (prov === 'gemini') {
        const ai = getGeminiClient();
        const response = await ai.models.generateContent({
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
                lipMovementGuide: { type: Type.ARRAY, items: { type: Type.STRING } },
                gestureTip: { type: Type.STRING },
                suggestedReplies: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
              required: [
                'plainMeaning',
                'pronunciationGuide',
                'lipMovementGuide',
                'gestureTip',
                'suggestedReplies',
              ],
            },
          },
        });
        return JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
      }

      if (prov === 'grok') {
        return callOpenAICompatibleJson({
          endpointUrl: 'https://api.x.ai/v1/chat/completions',
          apiKey: getGrokApiKey(),
          model: process.env.GROK_TEXT_MODEL?.trim() || 'grok-3-mini',
          systemPrompt: 'You are Jarvis, an empathetic assistive communication guide. Respond with strict JSON only.',
          userPrompt: prompt,
        });
      }

      const localBase = getValidatedLocalModelUrl();
      if (!localBase) throw new Error('LOCAL_MODEL_URL is not configured.');
      return callOpenAICompatibleJson({
        endpointUrl: `${localBase}/chat/completions`,
        apiKey: process.env.LOCAL_MODEL_API_KEY?.trim() || undefined,
        model: process.env.LOCAL_MODEL_NAME?.trim() || 'llama3.2-vision',
        systemPrompt: 'You are Jarvis, an empathetic assistive communication guide. Respond with strict JSON only.',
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
    const message = err instanceof Error ? err.message : 'Jarvis Explain request failed.';
    const status = message.includes('not configured') ? 503 : 500;
    res.status(status).json({ error: message });
  }
});

app.post('/api/translate', async (req, res) => {
  try {
    const { text, sourceLanguage, targetLanguage, targetLanguageName, provider } = req.body as {
      text?: string;
      sourceLanguage?: string;
      targetLanguage?: string;
      targetLanguageName?: string;
      provider?: unknown;
    };

    if (!text || typeof text !== 'string' || text.trim().length === 0) {
      res.status(400).json({ error: 'Text to translate is required.' });
      return;
    }

    const cleanText = text.trim().slice(0, 1000);
    const langName = typeof targetLanguageName === 'string' ? targetLanguageName.slice(0, 60) : 'English';
    const langCode = typeof targetLanguage === 'string' ? targetLanguage.slice(0, 20) : 'en-IN';
    const src = typeof sourceLanguage === 'string' ? sourceLanguage.slice(0, 60) : 'auto-detected language';
    const requestedProvider = normalizeProvider(provider);

    const prompt = `Translate the following assistive communication phrase from ${src} into natural, clear ${langName} (${langCode}). Return strict JSON with keys: translatedText (string) and transliteration (string, optional Latin phonetic guide or empty string).\n\nPhrase: "${cleanText}"`;

    const { data, providerUsed } = await runWithProviderFallback(requestedProvider, async (prov) => {
      if (prov === 'gemini') {
        const ai = getGeminiClient();
        const response = await ai.models.generateContent({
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
        });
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
    const message = err instanceof Error ? err.message : 'Translation request failed.';
    const status = message.includes('not configured') ? 503 : 500;
    res.status(status).json({ error: message });
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('sw.js')) {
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

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, shutting down gracefully...`);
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
