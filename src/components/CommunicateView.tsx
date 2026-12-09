import React, { useMemo, useState } from 'react';
import {
  BookmarkPlus,
  Bot,
  Check,
  Copy,
  Cpu,
  Globe,
  Languages,
  Loader2,
  MessageCircle,
  ShieldCheck,
  Sparkles,
  ThumbsUp,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import { CameraLipStage, type CapturePayload } from './CameraLipStage';
import { JarvisExplainPanel } from './JarvisExplainPanel';
import { SignVideoWhatsAppStudio } from './SignVideoWhatsAppStudio';
import {
  GLOBAL_LANGUAGES,
  INDIAN_OFFICIAL_LANGUAGES,
  INDIAN_REGIONAL_LANGUAGES,
  getLanguageByCode,
  getLocalizedCorePhrase,
  getLocalizedCorePhrasebook,
  type CorePhraseKey,
} from '../lib/languages';
import { buildOfflineJarvisExplanation } from '../lib/jarvisOffline';
import { classifyOfflineSequence } from '../lib/lipVisionEngine';
import {
  getCachedJarvisExplanation,
  getCachedTranslation,
  setCachedJarvisExplanation,
  setCachedTranslation,
} from '../lib/modelCache';
import { buildWhatsAppUrl, speakText, stopSpeaking, triggerHapticPulse } from '../lib/speechEngine';
import type {
  AIProviderChoice,
  AppSettings,
  JarvisExplanation,
  LearnedProfile,
  ProviderAvailability,
  RecognitionResult,
  SavedMessage,
  WhatsAppContact,
} from '../types';

interface CommunicateViewProps {
  isOnline: boolean;
  onlineAiAvailable: boolean;
  providers: ProviderAvailability;
  settings: AppSettings;
  learnedProfiles: LearnedProfile[];
  contacts: WhatsAppContact[];
  recentPhrases: string[];
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onSaveMessage: (msg: Omit<SavedMessage, 'id' | 'createdAt'>) => void;
  onRecordRecognition: (result: RecognitionResult) => void;
  onReinforceModel: (phrase: string, sequence: number[][] | undefined, isCorrection: boolean, matchedProfileId?: string) => void;
  onAddConversationTurn: (speaker: 'me' | 'partner', text: string, languageCode: string) => void;
}

export const CommunicateView: React.FC<CommunicateViewProps> = ({
  isOnline,
  onlineAiAvailable,
  providers,
  settings,
  learnedProfiles,
  contacts,
  recentPhrases,
  onUpdateSettings,
  onSaveMessage,
  onRecordRecognition,
  onReinforceModel,
  onAddConversationTurn,
}) => {
  const [activeText, setActiveText] = useState('');
  const [englishGloss, setEnglishGloss] = useState('');
  const [lastResult, setLastResult] = useState<RecognitionResult | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isTranslating, setIsTranslating] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [selectedContactId, setSelectedContactId] = useState<string>('');
  const [langFilter, setLangFilter] = useState('');
  const [feedbackNotice, setFeedbackNotice] = useState<string>('');
  const [errorNotice, setErrorNotice] = useState<string>('');
  const [hasFeedbackSubmitted, setHasFeedbackSubmitted] = useState(false);

  const [jarvisData, setJarvisData] = useState<JarvisExplanation | null>(null);
  const [isJarvisLoading, setIsJarvisLoading] = useState(false);
  const [jarvisError, setJarvisError] = useState('');

  const currentLang = useMemo(
    () => getLanguageByCode(settings.languageCode),
    [settings.languageCode]
  );

  const filteredLanguageGroups = useMemo(() => {
    const q = langFilter.trim().toLowerCase();
    const match = (l: { name: string; nativeName: string; code: string; stateOrArea?: string }) =>
      !q ||
      l.code === settings.languageCode ||
      l.name.toLowerCase().includes(q) ||
      l.nativeName.toLowerCase().includes(q) ||
      (l.stateOrArea ?? '').toLowerCase().includes(q);

    return {
      official: INDIAN_OFFICIAL_LANGUAGES.filter(match),
      regional: INDIAN_REGIONAL_LANGUAGES.filter(match),
      global: GLOBAL_LANGUAGES.filter(match),
    };
  }, [langFilter, settings.languageCode]);

  const quickPhrases = useMemo(
    () => getLocalizedCorePhrasebook(settings.languageCode),
    [settings.languageCode]
  );

  const canUseOnlineAi =
    isOnline &&
    !settings.strictOfflineMode &&
    settings.preferredProvider !== 'offline-cache' &&
    onlineAiAvailable;

  const notify = (msg: string) => {
    setFeedbackNotice(msg);
    setTimeout(() => {
      setFeedbackNotice((prev) => (prev === msg ? '' : prev));
    }, 3200);
  };

  const handleSpeak = (textToSpeak?: string, langOverride?: string) => {
    const content = (textToSpeak ?? activeText).trim();
    if (!content) return;
    if (isSpeaking && !textToSpeak) {
      stopSpeaking();
      setIsSpeaking(false);
      return;
    }
    setErrorNotice('');
    speakText({
      text: content,
      languageCode: langOverride ?? settings.languageCode,
      rate: settings.speechRate,
      pitch: settings.speechPitch,
      onStart: () => setIsSpeaking(true),
      onEnd: () => setIsSpeaking(false),
      onError: (err) => setErrorNotice(err),
    });
  };

  const applyRecognitionResult = (res: RecognitionResult) => {
    setLastResult(res);
    setActiveText(res.transcript);
    setEnglishGloss(res.englishMeaning ?? '');
    setHasFeedbackSubmitted(false);
    onRecordRecognition(res);
    onAddConversationTurn('me', res.transcript, settings.languageCode);

    if (settings.hapticFeedback) {
      triggerHapticPulse([30, 40, 30]);
    }
    if (settings.autoSpeak) {
      handleSpeak(res.transcript, settings.languageCode);
    }
  };

  const handleCaptureComplete = async (payload: CapturePayload) => {
    setErrorNotice('');
    setIsProcessing(true);

    try {
      if (canUseOnlineAi && payload.frames.length > 0) {
        const res = await fetch('/api/lip-read', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            frames: payload.frames,
            targetLanguage: currentLang.code,
            languageName: currentLang.stateOrArea
              ? `${currentLang.name} (${currentLang.stateOrArea})`
              : currentLang.name,
            cameraFacing: payload.cameraFacing,
            provider: settings.preferredProvider === 'offline-cache' ? 'auto' : settings.preferredProvider,
            userLearnedPhrases: learnedProfiles.map((p) => p.phrase).slice(0, 20),
            recentHistory: recentPhrases.slice(0, 6),
            detectedKinematics: payload.summary,
          }),
        });

        if (!res.ok) {
          const errBody = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errBody.error || `Online AI service returned ${res.status}`);
        }

        const data = (await res.json()) as {
          transcript?: string;
          englishMeaning?: string;
          writtenAnswer?: string;
          suggestedReplies?: string[];
          visemeSequence?: string;
          faceExpression?: string;
          signLanguage?: string;
          gesture?: string;
          fastExplanation?: string;
          confidence?: number;
          alternatives?: string[];
          providerUsed?: 'gemini' | 'grok' | 'local';
        };

        const cleanTranscript = (data.transcript || data.englishMeaning || '').trim();
        if (!cleanTranscript) {
          const fallbackRes = classifyOfflineSequence(
            payload.sequence,
            learnedProfiles,
            settings.languageCode
          );
          applyRecognitionResult(fallbackRes);
          return;
        }

        const engineUsed: RecognitionResult['engineUsed'] =
          data.providerUsed === 'grok'
            ? 'online-grok'
            : data.providerUsed === 'local'
            ? 'local-server'
            : 'online-gemini';

        applyRecognitionResult({
          transcript: cleanTranscript,
          englishMeaning: data.englishMeaning,
          writtenAnswer:
            (data.writtenAnswer || data.fastExplanation || '').trim() ||
            `Understood: ${cleanTranscript}`,
          suggestedReplies: Array.isArray(data.suggestedReplies)
            ? data.suggestedReplies.filter((r) => typeof r === 'string' && r.trim().length > 0)
            : [],
          visemeSequence: data.visemeSequence || payload.summary.visemeSignature,
          faceExpression: data.faceExpression || payload.summary.faceExpression,
          signLanguage: data.signLanguage || payload.summary.signLanguageCue,
          gesture: data.gesture || payload.summary.detectedGesture,
          fastExplanation: data.fastExplanation,
          confidence: typeof data.confidence === 'number' ? data.confidence : 78,
          alternatives: Array.isArray(data.alternatives) ? data.alternatives : [],
          engineUsed,
          capturedSequence: payload.sequence,
          timestamp: Date.now(),
        });
      } else {
        // 100% Offline Local DTW + Complete Face, Lip & Sign Language Classification
        const offlineRes = classifyOfflineSequence(
          payload.sequence,
          learnedProfiles,
          settings.languageCode
        );
        applyRecognitionResult(offlineRes);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Online AI request failed.';
      setErrorNotice(`${msg} Switched to Offline Local Engine for uninterrupted written & voice output.`);
      const fallbackRes = classifyOfflineSequence(
        payload.sequence,
        learnedProfiles,
        settings.languageCode
      );
      applyRecognitionResult(fallbackRes);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleQuickPhrase = (key: CorePhraseKey, source: 'gesture' | 'quick-phrase' = 'quick-phrase') => {
    const localized = getLocalizedCorePhrase(key, settings.languageCode);
    const meta = quickPhrases.find((p) => p.key === key);
    const faceExp =
      meta?.category === 'emergency' || meta?.category === 'medical'
        ? 'Expressive urgent face (raised brows, focused eyes)'
        : meta?.category === 'social'
        ? 'Warm friendly expression (gentle smile)'
        : 'Clear steady facial expression';
    setErrorNotice('');
    setActiveText(localized);
    setEnglishGloss(meta?.english ?? '');
    setLastResult({
      transcript: localized,
      englishMeaning: meta?.english,
      visemeSequence: meta?.visemeCue ?? 'Direct phrase',
      faceExpression: faceExp,
      signLanguage: meta?.signCue ?? 'None',
      gesture: meta?.gestureCue ?? 'None',
      fastExplanation: meta
        ? `${meta.english} — Face: ${faceExp}. Lips: ${meta.visemeCue}. Sign: ${meta.signCue}.`
        : undefined,
      confidence: 100,
      alternatives: [],
      engineUsed: 'offline-local',
      timestamp: Date.now(),
    });
    setHasFeedbackSubmitted(true);
    onAddConversationTurn('me', localized, settings.languageCode);

    if (settings.hapticFeedback) triggerHapticPulse(25);
    if (settings.autoSpeak) handleSpeak(localized, settings.languageCode);
    if (source === 'gesture') {
      notify('Sign & lip phrase translated locally (offline)');
    }
  };

  const handleLanguageChange = async (newCode: string) => {
    const prevLang = currentLang;
    const nextLang = getLanguageByCode(newCode);
    onUpdateSettings({ languageCode: newCode });

    // If there is active text, translate it seamlessly
    if (activeText.trim().length > 0) {
      // First check if it's one of the built-in offline core phrases
      const matchedCore = quickPhrases.find(
        (p) => p.localizedText.toLowerCase() === activeText.trim().toLowerCase()
      );
      if (matchedCore) {
        const nextPhrase = getLocalizedCorePhrase(matchedCore.key, newCode);
        setActiveText(nextPhrase);
        if (settings.autoSpeak) handleSpeak(nextPhrase, newCode);
        return;
      }

      // Check persistent local App Cache before calling any network model
      const cached = getCachedTranslation(activeText, newCode);
      if (cached) {
        setActiveText(cached.translatedText);
        if (cached.transliteration) setEnglishGloss(cached.transliteration);
        notify(`Loaded ${nextLang.name} from instant offline app cache`);
        if (settings.autoSpeak) handleSpeak(cached.translatedText, newCode);
        return;
      }

      if (canUseOnlineAi) {
        setIsTranslating(true);
        setErrorNotice('');
        try {
          const res = await fetch('/api/translate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text: activeText,
              sourceLanguage: prevLang.name,
              targetLanguage: nextLang.code,
              targetLanguageName: nextLang.name,
              provider: settings.preferredProvider === 'offline-cache' ? 'auto' : settings.preferredProvider,
            }),
          });
          if (!res.ok) {
            const errData = (await res.json().catch(() => ({}))) as { error?: string };
            throw new Error(errData.error || 'Translation unavailable');
          }
          const data = (await res.json()) as {
            translatedText: string;
            transliteration?: string;
            providerUsed?: string;
          };
          if (data.translatedText) {
            setCachedTranslation(activeText, newCode, {
              translatedText: data.translatedText,
              transliteration: data.transliteration ?? '',
              providerUsed: data.providerUsed ?? 'gemini',
            });
            setActiveText(data.translatedText);
            if (data.transliteration) setEnglishGloss(data.transliteration);
            if (settings.autoSpeak) handleSpeak(data.translatedText, newCode);
          }
        } catch (err) {
          setErrorNotice(
            err instanceof Error ? err.message : 'Unable to translate custom phrase while offline.'
          );
        } finally {
          setIsTranslating(false);
        }
      } else {
        notify(`Switched output voice to ${nextLang.name} (offline core phrasebook ready)`);
      }
    }
  };

  const handleConfirmLearning = () => {
    if (!activeText.trim()) return;
    onReinforceModel(
      activeText.trim(),
      lastResult?.capturedSequence,
      false,
      lastResult?.matchedProfileId
    );
    setHasFeedbackSubmitted(true);
    notify('Saved to your personal lip model (encrypted locally)');
  };

  const handleSelectAlternative = (altPhrase: string) => {
    setActiveText(altPhrase);
    onReinforceModel(altPhrase, lastResult?.capturedSequence, true);
    setHasFeedbackSubmitted(true);
    notify('Correction learned — your offline model updated');
    if (settings.autoSpeak) handleSpeak(altPhrase, settings.languageCode);
  };

  const handleSaveToVault = () => {
    if (!activeText.trim()) return;
    onSaveMessage({
      text: activeText.trim(),
      englishMeaning: englishGloss || undefined,
      languageCode: currentLang.code,
      languageName: currentLang.name,
      source:
        lastResult?.engineUsed === 'online-gemini' ||
        lastResult?.engineUsed === 'online-grok' ||
        lastResult?.engineUsed === 'local-server'
          ? 'lip-online'
          : lastResult?.gesture && lastResult.gesture !== 'None'
          ? 'gesture'
          : 'lip-offline',
    });
    notify('Message encrypted (AES-256-GCM) and saved to Vault');
  };

  const handleCopyText = async () => {
    if (!activeText.trim()) return;
    try {
      await navigator.clipboard.writeText(activeText.trim());
      notify('Copied to clipboard');
    } catch {
      setErrorNotice('Could not access clipboard.');
    }
  };

  const handleJarvisExplain = async () => {
    const phrase = activeText.trim();
    if (!phrase) return;
    setJarvisError('');

    // 1) Check persistent local App Cache first for zero-latency offline reuse
    const cached = getCachedJarvisExplanation(phrase, currentLang.code);
    if (cached && cached.faceExpressionGuide && cached.signLanguageGuide) {
      setJarvisData(cached);
      return;
    }

    if (!canUseOnlineAi) {
      const offline = buildOfflineJarvisExplanation({
        phrase,
        languageCode: currentLang.code,
        visemeSequence: lastResult?.visemeSequence,
        gesture: lastResult?.gesture,
        faceExpression: lastResult?.faceExpression,
        signLanguage: lastResult?.signLanguage,
      });
      setCachedJarvisExplanation(offline);
      setJarvisData(offline);
      return;
    }

    setIsJarvisLoading(true);
    try {
      const res = await fetch('/api/jarvis-explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phrase,
          languageCode: currentLang.code,
          languageName: currentLang.stateOrArea
            ? `${currentLang.name} (${currentLang.stateOrArea})`
            : currentLang.name,
          visemeSequence: lastResult?.visemeSequence,
          gesture: lastResult?.gesture,
          faceExpression: lastResult?.faceExpression,
          signLanguage: lastResult?.signLanguage,
          contextMode: 'lip-output',
          provider: settings.preferredProvider === 'offline-cache' ? 'auto' : settings.preferredProvider,
        }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || `Jarvis Explain returned ${res.status}`);
      }
      const data = (await res.json()) as JarvisExplanation;
      setCachedJarvisExplanation(data);
      setJarvisData(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Online Jarvis unavailable.';
      setJarvisError(`${msg} Showing Offline Jarvis Face, Lip & Sign Guide instead.`);
      const offline = buildOfflineJarvisExplanation({
        phrase,
        languageCode: currentLang.code,
        visemeSequence: lastResult?.visemeSequence,
        gesture: lastResult?.gesture,
        faceExpression: lastResult?.faceExpression,
        signLanguage: lastResult?.signLanguage,
      });
      setJarvisData(offline);
    } finally {
      setIsJarvisLoading(false);
    }
  };

  const handleSelectJarvisReply = (reply: string) => {
    setActiveText(reply);
    setEnglishGloss('');
    onAddConversationTurn('me', reply, currentLang.code);
    if (settings.autoSpeak) {
      handleSpeak(reply, currentLang.code);
    }
  };

  const selectedContact = contacts.find((c) => c.id === selectedContactId);
  const whatsappHref = buildWhatsAppUrl(activeText || 'Hello', selectedContact?.phone);

  return (
    <div className="space-y-6">
      {/* Workspace Mode & Language Strip */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-slate-200/80 dark:border-slate-800">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50 [text-wrap:balance]">
            Face, Lip & Sign Language to Speech
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Auto-checks complete facial expressions, lip movements, and ISL/ASL signs from both cameras across 200+ Indian & world languages.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Engine Mode Segmented Control */}
          <div
            className="inline-flex items-center p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800"
            role="group"
            aria-label="Recognition Engine Mode"
          >
            <button
              type="button"
              onClick={() => onUpdateSettings({ strictOfflineMode: true })}
              className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                settings.strictOfflineMode
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
              <span>Strict Offline</span>
            </button>
            <button
              type="button"
              onClick={() => onUpdateSettings({ strictOfflineMode: false })}
              className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                !settings.strictOfflineMode
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {isOnline ? (
                <Sparkles className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
              ) : (
                <WifiOff className="w-3.5 h-3.5 text-amber-600" />
              )}
              <span>{isOnline ? 'Hybrid Online AI' : 'Offline Active'}</span>
            </button>
          </div>

          {/* Model Engine Selector (Gemini, Grok, Local Server, On-Device Cache) */}
          <label className="relative inline-flex items-center">
            <Cpu
              className="w-4 h-4 text-slate-500 absolute left-3 pointer-events-none"
              aria-hidden="true"
            />
            <span className="sr-only">AI Model Provider</span>
            <select
              value={settings.strictOfflineMode ? 'offline-cache' : settings.preferredProvider}
              onChange={(e) => {
                const choice = e.target.value as AIProviderChoice;
                onUpdateSettings({
                  preferredProvider: choice,
                  strictOfflineMode: choice === 'offline-cache',
                });
              }}
              className="min-h-[44px] pl-9 pr-7 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-900 dark:text-slate-100 focus-visible:outline-2 focus-visible:outline-teal-600"
            >
              <option value="auto">Model: Auto (Cache + Server)</option>
              <option value="gemini">
                Gemini {providers.gemini ? '(Ready)' : '(Env Key Needed)'}
              </option>
              <option value="grok">
                Grok xAI {providers.grok ? '(Ready)' : '(Env Key Needed)'}
              </option>
              <option value="local">
                Local LLM Server {providers.local ? '(Ready)' : '(URL Needed)'}
              </option>
              <option value="offline-cache">On-Device Offline Cache</option>
            </select>
          </label>

          {/* Searchable 200+ Indian Languages + World Languages Selector */}
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={langFilter}
              onChange={(e) => setLangFilter(e.target.value)}
              placeholder="Filter 208 Indian langs..."
              aria-label="Filter Indian and world languages"
              className="min-h-[44px] w-44 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-teal-600"
            />
            <label className="relative inline-flex items-center">
              <Globe
                className="w-4 h-4 text-slate-500 absolute left-3 pointer-events-none"
                aria-hidden="true"
              />
              <span className="sr-only">Output Language</span>
              <select
                value={settings.languageCode}
                onChange={(e) => void handleLanguageChange(e.target.value)}
                className="min-h-[44px] max-w-[260px] pl-9 pr-8 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-900 dark:text-slate-100 focus-visible:outline-2 focus-visible:outline-teal-600"
              >
                {filteredLanguageGroups.official.length > 0 && (
                  <optgroup label={`Official Indian Languages (${filteredLanguageGroups.official.length})`}>
                    {filteredLanguageGroups.official.map((lang) => (
                      <option key={lang.code} value={lang.code}>
                        {lang.name} — {lang.nativeName}
                      </option>
                    ))}
                  </optgroup>
                )}
                {filteredLanguageGroups.regional.length > 0 && (
                  <optgroup label={`Regional, State & Tribal Languages of India (${filteredLanguageGroups.regional.length})`}>
                    {filteredLanguageGroups.regional.map((lang) => (
                      <option key={lang.code} value={lang.code}>
                        {lang.name} — {lang.nativeName}{lang.stateOrArea ? ` (${lang.stateOrArea})` : ''}
                      </option>
                    ))}
                  </optgroup>
                )}
                {filteredLanguageGroups.global.length > 0 && (
                  <optgroup label={`World Languages (${filteredLanguageGroups.global.length})`}>
                    {filteredLanguageGroups.global.map((lang) => (
                      <option key={lang.code} value={lang.code}>
                        {lang.name} — {lang.nativeName}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
          </div>
        </div>
      </div>

      {/* Main 2-Column Balanced Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Live Camera & Full-Face / Lip / Sign Vision Stage */}
        <div className="lg:col-span-7 flex flex-col">
          <CameraLipStage
            mode="recognize"
            mirrorFrontCamera={settings.mirrorFrontCamera}
            onToggleMirror={() =>
              onUpdateSettings({ mirrorFrontCamera: !settings.mirrorFrontCamera })
            }
            captureFramesForOnline={canUseOnlineAi}
            captureDurationMs={2000}
            isProcessing={isProcessing}
            onCaptureComplete={(p) => void handleCaptureComplete(p)}
            onQuickGestureTrigger={(key) => handleQuickPhrase(key, 'gesture')}
          />
        </div>

        {/* Right: Real-Time Speech, Text & WhatsApp Output Panel */}
        <div className="lg:col-span-5 flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-5 sm:p-6 justify-between gap-5">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Real-Time Speech & Text Output
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {canUseOnlineAi
                    ? 'Hybrid Online AI + Personal Offline Model'
                    : '100% Offline Private Local Engine'}
                  {' · '}
                  {currentLang.nativeName}
                  {currentLang.stateOrArea ? ` · ${currentLang.stateOrArea}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onUpdateSettings({ autoSpeak: !settings.autoSpeak })}
                className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                Auto-Speak: {settings.autoSpeak ? 'On' : 'Off'}
              </button>
            </div>

            {/* High-Contrast Output Box */}
            <div className="relative">
              <textarea
                value={activeText}
                onChange={(e) => {
                  setActiveText(e.target.value);
                  setHasFeedbackSubmitted(false);
                }}
                dir={currentLang.dir ?? 'ltr'}
                rows={3}
                placeholder={`Move lips, express with your face, or sign in front of either camera (${currentLang.name})...`}
                aria-label="Recognized speech and text output"
                className={`w-full rounded-xl bg-slate-50 dark:bg-slate-950/70 border p-4 text-slate-900 dark:text-white placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-teal-600 resize-none leading-snug font-display font-semibold transition-colors ${
                  isProcessing
                    ? 'border-teal-500 bg-teal-50/40 dark:bg-teal-950/30'
                    : 'border-slate-200 dark:border-slate-800'
                } ${settings.largeTextMode ? 'text-2xl sm:text-3xl' : 'text-xl sm:text-2xl'}`}
              />
              {(isTranslating || isProcessing) && (
                <div className="absolute right-3 bottom-3 inline-flex items-center gap-1.5 text-xs text-teal-700 dark:text-teal-300 font-semibold">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{isProcessing ? 'Reading lips & writing reply...' : 'Translating...'}</span>
                </div>
              )}
            </div>

            {/* Instant Written AI Reply / Answer Card */}
            {lastResult?.writtenAnswer && (
              <div
                aria-live="polite"
                className="rounded-xl bg-teal-50/70 dark:bg-teal-950/40 border border-teal-200/90 dark:border-teal-900/70 p-3.5 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-teal-800 dark:text-teal-300">
                      Written Reply / Answer ({currentLang.nativeName})
                    </p>
                    <p
                      dir={currentLang.dir ?? 'ltr'}
                      className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white leading-snug"
                    >
                      {lastResult.writtenAnswer}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleSpeak(lastResult.writtenAnswer, settings.languageCode)}
                      className="min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-teal-200 dark:border-teal-800 hover:border-teal-600 text-xs font-semibold text-teal-800 dark:text-teal-200 inline-flex items-center gap-1 whitespace-nowrap"
                      title="Speak written answer aloud"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      <span>Speak</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (!lastResult.writtenAnswer) return;
                        setActiveText(lastResult.writtenAnswer);
                        notify('Written reply loaded into message box');
                      }}
                      className="min-h-[36px] px-2.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold whitespace-nowrap"
                    >
                      Use Reply
                    </button>
                  </div>
                </div>

                {lastResult.suggestedReplies && lastResult.suggestedReplies.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-2 border-t border-teal-200/60 dark:border-teal-900/60">
                    {lastResult.suggestedReplies.map((reply) => (
                      <button
                        key={reply}
                        type="button"
                        onClick={() => {
                          setActiveText(reply);
                          onAddConversationTurn('me', reply, settings.languageCode);
                          if (settings.autoSpeak) handleSpeak(reply, settings.languageCode);
                        }}
                        className="min-h-[36px] px-3 py-1 rounded-lg bg-white/90 dark:bg-slate-900/90 border border-teal-200 dark:border-teal-800 hover:border-teal-600 text-xs font-semibold text-slate-800 dark:text-slate-100 transition-colors"
                      >
                        {reply}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Clean unboxed recognition metadata (Face · Lips · Sign Language) */}
            {lastResult && (
              <div className="text-xs text-slate-500 dark:text-slate-400 space-y-1.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span>
                    {lastResult.engineUsed === 'online-gemini'
                      ? 'Gemini AI'
                      : lastResult.engineUsed === 'online-grok'
                      ? 'Grok (xAI)'
                      : lastResult.engineUsed === 'local-server'
                      ? 'Local Model Server'
                      : 'Offline Local Cache'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{lastResult.confidence}% match</span>
                  <span aria-hidden="true">·</span>
                  <span>Lips: {lastResult.visemeSequence}</span>
                </div>

                {(lastResult.faceExpression || (lastResult.signLanguage && lastResult.signLanguage !== 'None')) && (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-600 dark:text-slate-300">
                    {lastResult.faceExpression && (
                      <span>Face: {lastResult.faceExpression}</span>
                    )}
                    {lastResult.faceExpression && lastResult.signLanguage && lastResult.signLanguage !== 'None' && (
                      <span aria-hidden="true">·</span>
                    )}
                    {lastResult.signLanguage && lastResult.signLanguage !== 'None' && (
                      <span>Sign: {lastResult.signLanguage}</span>
                    )}
                  </div>
                )}

                {lastResult.fastExplanation && (
                  <div className="pt-1.5 flex items-start justify-between gap-2 text-slate-700 dark:text-slate-200 border-t border-slate-100 dark:border-slate-800">
                    <p className="leading-relaxed">{lastResult.fastExplanation}</p>
                    <button
                      type="button"
                      onClick={() => handleSpeak(lastResult.fastExplanation, 'en-IN')}
                      className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-teal-600 text-[11px] font-semibold text-teal-800 dark:text-teal-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                      title="Speak fast face, lip, and sign explanation"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      <span>Speak Explain</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {englishGloss && currentLang.code.split('-')[0] !== 'en' && (
              <p className="text-xs text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
                <Languages className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Meaning / Pronunciation: {englishGloss}</span>
              </p>
            )}

            {/* Adaptive Learning: Confirm or Tap Alternative to Train Model */}
            {lastResult && activeText.trim().length > 0 && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    Teach your personal model:
                  </span>
                  <button
                    type="button"
                    onClick={handleConfirmLearning}
                    disabled={hasFeedbackSubmitted}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                      hasFeedbackSubmitted
                        ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                        : 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white'
                    }`}
                  >
                    {hasFeedbackSubmitted ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Learned</span>
                      </>
                    ) : (
                      <>
                        <ThumbsUp className="w-3.5 h-3.5" />
                        <span>Confirm Correct</span>
                      </>
                    )}
                  </button>
                </div>

                {lastResult.alternatives.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {lastResult.alternatives.map((alt) => (
                      <button
                        key={alt}
                        type="button"
                        onClick={() => handleSelectAlternative(alt)}
                        className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-teal-600 hover:text-teal-800 dark:hover:text-teal-300 transition-colors"
                      >
                        Did you mean: {alt}?
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {errorNotice && (
              <p className="text-xs font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-xl px-3.5 py-2.5">
                {errorNotice}
              </p>
            )}

            {feedbackNotice && (
              <p className="text-xs font-medium text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 rounded-xl px-3.5 py-2.5">
                {feedbackNotice}
              </p>
            )}
          </div>

          {/* Primary Actions: Speak, Jarvis Explain, Save Encrypted, WhatsApp Send */}
          <div className="space-y-3 pt-3 border-t border-slate-100 dark:border-slate-800">
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => handleSpeak()}
                disabled={!activeText.trim()}
                className="min-h-[48px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-45 whitespace-nowrap"
              >
                {isSpeaking ? (
                  <>
                    <VolumeX className="w-4 h-4" />
                    <span>Stop Voice</span>
                  </>
                ) : (
                  <>
                    <Volume2 className="w-4 h-4" />
                    <span>Speak Aloud</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => void handleJarvisExplain()}
                disabled={!activeText.trim() || isJarvisLoading}
                className="min-h-[48px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-45 whitespace-nowrap"
              >
                {isJarvisLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Bot className="w-4 h-4" />
                )}
                <span>Jarvis Explain</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleSaveToVault}
              disabled={!activeText.trim()}
              className="w-full min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-900 dark:text-slate-100 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-45 whitespace-nowrap"
            >
              <BookmarkPlus className="w-4 h-4" />
              <span>Save to Encrypted Vault</span>
            </button>

            {/* WhatsApp Direct Share Row */}
            <div className="flex items-center gap-2">
              {contacts.length > 0 && (
                <select
                  value={selectedContactId}
                  onChange={(e) => setSelectedContactId(e.target.value)}
                  aria-label="Select WhatsApp contact"
                  className="min-h-[46px] max-w-[140px] px-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 truncate"
                >
                  <option value="">Any WhatsApp</option>
                  {contacts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              )}

              <a
                href={activeText.trim() ? whatsappHref : '#'}
                target={activeText.trim() ? '_blank' : undefined}
                rel="noopener noreferrer"
                onClick={(e) => {
                  if (!activeText.trim()) e.preventDefault();
                }}
                aria-disabled={!activeText.trim()}
                className={`flex-1 min-h-[46px] px-4 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
                  activeText.trim()
                    ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-400 pointer-events-none'
                }`}
              >
                <MessageCircle className="w-4 h-4 shrink-0" />
                <span>
                  Send WhatsApp{selectedContact ? ` to ${selectedContact.name}` : ''}
                </span>
              </a>

              <button
                type="button"
                onClick={() => void handleCopyText()}
                disabled={!activeText.trim()}
                className="min-h-[46px] min-w-[46px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center transition-colors disabled:opacity-45 shrink-0"
                title="Copy message"
                aria-label="Copy message"
              >
                <Copy className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Jarvis Explain Assistive Breakdown Panel */}
      <JarvisExplainPanel
        explanation={jarvisData}
        isLoading={isJarvisLoading}
        error={jarvisError}
        speechRate={settings.speechRate}
        speechPitch={settings.speechPitch}
        onSelectReply={handleSelectJarvisReply}
        onClose={() => {
          setJarvisData(null);
          setJarvisError('');
        }}
      />

      {/* Sign Video Recorder & Incoming WhatsApp Sign Video AI Decoder */}
      <SignVideoWhatsAppStudio
        isOnline={isOnline}
        onlineAiAvailable={onlineAiAvailable}
        settings={settings}
        currentLang={currentLang}
        learnedProfiles={learnedProfiles}
        contacts={contacts}
        onApplyToMainOutput={(text, englishMeaning) => {
          setActiveText(text);
          setEnglishGloss(englishMeaning ?? '');
          onAddConversationTurn('me', text, currentLang.code);
        }}
      />

      {/* Essential Multilingual Quick-Speak Strip (Works 100% Offline) */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              One-Tap Essential Phrases
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Instant offline speech and WhatsApp phrases in {currentLang.name} ({currentLang.nativeName})
            </p>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {learnedProfiles.length} personal lip profiles trained
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
          {quickPhrases.map((item) => (
            <button
              key={item.key}
              type="button"
              dir={currentLang.dir ?? 'ltr'}
              onClick={() => handleQuickPhrase(item.key, 'quick-phrase')}
              className={`min-h-[54px] px-3.5 py-2.5 rounded-xl border text-left transition-colors flex flex-col justify-center ${
                item.category === 'emergency'
                  ? 'border-amber-200 dark:border-amber-900/60 bg-amber-50/50 dark:bg-amber-950/20 hover:border-amber-500'
                  : 'border-slate-200/90 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 hover:border-teal-600 hover:bg-teal-50/40 dark:hover:bg-teal-950/30'
              }`}
            >
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug line-clamp-2">
                {item.localizedText}
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                {item.gestureCue}
              </span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
};
