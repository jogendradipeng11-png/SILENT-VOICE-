import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Bot,
  Globe,
  Loader2,
  MessageCircle,
  Mic,
  MicOff,
  Send,
  Trash2,
  Vibrate,
  Volume2,
} from 'lucide-react';
import { JarvisExplainPanel } from './JarvisExplainPanel';
import {
  GLOBAL_LANGUAGES,
  INDIAN_LANGUAGES,
  getLanguageByCode,
  getLocalizedCorePhrase,
  type CorePhraseKey,
} from '../lib/languages';
import { buildOfflineJarvisExplanation } from '../lib/jarvisOffline';
import {
  getCachedJarvisExplanation,
  getCachedTranslation,
  setCachedJarvisExplanation,
  setCachedTranslation,
} from '../lib/modelCache';
import { buildWhatsAppUrl, speakText, triggerHapticPulse } from '../lib/speechEngine';
import type { AppSettings, ConversationTurn, JarvisExplanation, SavedMessage } from '../types';

interface ListenViewProps {
  isOnline: boolean;
  onlineAiAvailable: boolean;
  settings: AppSettings;
  conversation: ConversationTurn[];
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onAddConversationTurn: (
    speaker: 'me' | 'partner',
    text: string,
    languageCode: string,
    translatedText?: string
  ) => void;
  onClearConversation: () => void;
  onSaveMessage: (msg: Omit<SavedMessage, 'id' | 'createdAt'>) => void;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  start: () => void;
  stop: () => void;
}

