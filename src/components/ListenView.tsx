import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  BookmarkPlus,
  Bot,
  ClipboardPaste,
  FileAudio,
  Globe,
  Hand,
  Loader2,
  MessageCircle,
  Mic,
  MicOff,
  Search,
  Send,
  Trash2,
  Vibrate,
  Volume2,
} from 'lucide-react';
import { JarvisExplainPanel } from './JarvisExplainPanel';
import { SignLanguagePlayer } from './SignLanguagePlayer';
import {
  GLOBAL_LANGUAGES,
  INDIAN_OFFICIAL_LANGUAGES,
  INDIAN_REGIONAL_LANGUAGES,
  WORLD_LANGUAGES,
  getLanguageByCode,
  getLocalizedCorePhrase,
  matchOfflineCorePhraseAcrossLanguages,
  searchLanguages,
  type CorePhraseKey,
} from '../lib/languages';
import { buildOfflineJarvisExplanation } from '../lib/jarvisOffline';
import {
  getCachedJarvisExplanation,
  getCachedSignTranslation,
  getCachedTranslation,
  setCachedJarvisExplanation,
  setCachedSignTranslation,
  setCachedTranslation,
} from '../lib/modelCache';
import { translateSentenceToSignOffline } from '../lib/signTranslator';
import { buildWhatsAppUrl, speakText, triggerHapticPulse } from '../lib/speechEngine';
import type {
  AppSettings,
  ConversationTurn,
  JarvisExplanation,
  SavedMessage,
  SignSystem,
  SignTranslationResult,
  WhatsAppContact,
} from '../types';

interface ListenViewProps {
  isOnline: boolean;
  onlineAiAvailable: boolean;
  settings: AppSettings;
  contacts: WhatsAppContact[];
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
  contacts,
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

  // WhatsApp Incoming Voice Note / Text + Live 208-Language AI Voice Recorder + Bidirectional Reply state
  const [isTranscribingAudio, setIsTranscribingAudio] = useState(false);
  const [isRecording208Voice, setIsRecording208Voice] = useState(false);
  const [whatsappReplyDraft, setWhatsappReplyDraft] = useState('');
  const [translatedReplyForPartner, setTranslatedReplyForPartner] = useState('');
  const [isTranslatingReply, setIsTranslatingReply] = useState(false);
  const [selectedReplyContactId, setSelectedReplyContactId] = useState<string>('');
  const [langSearchQuery, setLangSearchQuery] = useState('');
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const manualInputRef = useRef<HTMLInputElement | null>(null);
  const recorder208Ref = useRef<MediaRecorder | null>(null);
  const recorder208StreamRef = useRef<MediaStream | null>(null);
  const recorder208ChunksRef = useRef<Blob[]>([]);

  // Free & Instant Voice-to-Sign Language Translator state
  const [signSystem, setSignSystem] = useState<SignSystem>(() =>
    settings.partnerLanguageCode.endsWith('-IN') || settings.languageCode.endsWith('-IN') ? 'ISL' : 'ASL'
  );
  const [autoConvertToSign, setAutoConvertToSign] = useState(true);
  const [signTranslation, setSignTranslation] = useState<SignTranslationResult | null>(null);
  const [isEnhancingSign, setIsEnhancingSign] = useState(false);
  const signReqIdRef = useRef(0);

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

  const filteredLanguages = useMemo(() => {
    const q = langSearchQuery.trim();
    if (!q) return null;
    return searchLanguages(q);
  }, [langSearchQuery]);

  const canTranslateOnline =
    isOnline &&
    !settings.strictOfflineMode &&
    onlineAiAvailable &&
    partnerLang.code.split('-')[0] !== myLang.code.split('-')[0];

