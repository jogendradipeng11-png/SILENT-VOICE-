import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Download,
  Film,
  Hand,
  Loader2,
  Maximize2,
  MessageCircle,
  Mic,
  MicOff,
  Minimize2,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Send,
  Share2,
  Square,
  User,
  Volume2,
} from 'lucide-react';
import type { SignStep, SignSystem, SignTranslationResult, WhatsAppContact } from '../types';
import { exportSignActionVideo, renderSignerFrame } from '../lib/signActionAnimator';
import { buildWhatsAppUrl, speakText } from '../lib/speechEngine';
import { Sign3DManStage, Sign3DManStageHandle } from './Sign3DManStage';

interface SignLanguagePlayerProps {
  translation: SignTranslationResult | null;
  signSystem: SignSystem;
  isEnhancing?: boolean;
  onChangeSignSystem: (system: SignSystem) => void;
  /** Live voice capture from the other person */
  isListening?: boolean;
  onToggleListening?: () => void;
  /** Universal 208-language AI Voice Recorder (works for regional & tribal languages unsupported by browser Web Speech) */
  isRecording208Voice?: boolean;
  isTranscribing208Voice?: boolean;
  onToggleRecord208Voice?: () => void;
  speakerLanguageName?: string;
  partnerLanguageName?: string;
  partnerLanguageCode?: string;
  /** Optional quick-convert callback so users can type or paste WhatsApp text right on this stage */
  onTranslateSentence?: (sentence: string) => void;
  onPasteWhatsAppText?: () => void;
  /** Direct User Answer Loop props */
  myLanguageCode?: string;
  myLanguageName?: string;
  speechRate?: number;
  speechPitch?: number;
  contacts?: WhatsAppContact[];
  replyDraft?: string;
  onChangeReplyDraft?: (value: string) => void;
  translatedReplyPreview?: string;
  isTranslatingReply?: boolean;
  onSpeakReplyToPartner?: (replyText: string) => void;
  selectedContactId?: string;
  onChangeSelectedContactId?: (id: string) => void;
  onAnswerSent?: (replyText: string) => void;
  onConvertReplyToSign?: (replyText: string) => void;
}

const QUICK_TEST_PHRASES = [
  'What is your name?',
  'Where do you work?',
  'Did you eat food?',
  'Please help me call my mother',
];