export const ListenView: React.FC<ListenViewProps> = ({
  isOnline,
  onlineAiAvailable,
  settings,
  conversation,
  onUpdateSettings,
  onAddConversationTurn,
  onClearConversation,
  onSaveMessage,
}) => {
  const [isListening, setIsListening] = useState(false);
  const [interimCaption, setInterimCaption] = useState('');
  const [latestFinalCaption, setLatestFinalCaption] = useState('');
  const [translatedCaption, setTranslatedCaption] = useState('');
  const [audioLevel, setAudioLevel] = useState(0);
  const [visualAlertActive, setVisualAlertActive] = useState(false);
  const [statusError, setStatusError] = useState('');
  const [manualPartnerInput, setManualPartnerInput] = useState('');
  const [savedNotice, setSavedNotice] = useState('');
  const [jarvisData, setJarvisData] = useState<JarvisExplanation | null>(null);
  const [isJarvisLoading, setIsJarvisLoading] = useState(false);
  const [jarvisError, setJarvisError] = useState('');

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const meterRafRef = useRef<number | null>(null);
  const shouldKeepListeningRef = useRef(false);

  const partnerLang = useMemo(
    () => getLanguageByCode(settings.partnerLanguageCode),
    [settings.partnerLanguageCode]
  );
  const myLang = useMemo(
    () => getLanguageByCode(settings.languageCode),
    [settings.languageCode]
  );

  const canTranslateOnline =
    isOnline &&
    !settings.strictOfflineMode &&
    onlineAiAvailable &&
    partnerLang.code.split('-')[0] !== myLang.code.split('-')[0];

  const stopAudioMeter = () => {
    if (meterRafRef.current !== null) {
      cancelAnimationFrame(meterRafRef.current);
      meterRafRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setAudioLevel(0);
  };

  const startAudioMeter = async () => {
    try {
      if (!navigator.mediaDevices?.getUserMedia) return;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);

      const data = new Uint8Array(analyser.frequencyBinCount);
      const update = () => {
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        const avg = sum / data.length / 255;
        setAudioLevel(Math.min(1, avg * 2.4));
        if (avg > 0.14) {
          setVisualAlertActive(true);
        } else {
          setVisualAlertActive(false);
        }
        meterRafRef.current = requestAnimationFrame(update);
      };
      meterRafRef.current = requestAnimationFrame(update);
    } catch {
      // Visual audio meter is supplementary; speech recognition may still work
    }
  };

  const translateAndRecordPartnerTurn = async (text: string) => {
    const clean = text.trim();
    if (!clean) return;
    setLatestFinalCaption(clean);
    setTranslatedCaption('');

    if (settings.hapticFeedback) {
      triggerHapticPulse(40);
    }

    if (partnerLang.code.split('-')[0] !== myLang.code.split('-')[0]) {
      const cached = getCachedTranslation(clean, myLang.code);
      if (cached) {
        setTranslatedCaption(cached.translatedText);
        onAddConversationTurn('partner', clean, partnerLang.code, cached.translatedText);
        return;
      }
    }

    if (canTranslateOnline && settings.preferredProvider !== 'offline-cache') {
      try {
        const res = await fetch('/api/translate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: clean,
            sourceLanguage: partnerLang.name,
            targetLanguage: myLang.code,
            targetLanguageName: myLang.name,
            provider: settings.preferredProvider,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            translatedText?: string;
            transliteration?: string;
            providerUsed?: string;
          };
          if (data.translatedText) {
            setCachedTranslation(clean, myLang.code, {
              translatedText: data.translatedText,
              transliteration: data.transliteration ?? '',
              providerUsed: data.providerUsed ?? 'gemini',
            });
            setTranslatedCaption(data.translatedText);
            onAddConversationTurn('partner', clean, partnerLang.code, data.translatedText);
            return;
          }
        }
      } catch {
        // Record untranslated caption cleanly
      }
    }

    onAddConversationTurn('partner', clean, partnerLang.code);
  };

  const stopListening = () => {
    shouldKeepListeningRef.current = false;
    setIsListening(false);
    setInterimCaption('');
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore stop race
      }
      recognitionRef.current = null;
    }
    stopAudioMeter();
  };

  const startListening = () => {
    setStatusError('');
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechRec = w.SpeechRecognition ?? w.webkitSpeechRecognition;

    if (!SpeechRec) {
      setStatusError(
        'Live voice-to-text is not supported by this browser engine. Try Chrome/Edge/Safari, or let your conversation partner type below.'
      );
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = settings.partnerLanguageCode;

      rec.onstart = () => {
        setIsListening(true);
      };

      rec.onresult = (event) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          const text = result[0]?.transcript ?? '';
          if (result.isFinal) {
            void translateAndRecordPartnerTurn(text);
          } else {
            interim += text;
          }
        }
        setInterimCaption(interim);
      };

      rec.onerror = (ev) => {
        if (ev.error === 'not-allowed') {
          setStatusError('Microphone permission was denied. Allow microphone access to hear live captions.');
          shouldKeepListeningRef.current = false;
          setIsListening(false);
          stopAudioMeter();
        } else if (ev.error === 'network') {
          setStatusError(
            'Browser speech recognition requires device offline voice packs or an active connection. Your partner can also type directly below.'
          );
        } else if (ev.error !== 'no-speech' && ev.error !== 'aborted') {
          setStatusError(`Voice capture note: ${ev.error}`);
        }
      };

      rec.onend = () => {
        if (shouldKeepListeningRef.current) {
          try {
            rec.start();
          } catch {
            setIsListening(false);
          }
        } else {
          setIsListening(false);
        }
      };

      recognitionRef.current = rec;
      shouldKeepListeningRef.current = true;
      rec.start();
      void startAudioMeter();
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Unable to start voice-to-text.');
      setIsListening(false);
    }
  };

  useEffect(() => {
    return () => {
      stopListening();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handlePartnerManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualPartnerInput.trim()) return;
    void translateAndRecordPartnerTurn(manualPartnerInput);
    setManualPartnerInput('');
  };

  const handleQuickReply = (key: CorePhraseKey) => {
    const reply = getLocalizedCorePhrase(key, settings.languageCode);
    onAddConversationTurn('me', reply, settings.languageCode);
    speakText({
      text: reply,
      languageCode: settings.languageCode,
      rate: settings.speechRate,
      pitch: settings.speechPitch,
    });
  };

  const handleSaveCaption = (text: string) => {
    if (!text.trim()) return;
    onSaveMessage({
      text: text.trim(),
      languageCode: partnerLang.code,
      languageName: partnerLang.name,
      source: 'voice-heard',
    });
    setSavedNotice('Caption encrypted and saved to Vault');
    setTimeout(() => setSavedNotice(''), 2600);
  };

  const handleJarvisExplainCaption = async () => {
    const caption = (translatedCaption || latestFinalCaption || interimCaption).trim();
    if (!caption) return;
    setJarvisError('');

    const cached = getCachedJarvisExplanation(caption, myLang.code);
    if (cached) {
      setJarvisData(cached);
      return;
    }

    const canUseOnline =
      isOnline &&
      !settings.strictOfflineMode &&
      settings.preferredProvider !== 'offline-cache' &&
      onlineAiAvailable;
    if (!canUseOnline) {
      const offline = buildOfflineJarvisExplanation({
        phrase: caption,
        languageCode: myLang.code,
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
          phrase: caption,
          languageCode: myLang.code,
          languageName: myLang.name,
          contextMode: 'heard-caption',
          provider: settings.preferredProvider,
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
      setJarvisError(`${msg} Showing Offline Jarvis explanation.`);
      setJarvisData(
        buildOfflineJarvisExplanation({
          phrase: caption,
          languageCode: myLang.code,
        })
      );
    } finally {
      setIsJarvisLoading(false);
    }
  };

  const handleSpeakJarvisReply = (reply: string) => {
    onAddConversationTurn('me', reply, settings.languageCode);
    speakText({
      text: reply,
      languageCode: settings.languageCode,
      rate: settings.speechRate,
      pitch: settings.speechPitch,
    });
  };

  const activeDisplayCaption = interimCaption || latestFinalCaption;

  return (
    <div className="space-y-6">
      {/* Header & Speaker Language Control */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-slate-200/80 dark:border-slate-800">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50 [text-wrap:balance]">
            Live Voice-to-Text Captions
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Visual speech captions and sound alerts for users with impaired hearing, paired with instant spoken replies.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="relative inline-flex items-center">
            <Globe className="w-4 h-4 text-slate-500 absolute left-3 pointer-events-none" aria-hidden="true" />
            <span className="sr-only">Speaker Language</span>
            <select
              value={settings.partnerLanguageCode}
              onChange={(e) => {
                onUpdateSettings({ partnerLanguageCode: e.target.value });
                if (isListening) {
                  stopListening();
                }
              }}
              className="min-h-[44px] pl-9 pr-8 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-900 dark:text-slate-100"
            >
              <optgroup label="Indian Languages (All 22 Official)">
                {INDIAN_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    Speaker: {lang.name} — {lang.nativeName}
                  </option>
                ))}
              </optgroup>
              <optgroup label="World Languages">
                {GLOBAL_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    Speaker: {lang.name}
                  </option>
                ))}
              </optgroup>
            </select>
          </label>

          <button
            type="button"
            onClick={() => onUpdateSettings({ hapticFeedback: !settings.hapticFeedback })}
            className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
              settings.hapticFeedback
                ? 'border-teal-600 bg-teal-50/70 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Vibrate className="w-4 h-4" />
            <span>Haptic Alert: {settings.hapticFeedback ? 'On' : 'Off'}</span>
          </button>
        </div>
      </div>

      {/* Main Split: Live Caption Display + Two-Way Conversation */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left 7 cols: Giant High-Contrast Live Caption Board */}
        <div className="lg:col-span-7 flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-5 sm:p-6 justify-between gap-5">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {isListening ? 'Listening for voice' : 'Microphone paused'}
                </span>
                <span aria-hidden="true">·</span>
                <span>{partnerLang.nativeName}</span>
                {canTranslateOnline && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>Auto-translating to {myLang.name}</span>
                  </>
                )}
              </div>

              {/* Sound activity bar for hearing-impaired visual cue */}
              <div className="flex items-center gap-1 h-5" aria-hidden="true">
                {[0.2, 0.45, 0.7, 0.9, 0.6, 0.35].map((mult, idx) => (
                  <span
                    key={idx}
                    className={`w-1 rounded-full transition-transform duration-100 ${
                      visualAlertActive ? 'bg-teal-600 dark:bg-teal-400' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                    style={{
                      height: '18px',
                      transform: `scaleY(${Math.max(0.2, Math.min(1, audioLevel * mult * 1.6))})`,
                    }}
                  />
                ))}
              </div>
            </div>

            {/* Live Caption Screen */}
            <div
              aria-live="polite"
              dir={partnerLang.dir ?? 'ltr'}
              className={`min-h-[210px] rounded-xl p-5 sm:p-6 flex flex-col justify-center transition-colors border ${
                visualAlertActive
                  ? 'bg-teal-50/60 dark:bg-teal-950/30 border-teal-500/60'
                  : 'bg-slate-50 dark:bg-slate-950/70 border-slate-200 dark:border-slate-800'
              }`}
            >
              {activeDisplayCaption ? (
                <div className="space-y-3">
                  <p
                    className={`font-display font-semibold text-slate-900 dark:text-white leading-snug ${
                      settings.largeTextMode ? 'text-3xl sm:text-4xl' : 'text-2xl sm:text-3xl'
                    }`}
                  >
                    {activeDisplayCaption}
                  </p>
                  {translatedCaption && (
                    <p
                      dir={myLang.dir ?? 'ltr'}
                      className="text-lg sm:text-xl font-medium text-teal-800 dark:text-teal-300 pt-3 border-t border-slate-200 dark:border-slate-800"
                    >
                      {translatedCaption}
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-base sm:text-lg text-slate-500 dark:text-slate-400">
                  {isListening
                    ? 'Waiting for someone to speak nearby...'
                    : 'Tap Start Live Captions below so spoken words appear here in large, readable text.'}
                </p>
              )}
            </div>

            {statusError && (
              <p className="text-xs font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-xl px-3.5 py-2.5">
                {statusError}
              </p>
            )}

            {savedNotice && (
              <p className="text-xs font-medium text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 rounded-xl px-3.5 py-2.5">
                {savedNotice}
              </p>
            )}
          </div>

          <div className="space-y-4">
            {/* Primary Microphone Toggle + Save */}
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={isListening ? stopListening : startListening}
                className={`flex-1 min-w-[200px] min-h-[48px] px-5 rounded-xl font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
                  isListening
                    ? 'bg-amber-600 hover:bg-amber-700 text-white'
                    : 'bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white'
                }`}
              >
                {isListening ? (
                  <>
                    <MicOff className="w-4 h-4" />
                    <span>Stop Live Captions</span>
                  </>
                ) : (
                  <>
                    <Mic className="w-4 h-4" />
                    <span>Start Live Captions</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => void handleJarvisExplainCaption()}
                disabled={!activeDisplayCaption || isJarvisLoading}
                className="min-h-[48px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                {isJarvisLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Bot className="w-4 h-4" />
                )}
                <span>Jarvis Explain</span>
              </button>

              <button
                type="button"
                onClick={() => handleSaveCaption(translatedCaption || latestFinalCaption)}
                disabled={!latestFinalCaption}
                className="min-h-[48px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-2 disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                <BookmarkPlus className="w-4 h-4" />
                <span>Save</span>
              </button>
            </div>

            {/* Partner Type-to-Caption Fallback (Works 100% Offline in any browser) */}
            <form onSubmit={handlePartnerManualSubmit} className="flex items-center gap-2">
              <input
                type="text"
                value={manualPartnerInput}
                onChange={(e) => setManualPartnerInput(e.target.value)}
                placeholder="Or let the other person type here directly (works offline)..."
                aria-label="Partner text input for captions"
                className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-teal-600"
              />
              <button
                type="submit"
                disabled={!manualPartnerInput.trim()}
                className="min-h-[44px] px-4 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-semibold inline-flex items-center gap-1.5 hover:bg-slate-800 dark:hover:bg-white disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Send className="w-4 h-4" />
                <span>Show</span>
              </button>
            </form>

            {/* Instant Spoken Quick Replies for User */}
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                Tap to speak a quick reply aloud ({myLang.nativeName}):
              </p>
              <div className="flex flex-wrap gap-2">
                {(['speak_slowly', 'understand', 'yes', 'no', 'thank_you', 'wait'] as CorePhraseKey[]).map(
                  (key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => handleQuickReply(key)}
                      className="min-h-[40px] px-3.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-teal-600 bg-slate-50/70 dark:bg-slate-800/60 text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Volume2 className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400 shrink-0" />
                      <span>{getLocalizedCorePhrase(key, settings.languageCode)}</span>
                    </button>
                  )
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Right 5 cols: Two-Way Dialogue Transcript */}
        <div className="lg:col-span-5 flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-5 sm:p-6">
          <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Two-Way Conversation Log
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                {conversation.length} {conversation.length === 1 ? 'message' : 'messages'} · Encrypted locally
              </p>
            </div>
            {conversation.length > 0 && (
              <button
                type="button"
                onClick={onClearConversation}
                className="min-h-[40px] px-3 rounded-lg text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 inline-flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto max-h-[420px] py-4 space-y-3">
            {conversation.length === 0 ? (
              <div className="h-full min-h-[220px] flex flex-col items-center justify-center text-center px-4">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  No conversation yet
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-xs">
                  Lip-read phrases and live partner captions will appear here side by side so you can follow and share the dialogue.
                </p>
              </div>
            ) : (
              conversation.map((turn) => (
                <div
                  key={turn.id}
                  className={`flex flex-col ${turn.speaker === 'me' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                      turn.speaker === 'me'
                        ? 'bg-teal-700 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    <p className="font-medium">{turn.text}</p>
                    {turn.translatedText && (
                      <p
                        className={`mt-1.5 pt-1.5 text-xs border-t ${
                          turn.speaker === 'me'
                            ? 'border-white/20 text-teal-100'
                            : 'border-slate-200 dark:border-slate-700 text-teal-800 dark:text-teal-300'
                        }`}
                      >
                        {turn.translatedText}
                      </p>
                    )}
                  </div>
                  <div className="mt-1 px-1 text-[11px] text-slate-400 flex items-center gap-2 tabular-nums">
                    <span>{turn.speaker === 'me' ? 'You' : 'Speaker'}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {new Date(turn.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>

          {conversation.length > 0 && (
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
              <a
                href={buildWhatsAppUrl(
                  conversation
                    .slice(-10)
                    .map((t) => `${t.speaker === 'me' ? 'Me' : 'Speaker'}: ${t.text}`)
                    .join('\n')
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[44px] px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
              >
                <MessageCircle className="w-4 h-4" />
                <span>Share Transcript via WhatsApp</span>
              </a>
            </div>
          )}
        </div>
      </div>

      {/* Jarvis Explain for Heard Speech Captions */}
      <JarvisExplainPanel
        explanation={jarvisData}
        isLoading={isJarvisLoading}
        error={jarvisError}
        speechRate={settings.speechRate}
        speechPitch={settings.speechPitch}
        onSelectReply={handleSpeakJarvisReply}
        onClose={() => {
          setJarvisData(null);
          setJarvisError('');
        }}
      />
    </div>
  );
};