  const convertSentenceToSign = useCallback(
    async (sentence: string, overrideSystem?: SignSystem, sourceLangLabel?: string) => {
      const clean = sentence.trim();
      if (!clean) return;
      const targetSys = overrideSystem ?? signSystem;
      const langLabel = sourceLangLabel ?? partnerLang.name;
      const reqId = ++signReqIdRef.current;

      // 1) Check instant 0ms local App Cache first (100% free & offline)
      const cached = getCachedSignTranslation(clean, targetSys);
      if (cached) {
        setSignTranslation(cached);
        setIsEnhancingSign(false);
        return;
      }

      // 2) Render instant (< 1ms) offline visual sign sequence immediately so there is zero wait
      const instantOffline = translateSentenceToSignOffline({
        sentence: clean,
        sourceLanguageName: langLabel,
        signSystem: targetSys,
        replyLanguageCode: myLang.code,
      });
      setSignTranslation(instantOffline);

      // 3) If online AI is enabled, refine full regional-language sentence into native ISL/ASL grammar quickly & cache it
      const canUseOnlineSign =
        isOnline &&
        !settings.strictOfflineMode &&
        settings.preferredProvider !== 'offline-cache' &&
        onlineAiAvailable;

      if (!canUseOnlineSign) {
        setIsEnhancingSign(false);
        return;
      }

      setIsEnhancingSign(true);
      try {
        const res = await fetch('/api/speech-to-sign', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sentence: clean,
            sourceLanguageName: langLabel,
            targetUserLanguageName: myLang.name,
            replyLanguageName: myLang.name,
            signSystem: targetSys,
            provider: settings.preferredProvider,
          }),
        });
        if (!res.ok) return;
        const data = (await res.json()) as SignTranslationResult;
        if (signReqIdRef.current === reqId && Array.isArray(data.steps) && data.steps.length > 0) {
          setCachedSignTranslation(data);
          setSignTranslation(data);
          if (
            data.userLanguageTranslation &&
            data.userLanguageTranslation.toLowerCase() !== clean.toLowerCase()
          ) {
            setTranslatedCaption(data.userLanguageTranslation);
          }
        }
      } catch {
        // Keep instant offline translation displayed seamlessly
      } finally {
        if (signReqIdRef.current === reqId) {
          setIsEnhancingSign(false);
        }
      }
    },
    [
      isOnline,
      myLang.code,
      myLang.name,
      onlineAiAvailable,
      partnerLang.name,
      settings.preferredProvider,
      settings.strictOfflineMode,
      signSystem,
    ]
  );

  const handleChangeSignSystem = (nextSystem: SignSystem) => {
    setSignSystem(nextSystem);
    const activeSentence = (signTranslation?.originalSentence || latestFinalCaption || interimCaption).trim();
    if (activeSentence) {
      void convertSentenceToSign(activeSentence, nextSystem);
    }
  };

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

    // Immediately convert complete spoken/typed sentence into visual Sign Language (ISL/ASL)
    if (autoConvertToSign) {
      void convertSentenceToSign(clean, signSystem, partnerLang.name);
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

  const translateAndRecordRef = useRef(translateAndRecordPartnerTurn);
  translateAndRecordRef.current = translateAndRecordPartnerTurn;

  const stopListening = () => {
    shouldKeepListeningRef.current = false;
    setIsListening(false);
    setInterimCaption('');
    setVisualAlertActive(false);
    setAudioLevel(0);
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
        'Live voice-to-text is not supported by this browser engine. Try Chrome/Edge/Safari, or type/paste below.'
      );
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = true;
      // Regional Indian dialects without native Web Speech packs automatically use their supported Indian fallback locale
      const recognitionLang = partnerLang.ttsFallback || settings.partnerLanguageCode || 'en-IN';
      rec.lang = recognitionLang;
      let triedFallbackLang = false;

      rec.onstart = () => {
        setIsListening(true);
      };

      rec.onresult = (event) => {
        let interim = '';
        setVisualAlertActive(true);
        setAudioLevel(0.65);
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          const text = result[0]?.transcript ?? '';
          if (result.isFinal) {
            void translateAndRecordRef.current(text);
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
        } else if (ev.error === 'language-not-supported' && !triedFallbackLang) {
          triedFallbackLang = true;
          rec.lang = settings.partnerLanguageCode.endsWith('-IN') ? 'hi-IN' : 'en-IN';
        } else if (ev.error === 'network') {
          setStatusError(
            'Browser speech recognition requires device offline voice packs or an active connection. You can also type or paste WhatsApp messages below.'
          );
        } else if (ev.error !== 'no-speech' && ev.error !== 'aborted') {
          setStatusError(`Voice capture note: ${ev.error}`);
        }
      };

      rec.onend = () => {
        setVisualAlertActive(false);
        setAudioLevel(0);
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

      // Avoid opening a second parallel getUserMedia mic stream on mobile phones where OS locks mic to one consumer
      const isMobileDevice = /android|iphone|ipad|ipod/i.test(navigator.userAgent);
      if (!isMobileDevice) {
        void startAudioMeter();
      }
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Unable to start voice-to-text.');
      setIsListening(false);
    }
  };

  useEffect(() => {
    return () => {
      stopListening();
      if (recorder208Ref.current && recorder208Ref.current.state !== 'inactive') {
        try {
          recorder208Ref.current.stop();
        } catch {
          // ignore
        }
      }
      if (recorder208StreamRef.current) {
        recorder208StreamRef.current.getTracks().forEach((t) => t.stop());
        recorder208StreamRef.current = null;
      }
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
    setWhatsappReplyDraft(reply);
    onAddConversationTurn('me', reply, settings.languageCode);
    speakText({
      text: reply,
      languageCode: settings.languageCode,
      rate: settings.speechRate,
      pitch: settings.speechPitch,
    });
  };

  const handlePasteWhatsAppText = async () => {
    setStatusError('');
    try {
      if (!navigator.clipboard?.readText) {
        manualInputRef.current?.focus();
        setStatusError('Clipboard read is restricted in this browser — paste the WhatsApp message into the box below.');
        return;
      }
      const pasted = (await navigator.clipboard.readText()).trim();
      if (!pasted) {
        manualInputRef.current?.focus();
        setStatusError('Clipboard is empty. Copy a WhatsApp message first, then tap Paste WhatsApp Text.');
        return;
      }
      setManualPartnerInput('');
      await translateAndRecordPartnerTurn(pasted);
      setSavedNotice('WhatsApp text converted to Sign Language immediately.');
      setTimeout(() => setSavedNotice(''), 2800);
    } catch {
      manualInputRef.current?.focus();
      setStatusError('Paste permission was blocked — tap inside the sentence box below and paste the WhatsApp message.');
    }
  };

  const transcribeAudioBlobToSign = async (blob: Blob, successLabel: string) => {
    setStatusError('');
    setSavedNotice('');

    if (blob.size > 12 * 1024 * 1024) {
      setStatusError('Voice recording is larger than 12 MB. Please record or select a shorter message.');
      return;
    }

    const canTranscribeOnline =
      isOnline &&
      !settings.strictOfflineMode &&
      settings.preferredProvider !== 'offline-cache' &&
      onlineAiAvailable;

    if (!canTranscribeOnline) {
      setStatusError(
        '208-language AI voice transcription needs an online connection (disable Offline Lock). You can still type or paste any message offline for instant Sign Language.'
      );
      return;
    }

    setIsTranscribingAudio(true);
    try {
      const audioDataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Could not read the recorded voice audio.'));
        reader.readAsDataURL(blob);
      });

      const res = await fetch('/api/transcribe-audio-to-sign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioDataUrl,
          sourceLanguageName: partnerLang.name,
          targetUserLanguageName: myLang.name,
          replyLanguageName: myLang.name,
          signSystem,
        }),
      });

      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || `Voice translation returned ${res.status}`);
      }

      const data = (await res.json()) as SignTranslationResult;
      const transcript = (data.originalSentence || '').trim();
      if (!transcript) {
        throw new Error('Could not hear clear speech in that recording. Please speak closer to the microphone.');
      }

      const translatedForMe = (data.userLanguageTranslation || data.englishMeaning || '').trim();
      setLatestFinalCaption(transcript);
      setTranslatedCaption(
        translatedForMe && translatedForMe.toLowerCase() !== transcript.toLowerCase()
          ? translatedForMe
          : ''
      );

      if (Array.isArray(data.steps) && data.steps.length > 0) {
        setCachedSignTranslation(data);
        setSignTranslation(data);
      } else {
        await convertSentenceToSign(transcript, signSystem, data.detectedLanguage || partnerLang.name);
      }

      if (settings.hapticFeedback) {
        triggerHapticPulse([30, 35, 30]);
      }

      onAddConversationTurn(
        'partner',
        transcript,
        partnerLang.code,
        translatedForMe && translatedForMe.toLowerCase() !== transcript.toLowerCase()
          ? translatedForMe
          : undefined
      );

      setSavedNotice(
        data.detectedLanguage
          ? `${successLabel} (${data.detectedLanguage} → ${myLang.name} & 3D ${signSystem})`
          : successLabel
      );
      setTimeout(() => setSavedNotice(''), 3800);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not decode that voice message.';
      setStatusError(msg);
    } finally {
      setIsTranscribingAudio(false);
    }
  };

  const handleOpenWhatsAppVoiceNote = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await transcribeAudioBlobToSign(file, 'WhatsApp voice note converted to 3D Sign Language');
  };

  const stopRecord208Voice = () => {
    const rec = recorder208Ref.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }
    setIsRecording208Voice(false);
  };

  const startRecord208Voice = async () => {
    setStatusError('');
    setSavedNotice('');

    if (isListening) {
      stopListening();
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setStatusError('Voice recording is not supported in this browser. Use Live Voice Mic or type the sentence.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recorder208StreamRef.current = stream;
      recorder208ChunksRef.current = [];

      const mimeCandidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
      const chosenMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
      const recorder = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);
      recorder208Ref.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recorder208ChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        if (recorder208StreamRef.current) {
          recorder208StreamRef.current.getTracks().forEach((t) => t.stop());
          recorder208StreamRef.current = null;
        }
        const chunks = recorder208ChunksRef.current;
        recorder208ChunksRef.current = [];
        setIsRecording208Voice(false);
        if (chunks.length === 0) return;
        const finalMime = chosenMime.split(';')[0] || 'audio/webm';
        const audioBlob = new Blob(chunks, { type: finalMime });
        if (audioBlob.size < 400) {
          setStatusError('Recording was too short. Tap Record, speak a sentence, then tap Stop.');
          return;
        }
        void transcribeAudioBlobToSign(audioBlob, '208-language voice converted to 3D Sign Language');
      };

      recorder.start();
      setIsRecording208Voice(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Microphone permission denied.';
      setStatusError(`Unable to record voice: ${msg}`);
      setIsRecording208Voice(false);
    }
  };

  const handleSpeakReplyToPartner = async (replyText: string) => {
    const clean = replyText.trim();
    if (!clean) return;
    setWhatsappReplyDraft(clean);

    const sameLanguage = partnerLang.code.split('-')[0] === myLang.code.split('-')[0];
    if (sameLanguage) {
      setTranslatedReplyForPartner('');
      onAddConversationTurn('me', clean, settings.languageCode);
      speakText({
        text: clean,
        languageCode: partnerLang.ttsFallback || partnerLang.code,
        rate: settings.speechRate,
        pitch: settings.speechPitch,
      });
      return;
    }

    let translated = '';

    // 1) Instant local translation cache
    const cached = getCachedTranslation(clean, partnerLang.code);
    if (cached?.translatedText) {
      translated = cached.translatedText;
    }

    // 2) Instant offline 208-language core phrase dictionary fallback
    if (!translated) {
      const offlineKey = matchOfflineCorePhraseAcrossLanguages(clean);
      if (offlineKey) {
        const candidate = getLocalizedCorePhrase(offlineKey, partnerLang.code);
        if (candidate && candidate.toLowerCase() !== clean.toLowerCase()) {
          translated = candidate;
        }
      }
    }

    // 3) Online AI translation into any of the 208 Indian & world languages
    const canTranslateReplyOnline =
      !translated &&
      isOnline &&
      !settings.strictOfflineMode &&
      settings.preferredProvider !== 'offline-cache' &&
      onlineAiAvailable;

    if (canTranslateReplyOnline) {
      setIsTranslatingReply(true);
      try {
        const res = await fetch('/api/translate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: clean,
            sourceLanguageName: myLang.name,
            targetLanguageName: partnerLang.name,
            provider: settings.preferredProvider,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            translatedText?: string;
            transliteration?: string;
            providerUsed?: string;
          };
          if (data.translatedText?.trim()) {
            translated = data.translatedText.trim();
            setCachedTranslation(clean, partnerLang.code, {
              translatedText: translated,
              transliteration: data.transliteration || '',
              providerUsed: data.providerUsed || 'gemini',
            });
          }
        }
      } catch {
        // fallback cleanly to speaking original reply
      } finally {
        setIsTranslatingReply(false);
      }
    }

    const spokenText = translated || clean;
    setTranslatedReplyForPartner(translated && translated !== clean ? translated : '');
    onAddConversationTurn(
      'me',
      clean,
      settings.languageCode,
      translated && translated !== clean ? translated : undefined
    );
    speakText({
      text: spokenText,
      languageCode: partnerLang.ttsFallback || partnerLang.code,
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
    setWhatsappReplyDraft(reply);
    onAddConversationTurn('me', reply, settings.languageCode);
    speakText({
      text: reply,
      languageCode: settings.languageCode,
      rate: settings.speechRate,
      pitch: settings.speechPitch,
    });
  };

  const selectedReplyContact = useMemo(
    () => contacts.find((c) => c.id === selectedReplyContactId),
    [contacts, selectedReplyContactId]
  );

  const whatsappReplyHref = useMemo(
    () => buildWhatsAppUrl(whatsappReplyDraft.trim(), selectedReplyContact?.phone),
    [whatsappReplyDraft, selectedReplyContact]
  );

  const activeDisplayCaption = interimCaption || latestFinalCaption;

  return (
    <div className="space-y-6">
      {/* Header & Two-Person 208-Language Control Bar */}
      <div className="space-y-4 pb-5 border-b border-slate-200/80 dark:border-slate-800">
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50 [text-wrap:balance]">
              Two-Person 208-Language Voice & 3D Sign Translator
            </h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Talk with another person in any of India’s 208 official, regional & tribal languages or world languages — converts spoken voice or text into 3D Sign Language and speaks your answers back in their language.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setAutoConvertToSign((prev) => !prev)}
              className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
                autoConvertToSign
                  ? 'border-teal-600 bg-teal-50/70 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Hand className="w-4 h-4" />
              <span>Voice → Sign: {autoConvertToSign ? 'Auto' : 'Manual'}</span>
            </button>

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
              <span>Haptic: {settings.hapticFeedback ? 'On' : 'Off'}</span>
            </button>
          </div>
        </div>

        {/* Searchable Two-Person 208+ Language Bar */}
        <div className="rounded-2xl bg-slate-50/90 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="relative flex-1 min-w-[220px] flex items-center">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" aria-hidden="true" />
              <input
                type="search"
                value={langSearchQuery}
                onChange={(e) => setLangSearchQuery(e.target.value)}
                placeholder={`Search all ${WORLD_LANGUAGES.length} Indian & world languages (e.g. Bhojpuri, Santali, Tulu, Odia, Tamil, Arabic)...`}
                aria-label="Search all 208 Indian and world languages"
                className="w-full min-h-[42px] pl-9 pr-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-teal-600"
              />
            </label>
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
              {filteredLanguages
                ? `${filteredLanguages.length} matching language${filteredLanguages.length === 1 ? '' : 's'}`
                : `${INDIAN_OFFICIAL_LANGUAGES.length + INDIAN_REGIONAL_LANGUAGES.length} Indian + ${GLOBAL_LANGUAGES.length} World Languages`}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] items-center gap-2.5">
            {/* Person A: Other Person's Spoken/Written Language */}
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" aria-hidden="true" />
                <span>Other Person’s Language (Speaks / Writes)</span>
              </span>
              <select
                value={settings.partnerLanguageCode}
                onChange={(e) => {
                  onUpdateSettings({ partnerLanguageCode: e.target.value });
                  setTranslatedReplyForPartner('');
                  if (isListening) {
                    stopListening();
                  }
                }}
                aria-label="Other Person's Language"
                className="min-h-[44px] w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-900 dark:text-slate-100"
              >
                {filteredLanguages ? (
                  <>
                    {!filteredLanguages.some((l) => l.code === partnerLang.code) && (
                      <option value={partnerLang.code}>
                        {partnerLang.name} — {partnerLang.nativeName}
                      </option>
                    )}
                    {filteredLanguages.map((lang) => (
                      <option key={lang.code} value={lang.code}>
                        {lang.name} — {lang.nativeName}{lang.stateOrArea ? ` (${lang.stateOrArea})` : ''}
                      </option>
                    ))}
                  </>
                ) : (
                  <>
                    <optgroup label={`Official Indian Languages (${INDIAN_OFFICIAL_LANGUAGES.length})`}>
                      {INDIAN_OFFICIAL_LANGUAGES.map((lang) => (
                        <option key={lang.code} value={lang.code}>
                          {lang.name} — {lang.nativeName}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label={`Regional & Tribal Languages of India (${INDIAN_REGIONAL_LANGUAGES.length})`}>
                      {INDIAN_REGIONAL_LANGUAGES.map((lang) => (
                        <option key={lang.code} value={lang.code}>
                          {lang.name} — {lang.nativeName}{lang.stateOrArea ? ` (${lang.stateOrArea})` : ''}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label={`World Languages (${GLOBAL_LANGUAGES.length})`}>
                      {GLOBAL_LANGUAGES.map((lang) => (
                        <option key={lang.code} value={lang.code}>
                          {lang.name} — {lang.nativeName}
                        </option>
                      ))}
                    </optgroup>
                  </>
                )}
              </select>
            </label>

            {/* Swap Languages for Two-Person Turn Taking */}
            <div className="flex justify-center md:pt-5">
              <button
                type="button"
                onClick={() => {
                  onUpdateSettings({
                    partnerLanguageCode: settings.languageCode,
                    languageCode: settings.partnerLanguageCode,
                  });
                  setTranslatedReplyForPartner('');
                  if (isListening) {
                    stopListening();
                  }
                }}
                title="Swap Other Person's Language and My Language"
                aria-label="Swap languages between the two people"
                className="min-h-[44px] min-w-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:border-teal-600 text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors"
              >
                <ArrowLeftRight className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                <span className="md:sr-only">Swap Languages</span>
              </button>
            </div>

            {/* Person B: My Language (Understands & Answers In) */}
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <Hand className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" aria-hidden="true" />
                <span>My Language (Captions & Replies)</span>
              </span>
              <select
                value={settings.languageCode}
                onChange={(e) => {
                  onUpdateSettings({ languageCode: e.target.value });
                  setTranslatedReplyForPartner('');
                }}
                aria-label="My Language"
                className="min-h-[44px] w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-900 dark:text-slate-100"
              >
                {filteredLanguages ? (
                  <>
                    {!filteredLanguages.some((l) => l.code === myLang.code) && (
                      <option value={myLang.code}>
                        {myLang.name} — {myLang.nativeName}
                      </option>
                    )}
                    {filteredLanguages.map((lang) => (
                      <option key={lang.code} value={lang.code}>
                        {lang.name} — {lang.nativeName}{lang.stateOrArea ? ` (${lang.stateOrArea})` : ''}
                      </option>
                    ))}
                  </>
                ) : (
                  <>
                    <optgroup label={`Official Indian Languages (${INDIAN_OFFICIAL_LANGUAGES.length})`}>
                      {INDIAN_OFFICIAL_LANGUAGES.map((lang) => (
                        <option key={lang.code} value={lang.code}>
                          {lang.name} — {lang.nativeName}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label={`Regional & Tribal Languages of India (${INDIAN_REGIONAL_LANGUAGES.length})`}>
                      {INDIAN_REGIONAL_LANGUAGES.map((lang) => (
                        <option key={lang.code} value={lang.code}>
                          {lang.name} — {lang.nativeName}{lang.stateOrArea ? ` (${lang.stateOrArea})` : ''}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label={`World Languages (${GLOBAL_LANGUAGES.length})`}>
                      {GLOBAL_LANGUAGES.map((lang) => (
                        <option key={lang.code} value={lang.code}>
                          {lang.name} — {lang.nativeName}
                        </option>
                      ))}
                    </optgroup>
                  </>
                )}
              </select>
            </label>
          </div>
        </div>
      </div>

      {/* 3D AI Sign Language Man & Direct Two-Person Answer Loop */}
      <SignLanguagePlayer
        translation={signTranslation}
        signSystem={signSystem}
        isEnhancing={isEnhancingSign}
        onChangeSignSystem={handleChangeSignSystem}
        isListening={isListening}
        onToggleListening={isListening ? stopListening : startListening}
        isRecording208Voice={isRecording208Voice}
        isTranscribing208Voice={isTranscribingAudio}
        onToggleRecord208Voice={isRecording208Voice ? stopRecord208Voice : () => void startRecord208Voice()}
        speakerLanguageName={partnerLang.nativeName}
        partnerLanguageName={partnerLang.name}
        partnerLanguageCode={partnerLang.code}
        onTranslateSentence={(text) => void translateAndRecordPartnerTurn(text)}
        onPasteWhatsAppText={() => void handlePasteWhatsAppText()}
        myLanguageCode={myLang.code}
        myLanguageName={myLang.nativeName}
        speechRate={settings.speechRate}
        speechPitch={settings.speechPitch}
        contacts={contacts}
        replyDraft={whatsappReplyDraft}
        onChangeReplyDraft={(val) => {
          setWhatsappReplyDraft(val);
          if (!val.trim()) setTranslatedReplyForPartner('');
        }}
        translatedReplyPreview={translatedReplyForPartner}
        isTranslatingReply={isTranslatingReply}
        onSpeakReplyToPartner={(reply) => void handleSpeakReplyToPartner(reply)}
        selectedContactId={selectedReplyContactId}
        onChangeSelectedContactId={setSelectedReplyContactId}
        onAnswerSent={(reply) => onAddConversationTurn('me', reply, settings.languageCode)}
        onConvertReplyToSign={(reply) => void convertSentenceToSign(reply, signSystem, myLang.name)}
      />

      {/* Main Split: Live Caption Display + Two-Way Conversation */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left 7 cols: Giant High-Contrast Live Caption Board */}
        <div className="lg:col-span-7 flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-5 sm:p-6 justify-between gap-5">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {isListening ? 'Listening for complete sentence' : 'Microphone paused'}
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
                    ? 'Speak naturally in any language — your full sentence will appear here and convert into visual Sign Language automatically...'
                    : 'Tap Start Listening & Sign below or type a sentence so a sign-language person can immediately see it in ISL/ASL.'}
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
            {/* Primary Microphone Toggle + Convert to Sign + Jarvis + Save */}
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={isListening ? stopListening : startListening}
                className={`flex-1 min-w-[190px] min-h-[48px] px-5 rounded-xl font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
                  isListening
                    ? 'bg-amber-600 hover:bg-amber-700 text-white'
                    : 'bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white'
                }`}
              >
                {isListening ? (
                  <>
                    <MicOff className="w-4 h-4" />
                    <span>Stop Listening</span>
                  </>
                ) : (
                  <>
                    <Mic className="w-4 h-4" />
                    <span>Start Listening & Sign</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => void convertSentenceToSign(activeDisplayCaption, signSystem, partnerLang.name)}
                disabled={!activeDisplayCaption}
                className="min-h-[48px] px-4 rounded-xl border border-teal-600/60 bg-teal-50/70 dark:bg-teal-950/50 hover:bg-teal-100/70 dark:hover:bg-teal-950 text-teal-900 dark:text-teal-200 text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                <Hand className="w-4 h-4" />
                <span>Show as Sign</span>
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
                className="min-h-[48px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-2 disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                <BookmarkPlus className="w-4 h-4" />
                <span>Save</span>
              </button>
            </div>

            {/* WhatsApp Incoming Voice Note & Text -> Sign Language Bridge */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <input
                ref={audioInputRef}
                type="file"
                accept="audio/*,.ogg,.opus,.m4a,.mp3,.wav,.aac,.webm"
                onChange={(e) => void handleOpenWhatsAppVoiceNote(e)}
                className="hidden"
                aria-label="Open incoming WhatsApp voice note audio"
              />
              <button
                type="button"
                onClick={() => audioInputRef.current?.click()}
                disabled={isTranscribingAudio}
                className="flex-1 min-w-[190px] min-h-[44px] px-3.5 rounded-xl border border-emerald-600/50 bg-emerald-50/70 dark:bg-emerald-950/35 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200 text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                {isTranscribingAudio ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>Reading Voice Note...</span>
                  </>
                ) : (
                  <>
                    <FileAudio className="w-4 h-4 shrink-0" />
                    <span>Open WhatsApp Voice Note</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => void handlePasteWhatsAppText()}
                className="flex-1 min-w-[175px] min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
              >
                <ClipboardPaste className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
                <span>Paste WhatsApp Text</span>
              </button>
            </div>

            {/* Partner Type-to-Sign & Caption Input (Works 100% Free & Offline in any browser) */}
            <form onSubmit={handlePartnerManualSubmit} className="flex items-center gap-2">
              <input
                ref={manualInputRef}
                type="text"
                value={manualPartnerInput}
                onChange={(e) => setManualPartnerInput(e.target.value)}
                placeholder="Or paste / type any WhatsApp message in any language to show in Sign Language..."
                aria-label="Type or paste a WhatsApp sentence to convert into Sign Language and captions"
                className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-teal-600"
              />
              <button
                type="submit"
                disabled={!manualPartnerInput.trim()}
                className="min-h-[44px] px-4 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-semibold inline-flex items-center gap-1.5 hover:bg-slate-800 dark:hover:bg-white disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Send className="w-4 h-4" />
                <span>Translate to Sign</span>
              </button>
            </form>

            {/* Instant Spoken Quick Replies + Direct WhatsApp Word Reply */}
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
              <div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                  Tap to speak aloud & prepare a WhatsApp word reply ({myLang.nativeName}):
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

              {/* Direct Sign-to-WhatsApp Word Reply Bar */}
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={whatsappReplyDraft}
                  onChange={(e) => setWhatsappReplyDraft(e.target.value)}
                  placeholder="Write or tap a reply to send directly back on WhatsApp..."
                  aria-label="Reply text to send on WhatsApp"
                  className="flex-1 min-w-[180px] min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-emerald-600"
                />

                {contacts.length > 0 && (
                  <select
                    value={selectedReplyContactId}
                    onChange={(e) => setSelectedReplyContactId(e.target.value)}
                    aria-label="Select WhatsApp contact for reply"
                    className="min-h-[44px] max-w-[140px] px-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 truncate"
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
                  href={whatsappReplyDraft.trim() ? whatsappReplyHref : '#'}
                  target={whatsappReplyDraft.trim() ? '_blank' : undefined}
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    if (!whatsappReplyDraft.trim()) {
                      e.preventDefault();
                      return;
                    }
                    onAddConversationTurn('me', whatsappReplyDraft.trim(), settings.languageCode);
                  }}
                  aria-disabled={!whatsappReplyDraft.trim()}
                  className={`min-h-[44px] px-4 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
                    whatsappReplyDraft.trim()
                      ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-400 pointer-events-none'
                  }`}
                >
                  <MessageCircle className="w-4 h-4 shrink-0" />
                  <span>
                    Reply on WhatsApp{selectedReplyContact ? ` · ${selectedReplyContact.name}` : ''}
                  </span>
                </a>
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
                  Spoken sentences and lip-read replies appear here side by side. Tap “Show Sign” on any message to display it in ISL/ASL.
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
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={() => void convertSentenceToSign(turn.text, signSystem)}
                      className="text-teal-700 dark:text-teal-400 hover:underline font-medium"
                    >
                      Show Sign
                    </button>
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