export const SignLanguagePlayer: React.FC<SignLanguagePlayerProps> = ({
  translation,
  signSystem,
  isEnhancing = false,
  onChangeSignSystem,
  isListening = false,
  onToggleListening,
  isRecording208Voice = false,
  isTranscribing208Voice = false,
  onToggleRecord208Voice,
  speakerLanguageName = 'Any Language',
  partnerLanguageName = 'Other Person',
  partnerLanguageCode = 'en-IN',
  onTranslateSentence,
  onPasteWhatsAppText,
  myLanguageCode = 'en-IN',
  myLanguageName = 'English',
  speechRate = 1,
  speechPitch = 1,
  contacts = [],
  replyDraft: controlledReplyDraft,
  onChangeReplyDraft,
  translatedReplyPreview = '',
  isTranslatingReply = false,
  onSpeakReplyToPartner,
  selectedContactId: controlledContactId,
  onChangeSelectedContactId,
  onAnswerSent,
  onConvertReplyToSign,
}) => {
  const [viewMode, setViewMode] = useState<'3d' | '2d'>('3d');
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [speedMs, setSpeedMs] = useState<number>(1650);
  const [isFullscreenCard, setIsFullscreenCard] = useState(false);

  // Local fallback state when reply props are not controlled
  const [internalReplyDraft, setInternalReplyDraft] = useState('');
  const [internalContactId, setInternalContactId] = useState('');
  const [quickInput, setQuickInput] = useState('');

  // Video export / share state
  const [isExportingVideo, setIsExportingVideo] = useState(false);
  const [videoNotice, setVideoNotice] = useState('');
  const [videoError, setVideoError] = useState('');

  const replyDraft = controlledReplyDraft !== undefined ? controlledReplyDraft : internalReplyDraft;
  const setReplyDraft = onChangeReplyDraft ?? setInternalReplyDraft;
  const selectedContactId = controlledContactId !== undefined ? controlledContactId : internalContactId;
  const setSelectedContactId = onChangeSelectedContactId ?? setInternalContactId;

  const stage3DRef = useRef<Sign3DManStageHandle | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const progressBarRef = useRef<HTMLDivElement | null>(null);

  // High-precision animation clock refs for 2D fallback canvas
  const animRef = useRef<{
    rafId: number | null;
    elapsedMs: number;
    lastTs: number | null;
    lastReportedStep: number;
  }>({
    rafId: null,
    elapsedMs: 0,
    lastTs: null,
    lastReportedStep: 0,
  });

  const activeViewMode: '3d' | '2d' = webglUnavailable ? '2d' : viewMode;
  const totalSteps = translation?.steps.length ?? 0;

  // Reset timeline smoothly whenever a new sentence translation arrives
  useEffect(() => {
    setStepIndex(0);
    setIsPlaying(true);
    setVideoNotice('');
    setVideoError('');
    animRef.current.elapsedMs = 0;
    animRef.current.lastTs = null;
    animRef.current.lastReportedStep = 0;
  }, [translation?.originalSentence, translation?.signSystem, translation?.steps.length]);

  // 60 FPS 2D Studio Performer Canvas Loop (only runs when user switches to 2D mode)
  useEffect(() => {
    if (activeViewMode !== '2d' || !translation || !canvasRef.current) return;

    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssWidth = 440;
    const cssHeight = 330;
    if (canvas.width !== cssWidth * dpr || canvas.height !== cssHeight * dpr) {
      canvas.width = cssWidth * dpr;
      canvas.height = cssHeight * dpr;
    }

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const steps = translation.steps;
    const safeTotal = Math.max(1, steps.length);
    const totalCycleMs = safeTotal * speedMs;

    const drawAtElapsed = (ms: number) => {
      const wrapped = ((ms % totalCycleMs) + totalCycleMs) % totalCycleMs;
      const idx = Math.min(safeTotal - 1, Math.floor(wrapped / speedMs));
      const rawPhase = (wrapped - idx * speedMs) / speedMs;
      const phase = prefersReduced ? 0.5 : rawPhase;
      const prevStep = idx > 0 ? steps[idx - 1] : safeTotal > 1 ? steps[safeTotal - 1] : undefined;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      renderSignerFrame(ctx, cssWidth, cssHeight, {
        translation,
        stepIndex: idx,
        stepPhase: phase,
        overallProgress: wrapped / totalCycleMs,
        previousStep: prevStep,
        showOverlayHud: true,
      });
      ctx.restore();

      if (progressBarRef.current) {
        progressBarRef.current.style.width = `${Math.min(100, (wrapped / totalCycleMs) * 100)}%`;
      }

      if (animRef.current.lastReportedStep !== idx) {
        animRef.current.lastReportedStep = idx;
        setStepIndex(idx);
      }
    };

    drawAtElapsed(animRef.current.elapsedMs);

    if (!isPlaying) {
      animRef.current.lastTs = null;
      return;
    }

    const loop = (ts: number) => {
      if (animRef.current.lastTs === null) {
        animRef.current.lastTs = ts;
      }
      const delta = Math.min(100, Math.max(0, ts - animRef.current.lastTs));
      animRef.current.lastTs = ts;
      animRef.current.elapsedMs = (animRef.current.elapsedMs + delta) % totalCycleMs;

      drawAtElapsed(animRef.current.elapsedMs);
      animRef.current.rafId = requestAnimationFrame(loop);
    };

    animRef.current.rafId = requestAnimationFrame(loop);

    return () => {
      if (animRef.current.rafId !== null) {
        cancelAnimationFrame(animRef.current.rafId);
        animRef.current.rafId = null;
      }
    };
  }, [activeViewMode, translation, isPlaying, speedMs, isFullscreenCard]);

  const jumpToStep = (nextIdx: number, keepPlaying = false) => {
    if (totalSteps <= 0) return;
    const normalized = ((nextIdx % totalSteps) + totalSteps) % totalSteps;
    if (activeViewMode === '3d') {
      stage3DRef.current?.jumpToStep(normalized);
    } else {
      animRef.current.elapsedMs = normalized * speedMs + speedMs * 0.25;
      animRef.current.lastTs = null;
      animRef.current.lastReportedStep = normalized;
    }
    setStepIndex(normalized);
    setIsPlaying(keepPlaying);
  };

  const handleExportOrShareVideo = async (mode: 'share' | 'download') => {
    if (!translation || isExportingVideo) return;
    setIsExportingVideo(true);
    setVideoError('');
    setVideoNotice(
      activeViewMode === '3d'
        ? 'Recording 3D AI Sign Man video clip...'
        : 'Rendering Sign Language video clip...'
    );

    try {
      const exported =
        activeViewMode === '3d' && stage3DRef.current
          ? await stage3DRef.current.exportVideo(translation, Math.min(speedMs, 1550))
          : await exportSignActionVideo(translation, Math.min(speedMs, 1550));

      const file = new File([exported.blob], exported.filename, { type: exported.mimeType });

      if (
        mode === 'share' &&
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [file] })
      ) {
        try {
          await navigator.share({
            files: [file],
            title: `SilentVoice 3D ${translation.signSystem} Sign Video`,
            text: translation.originalSentence,
          });
          setVideoNotice('3D Sign Language video shared!');
          setTimeout(() => setVideoNotice(''), 3200);
          return;
        } catch (shareErr) {
          if (shareErr instanceof Error && shareErr.name === 'AbortError') {
            setVideoNotice('');
            return;
          }
        }
      }

      const url = URL.createObjectURL(exported.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = exported.filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 5000);

      setVideoNotice(
        mode === 'share'
          ? '3D Sign Language video saved — share or replay anytime!'
          : `Saved ${exported.filename} to your device.`
      );
      setTimeout(() => setVideoNotice(''), 4200);
    } catch (err) {
      setVideoError(err instanceof Error ? err.message : 'Unable to export Sign Language video.');
      setVideoNotice('');
    } finally {
      setIsExportingVideo(false);
    }
  };

  const selectedContact = useMemo(
    () => contacts.find((c) => c.id === selectedContactId),
    [contacts, selectedContactId]
  );

  const whatsappAnswerHref = useMemo(
    () => buildWhatsAppUrl(replyDraft.trim(), selectedContact?.phone),
    [replyDraft, selectedContact]
  );

  const whatsappTranslatedHref = useMemo(
    () => buildWhatsAppUrl(translatedReplyPreview.trim(), selectedContact?.phone),
    [translatedReplyPreview, selectedContact]
  );

  const isDifferentPartnerLanguage =
    partnerLanguageCode.split('-')[0] !== myLanguageCode.split('-')[0];

  const handleSelectSuggestedReply = (reply: string) => {
    setReplyDraft(reply);
    if (onSpeakReplyToPartner && isDifferentPartnerLanguage) {
      onSpeakReplyToPartner(reply);
      return;
    }
    speakText({
      text: reply,
      languageCode: myLanguageCode,
      rate: speechRate,
      pitch: speechPitch,
    });
  };

  const handleSpeakAnswer = () => {
    const clean = replyDraft.trim();
    if (!clean) return;
    if (onSpeakReplyToPartner) {
      onSpeakReplyToPartner(clean);
      return;
    }
    onAnswerSent?.(clean);
    speakText({
      text: clean,
      languageCode: myLanguageCode,
      rate: speechRate,
      pitch: speechPitch,
    });
  };

  const handleQuickTranslateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = quickInput.trim();
    if (!clean || !onTranslateSentence) return;
    onTranslateSentence(clean);
    setQuickInput('');
  };

  const activeStep: SignStep | null = translation
    ? translation.steps[Math.min(stepIndex, Math.max(0, totalSteps - 1))] ?? {
        gloss: translation.originalSentence.toUpperCase(),
        spokenWord: translation.originalSentence,
        pose: 'open_explain',
        handMotion: 'Show clear facial expression and natural open hand gesture.',
        facialCue: 'Friendly attentive eye contact',
      }
    : null;

  const suggestedReplies = translation?.suggestedReplies ?? [];

  const cardBody = (
    <div className="space-y-5">
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/70 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
            <User className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {activeViewMode === '3d'
                ? `3D AI Sign Language Man (${signSystem})`
                : `AI Sign Language Video Action (${signSystem})`}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-1.5">
              {translation ? (
                <>
                  <span>
                    {translation.fromCache
                      ? 'Instant Local Cache (Free)'
                      : translation.mode === 'online-ai'
                      ? 'AI 3D Sign Choreography'
                      : 'Instant Offline 3D Sign Action'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{translation.sourceLanguageName}</span>
                  {isEnhancing && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-400">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        <span>Refining sign grammar & answers...</span>
                      </span>
                    </>
                  )}
                </>
              ) : (
                <span>
                  Turns another person’s voice or written language into a private 3D Sign Language AI Video for you to understand.
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 3D AI Man / 2D Studio Mode Toggle */}
          {!webglUnavailable && (
            <div
              className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-800"
              role="group"
              aria-label="Sign presenter view mode"
            >
              <button
                type="button"
                onClick={() => setViewMode('3d')}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  activeViewMode === '3d'
                    ? 'bg-teal-700 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Box className="w-3.5 h-3.5 shrink-0" />
                <span>3D AI Man</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('2d')}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  activeViewMode === '2d'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Film className="w-3.5 h-3.5 shrink-0" />
                <span>2D</span>
              </button>
            </div>
          )}

          {/* ISL / ASL Switcher */}
          <div
            className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-800"
            role="group"
            aria-label="Sign Language System"
          >
            {(['ISL', 'ASL'] as const).map((sys) => (
              <button
                key={sys}
                type="button"
                onClick={() => onChangeSignSystem(sys)}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  signSystem === sys
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {sys}
              </button>
            ))}
          </div>

          {translation && (
            <button
              type="button"
              onClick={() => setIsFullscreenCard((prev) => !prev)}
              className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-teal-600 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              {isFullscreenCard ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5" />
                  <span>Exit Full Screen</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span>Full Screen</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Main Split: 3D AI Man Stage (Left) + Voice/Write Input OR Live Sign Breakdown (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-3 border-t border-slate-100 dark:border-slate-800 items-start">
        {/* Left 6 cols: Live 3D AI Sign Man (or 2D Studio Canvas) */}
        <div className="lg:col-span-6 flex flex-col gap-3">
          {activeViewMode === '3d' ? (
            <Sign3DManStage
              ref={stage3DRef}
              translation={translation}
              isPlaying={isPlaying}
              speedMs={speedMs}
              activeStepIndex={stepIndex}
              isListening={isListening}
              progressBarRef={progressBarRef}
              onStepChange={setStepIndex}
              onWebGLError={() => setWebglUnavailable(true)}
            />
          ) : translation ? (
            <div className="relative overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-950 shadow-xs">
              <canvas
                ref={canvasRef}
                className="w-full aspect-[4/3] block"
                role="img"
                aria-label={`Animated ${translation.signSystem} sign language video action for: ${translation.originalSentence}`}
              />
            </div>
          ) : (
            <div className="w-full aspect-[4/3] rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-950 flex flex-col items-center justify-center text-center p-6 gap-2">
              <Film className="w-8 h-8 text-teal-400" />
              <p className="text-sm font-semibold text-white">2D Sign Video Stage Ready</p>
              <p className="text-xs text-slate-400 max-w-xs">
                Speak, paste a WhatsApp message, or write any sentence to generate your Sign Language video.
              </p>
            </div>
          )}

          {/* Playback & 3D Video Export Controls when a sentence is active */}
          {translation && (
            <>
              <div
                className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden cursor-pointer"
                role="progressbar"
                aria-label="3D sign language video progress"
                aria-valuemin={1}
                aria-valuemax={Math.max(1, totalSteps)}
                aria-valuenow={stepIndex + 1}
                onClick={(e) => {
                  if (totalSteps <= 0) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const ratio = Math.max(0, Math.min(0.999, (e.clientX - rect.left) / rect.width));
                  const targetIdx = Math.floor(ratio * totalSteps);
                  jumpToStep(targetIdx, isPlaying);
                }}
              >
                <div
                  ref={progressBarRef}
                  className="h-full bg-teal-600 dark:bg-teal-400 transition-[width] duration-75"
                  style={{ width: `${((stepIndex + 1) / Math.max(1, totalSteps)) * 100}%` }}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => jumpToStep(stepIndex - 1, false)}
                    disabled={totalSteps <= 1}
                    className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-teal-600 inline-flex items-center justify-center disabled:opacity-40"
                    aria-label="Previous sign"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsPlaying((prev) => !prev)}
                    className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    {isPlaying ? (
                      <>
                        <Pause className="w-3.5 h-3.5" />
                        <span>Pause</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5 fill-current" />
                        <span>Play 3D Video</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => jumpToStep(stepIndex + 1, false)}
                    disabled={totalSteps <= 1}
                    className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-teal-600 inline-flex items-center justify-center disabled:opacity-40"
                    aria-label="Next sign"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => jumpToStep(0, true)}
                    className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-teal-600 inline-flex items-center justify-center"
                    title="Replay 3D video from start"
                    aria-label="Replay 3D sign video"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setSpeedMs((prev) => (prev === 1650 ? 2350 : prev === 2350 ? 1150 : 1650))
                    }
                    className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-mono font-semibold text-slate-700 dark:text-slate-200 hover:border-teal-600 tabular-nums whitespace-nowrap shrink-0"
                    title="Change 3D sign video playback speed"
                  >
                    {speedMs === 2350 ? '0.7x' : speedMs === 1150 ? '1.4x' : '1.0x'}
                  </button>
                </div>

                {/* Export / Save Real 3D Sign Video File */}
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleExportOrShareVideo('share')}
                    disabled={isExportingVideo}
                    className="min-h-[44px] px-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
                  >
                    {isExportingVideo ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Share2 className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {isExportingVideo
                        ? 'Recording 3D...'
                        : activeViewMode === '3d'
                        ? 'Save 3D Sign Video'
                        : 'Share Sign Video'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleExportOrShareVideo('download')}
                    disabled={isExportingVideo}
                    className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-200 dark:border-slate-700 hover:border-teal-600 text-slate-700 dark:text-slate-200 inline-flex items-center justify-center disabled:opacity-50"
                    title="Download 3D Sign Language Video Clip"
                    aria-label="Download 3D Sign Language Video Clip"
                  >
                    <Download className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {videoNotice && (
                <p className="text-xs font-medium text-teal-800 dark:text-teal-300 bg-teal-50/80 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-900/60 rounded-xl px-3 py-2">
                  {videoNotice}
                </p>
              )}
              {videoError && (
                <p className="text-xs font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-xl px-3 py-2">
                  {videoError}
                </p>
              )}
            </>
          )}
        </div>

        {/* Right 6 cols: Voice/Text Input (when waiting) OR Live Sign Meaning + Step Selector */}
        <div className="lg:col-span-6 space-y-4">
          {!translation || !activeStep ? (
            <div className="space-y-4">
              <div>
                <h3 className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-50">
                  Understand Another Person in 3D Sign Language
                </h3>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  Let the other person speak aloud or write in any Indian or world language. The 3D AI Man immediately performs the complete {signSystem} Sign Language video on your screen so only you need to watch and understand.
                </p>
              </div>

              {/* 1) Voice Input from Other Person (Live Mic + Universal 208-Language AI Voice Recorder) */}
              <div className="flex flex-wrap items-center gap-2.5">
                {onToggleListening && (
                  <button
                    type="button"
                    onClick={onToggleListening}
                    className={`min-h-[48px] px-4 rounded-xl text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
                      isListening
                        ? 'bg-rose-600 hover:bg-rose-700 text-white'
                        : 'bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white'
                    }`}
                  >
                    {isListening ? (
                      <>
                        <MicOff className="w-4 h-4 shrink-0" />
                        <span>Stop Listening ({speakerLanguageName})</span>
                      </>
                    ) : (
                      <>
                        <Mic className="w-4 h-4 shrink-0" />
                        <span>Live Mic ({speakerLanguageName})</span>
                      </>
                    )}
                  </button>
                )}

                {onToggleRecord208Voice && (
                  <button
                    type="button"
                    onClick={onToggleRecord208Voice}
                    disabled={isTranscribing208Voice}
                    className={`min-h-[48px] px-4 rounded-xl text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 ${
                      isRecording208Voice
                        ? 'bg-rose-600 hover:bg-rose-700 text-white'
                        : 'bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 text-white'
                    }`}
                  >
                    {isTranscribing208Voice ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        <span>Translating 208-Lang Voice...</span>
                      </>
                    ) : isRecording208Voice ? (
                      <>
                        <Square className="w-4 h-4 fill-current shrink-0" />
                        <span>Stop &amp; Sign Now</span>
                      </>
                    ) : (
                      <>
                        <Radio className="w-4 h-4 shrink-0" />
                        <span>Speak Any of 208 Languages</span>
                      </>
                    )}
                  </button>
                )}

                {onPasteWhatsAppText && (
                  <button
                    type="button"
                    onClick={onPasteWhatsAppText}
                    className="min-h-[48px] px-4 rounded-xl border border-emerald-600/50 bg-emerald-50/70 dark:bg-emerald-950/35 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200 text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <ClipboardPaste className="w-4 h-4 shrink-0" />
                    <span>Paste WhatsApp Message</span>
                  </button>
                )}
              </div>

              {/* 2) Written Language Input */}
              {onTranslateSentence && (
                <form onSubmit={handleQuickTranslateSubmit} className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400">
                    Or let the other person write any sentence (208 Indian & World Languages)
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={quickInput}
                      onChange={(e) => setQuickInput(e.target.value)}
                      placeholder="Type any sentence (e.g. Where are you going? / आप कहाँ जा रहे हैं?)"
                      aria-label="Write a sentence for the 3D AI Sign Man"
                      className="flex-1 min-w-[200px] min-h-[46px] px-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-teal-600"
                    />
                    <button
                      type="submit"
                      disabled={!quickInput.trim()}
                      className="min-h-[46px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-45 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Box className="w-4 h-4 shrink-0" />
                      <span>Make 3D Sign Video</span>
                    </button>
                  </div>

                  {/* 1-Tap Demo Phrases */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-xs text-slate-500 dark:text-slate-400 mr-1">Try instant 3D sign:</span>
                    {QUICK_TEST_PHRASES.map((phrase) => (
                      <button
                        key={phrase}
                        type="button"
                        onClick={() => onTranslateSentence(phrase)}
                        className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:border-teal-600 text-xs font-medium text-slate-800 dark:text-slate-200 transition-colors"
                      >
                        “{phrase}”
                      </button>
                    ))}
                  </div>
                </form>
              )}
            </div>
          ) : (
            <>
              <div>
                <p className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                  Sign {stepIndex + 1} of {totalSteps} · Word: “{activeStep.spokenWord}”
                </p>
                <p className="mt-1 text-3xl sm:text-4xl font-display font-bold tracking-tight text-teal-800 dark:text-teal-300">
                  {activeStep.gloss}
                </p>
              </div>

              {activeStep.fingerspellLetters && activeStep.fingerspellLetters.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {activeStep.fingerspellLetters.map((letter, idx) => (
                    <span
                      key={`${letter}-${idx}`}
                      className="w-9 h-9 rounded-lg bg-teal-50 dark:bg-teal-950/60 border border-teal-300 dark:border-teal-800 text-sm font-mono font-bold text-teal-900 dark:text-teal-200 inline-flex items-center justify-center"
                    >
                      {letter}
                    </span>
                  ))}
                </div>
              )}

              <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                {(activeStep.handshapeLabel || activeStep.locationLabel || activeStep.palmOrientation) && (
                  <dl className="grid grid-cols-1 sm:grid-cols-3 gap-x-4 gap-y-2 pb-2 border-b border-slate-100 dark:border-slate-800/80">
                    {activeStep.handshapeLabel && (
                      <div>
                        <dt className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          Handshape
                        </dt>
                        <dd className="text-xs font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                          {activeStep.handshapeLabel}
                        </dd>
                      </div>
                    )}
                    {activeStep.locationLabel && (
                      <div>
                        <dt className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          Location
                        </dt>
                        <dd className="text-xs font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                          {activeStep.locationLabel}
                        </dd>
                      </div>
                    )}
                    {activeStep.palmOrientation && (
                      <div>
                        <dt className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          Palm Orientation
                        </dt>
                        <dd className="text-xs font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                          {activeStep.palmOrientation}
                        </dd>
                      </div>
                    )}
                  </dl>
                )}

                <div>
                  <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Movement ({translation.signSystem})
                  </h3>
                  <p className="mt-0.5 text-sm sm:text-base text-slate-900 dark:text-slate-100 leading-relaxed">
                    {activeStep.handMotion}
                  </p>
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Non-Manual Signal (Facial Grammar)
                  </h3>
                  <p className="mt-0.5 text-sm text-slate-700 dark:text-slate-300">
                    {activeStep.facialCue}
                  </p>
                </div>
              </div>

              {/* Complete Sentence & Clickable Sign Sequence Steps */}
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Other Person Said / Wrote
                  {translation.detectedLanguage ? ` (${translation.detectedLanguage})` : ''}:{' '}
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {translation.originalSentence}
                  </span>
                </p>

                {translation.userLanguageTranslation &&
                  translation.userLanguageTranslation.toLowerCase() !==
                    translation.originalSentence.toLowerCase() && (
                    <p className="text-xs text-teal-800 dark:text-teal-300 font-medium">
                      In Your Language ({myLanguageName}):{' '}
                      <span className="font-semibold">{translation.userLanguageTranslation}</span>
                    </p>
                  )}

                {translation.englishMeaning &&
                  translation.englishMeaning.toLowerCase() !==
                    translation.originalSentence.toLowerCase() &&
                  translation.englishMeaning.toLowerCase() !==
                    (translation.userLanguageTranslation || '').toLowerCase() && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      English Meaning: {translation.englishMeaning}
                    </p>
                  )}

                <div className="flex flex-wrap gap-1.5" role="list" aria-label="Sign sequence steps">
                  {translation.steps.map((step, idx) => (
                    <button
                      key={`${step.gloss}-${idx}`}
                      type="button"
                      onClick={() => jumpToStep(idx, false)}
                      className={`min-h-[38px] px-3 py-1 rounded-xl border text-xs font-semibold transition-colors ${
                        idx === stepIndex
                          ? 'bg-teal-700 border-teal-700 text-white'
                          : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:border-teal-600'
                      }`}
                    >
                      {idx + 1}. {step.gloss}
                    </button>
                  ))}
                </div>

                <p className="text-xs text-slate-500 dark:text-slate-400 pt-0.5">
                  {translation.facialGrammarSummary}
                </p>
              </div>

              {/* Quick Input for Next Voice or Written Message */}
              {(onToggleListening || onToggleRecord208Voice || onTranslateSentence) && (
                <form
                  onSubmit={handleQuickTranslateSubmit}
                  className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2"
                >
                  {onToggleListening && (
                    <button
                      type="button"
                      onClick={onToggleListening}
                      className={`min-h-[42px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                        isListening
                          ? 'bg-rose-600 hover:bg-rose-700 text-white'
                          : 'bg-teal-50 dark:bg-teal-950/50 border border-teal-600/50 text-teal-900 dark:text-teal-200 hover:bg-teal-100/80 dark:hover:bg-teal-950'
                      }`}
                    >
                      {isListening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                      <span>{isListening ? 'Stop Mic' : 'Live Mic'}</span>
                    </button>
                  )}

                  {onToggleRecord208Voice && (
                    <button
                      type="button"
                      onClick={onToggleRecord208Voice}
                      disabled={isTranscribing208Voice}
                      className={`min-h-[42px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors disabled:opacity-60 ${
                        isRecording208Voice
                          ? 'bg-rose-600 hover:bg-rose-700 text-white'
                          : 'bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 text-white'
                      }`}
                    >
                      {isTranscribing208Voice ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : isRecording208Voice ? (
                        <Square className="w-3.5 h-3.5 fill-current" />
                      ) : (
                        <Radio className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {isTranscribing208Voice
                          ? 'Translating...'
                          : isRecording208Voice
                          ? 'Stop & Sign'
                          : '208-Lang Mic'}
                      </span>
                    </button>
                  )}

                  {onTranslateSentence && (
                    <>
                      <input
                        type="text"
                        value={quickInput}
                        onChange={(e) => setQuickInput(e.target.value)}
                        placeholder="Write next message in any of 208 languages..."
                        aria-label="Write next message for 3D AI Sign Man"
                        className="flex-1 min-w-[160px] min-h-[42px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-teal-600"
                      />
                      <button
                        type="submit"
                        disabled={!quickInput.trim()}
                        className="min-h-[42px] px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs font-semibold disabled:opacity-40 whitespace-nowrap shrink-0"
                      >
                        Sign 3D
                      </button>
                    </>
                  )}
                </form>
              )}
            </>
          )}
        </div>
      </div>

      {/* Direct User Answer Loop: Answer This Message on WhatsApp or in Sign Video */}
      {translation && (
        <div className="pt-4 border-t border-slate-200/80 dark:border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Your Answer to This Message ({myLanguageName})
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Tap a smart answer or write your own reply to send straight back on WhatsApp, speak aloud, or show on the 3D AI Sign Man.
              </p>
            </div>

            {onPasteWhatsAppText && (
              <button
                type="button"
                onClick={onPasteWhatsAppText}
                className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-teal-600 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <ClipboardPaste className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                <span>Paste New WhatsApp Msg</span>
              </button>
            )}
          </div>

          {/* Contextual AI / Offline Smart Answers */}
          {suggestedReplies.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {suggestedReplies.map((reply) => (
                <button
                  key={reply}
                  type="button"
                  onClick={() => handleSelectSuggestedReply(reply)}
                  className={`min-h-[42px] px-3.5 py-1.5 rounded-xl border text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors ${
                    replyDraft === reply
                      ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/60 text-slate-800 dark:text-slate-100 hover:border-teal-600'
                  }`}
                >
                  <Send className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400 shrink-0" />
                  <span>{reply}</span>
                </button>
              ))}
            </div>
          )}

          {/* Answer Input + Contact Picker + WhatsApp / Speak / Sign Reply Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={replyDraft}
              onChange={(e) => setReplyDraft(e.target.value)}
              placeholder="Write your answer here to reply on WhatsApp or convert to 3D Sign Video..."
              aria-label="Your answer to this message"
              className="flex-1 min-w-[200px] min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-emerald-600"
            />

            {contacts.length > 0 && (
              <select
                value={selectedContactId}
                onChange={(e) => setSelectedContactId(e.target.value)}
                aria-label="Select WhatsApp contact to answer"
                className="min-h-[44px] max-w-[150px] px-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 truncate"
              >
                <option value="">Any WhatsApp</option>
                {contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={handleSpeakAnswer}
              disabled={!replyDraft.trim() || isTranslatingReply}
              className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-teal-600 text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              {isTranslatingReply ? (
                <Loader2 className="w-4 h-4 animate-spin text-teal-700 dark:text-teal-400 shrink-0" />
              ) : (
                <Volume2 className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
              )}
              <span>
                {isTranslatingReply
                  ? `Translating to ${partnerLanguageName}...`
                  : isDifferentPartnerLanguage && onSpeakReplyToPartner
                  ? `Speak in ${partnerLanguageName}`
                  : 'Speak'}
              </span>
            </button>

            {onConvertReplyToSign && (
              <button
                type="button"
                onClick={() => {
                  const clean = replyDraft.trim();
                  if (!clean) return;
                  onAnswerSent?.(clean);
                  onConvertReplyToSign(clean);
                }}
                disabled={!replyDraft.trim()}
                className="min-h-[44px] px-3.5 rounded-xl border border-teal-600/60 bg-teal-50/70 dark:bg-teal-950/40 hover:bg-teal-100/80 dark:hover:bg-teal-950 text-teal-900 dark:text-teal-200 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Hand className="w-4 h-4 shrink-0" />
                <span>Sign My Answer</span>
              </button>
            )}

            <a
              href={replyDraft.trim() ? whatsappAnswerHref : '#'}
              target={replyDraft.trim() ? '_blank' : undefined}
              rel="noopener noreferrer"
              onClick={(e) => {
                if (!replyDraft.trim()) {
                  e.preventDefault();
                  return;
                }
                onAnswerSent?.(replyDraft.trim());
              }}
              aria-disabled={!replyDraft.trim()}
              className={`min-h-[44px] px-4 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
                replyDraft.trim()
                  ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-400 pointer-events-none'
              }`}
            >
              <MessageCircle className="w-4 h-4 shrink-0" />
              <span>
                Answer on WhatsApp{selectedContact ? ` · ${selectedContact.name}` : ''}
              </span>
            </a>
          </div>

          {/* Translated Reply Preview for Two-Person Cross-Language Conversations */}
          {translatedReplyPreview && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-teal-50/70 dark:bg-teal-950/35 border border-teal-200 dark:border-teal-900/60 px-3.5 py-2.5">
              <p className="text-xs sm:text-sm text-teal-950 dark:text-teal-100">
                <span className="font-semibold text-teal-800 dark:text-teal-300">
                  Translated for Other Person ({partnerLanguageName}):
                </span>{' '}
                {translatedReplyPreview}
              </p>
              <a
                href={whatsappTranslatedHref}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[36px] px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                <span>Send in {partnerLanguageName}</span>
              </a>
            </div>
          )}
        </div>
      )}
    </div>
  );

  if (isFullscreenCard && translation) {
    return (
      <div
        className="fixed inset-0 z-50 bg-slate-950/90 p-4 sm:p-8 flex items-center justify-center overflow-y-auto"
        role="dialog"
        aria-modal="true"
        aria-label="Full screen 3D AI Sign Language Man"
      >
        <div className="w-full max-w-5xl rounded-3xl bg-white dark:bg-slate-900 border border-teal-500/50 p-6 sm:p-8 shadow-2xl">
          {cardBody}
        </div>
      </div>
    );
  }

  return (
    <section
      aria-live="polite"
      className="rounded-2xl bg-white dark:bg-slate-900 border border-teal-200/80 dark:border-teal-900/70 p-5 sm:p-6"
    >
      {cardBody}
    </section>
  );
};
