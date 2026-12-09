import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Download,
  Film,
  Hand,
  Loader2,
  Maximize2,
  Minimize2,
  MessageCircle,
  Pause,
  Play,
  RotateCcw,
  Send,
  Share2,
  Volume2,
} from 'lucide-react';
import type { SignStep, SignSystem, SignTranslationResult, WhatsAppContact } from '../types';
import { exportSignActionVideo, renderSignerFrame } from '../lib/signActionAnimator';
import { buildWhatsAppUrl, speakText } from '../lib/speechEngine';

interface SignLanguagePlayerProps {
  translation: SignTranslationResult | null;
  signSystem: SignSystem;
  isEnhancing?: boolean;
  onChangeSignSystem: (system: SignSystem) => void;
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
  selectedContactId?: string;
  onChangeSelectedContactId?: (id: string) => void;
  onAnswerSent?: (replyText: string) => void;
  onConvertReplyToSign?: (replyText: string) => void;
}

export const SignLanguagePlayer: React.FC<SignLanguagePlayerProps> = ({
  translation,
  signSystem,
  isEnhancing = false,
  onChangeSignSystem,
  onTranslateSentence,
  onPasteWhatsAppText,
  myLanguageCode = 'en-IN',
  myLanguageName = 'English',
  speechRate = 1,
  speechPitch = 1,
  contacts = [],
  replyDraft: controlledReplyDraft,
  onChangeReplyDraft,
  selectedContactId: controlledContactId,
  onChangeSelectedContactId,
  onAnswerSent,
  onConvertReplyToSign,
}) => {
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

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const progressBarRef = useRef<HTMLDivElement | null>(null);

  // High-precision animation clock refs (avoid re-rendering React 60 times/sec)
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

  // 60 FPS AI Sign Language Performer Canvas Loop
  useEffect(() => {
    if (!translation || !canvasRef.current) return;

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

    // Paint current frame immediately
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
  }, [translation, isPlaying, speedMs, isFullscreenCard]);

  const jumpToStep = (nextIdx: number, keepPlaying = false) => {
    if (totalSteps <= 0) return;
    const normalized = ((nextIdx % totalSteps) + totalSteps) % totalSteps;
    animRef.current.elapsedMs = normalized * speedMs + speedMs * 0.25;
    animRef.current.lastTs = null;
    animRef.current.lastReportedStep = normalized;
    setStepIndex(normalized);
    setIsPlaying(keepPlaying);
  };

  const handleExportOrShareVideo = async (mode: 'share' | 'download') => {
    if (!translation || isExportingVideo) return;
    setIsExportingVideo(true);
    setVideoError('');
    setVideoNotice('Rendering smooth Sign Language video clip...');

    try {
      const exported = await exportSignActionVideo(translation, Math.min(speedMs, 1550));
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
            title: `SilentVoice ${translation.signSystem} Sign Video`,
            text: translation.originalSentence,
          });
          setVideoNotice('Sign Language video shared!');
          setTimeout(() => setVideoNotice(''), 3200);
          return;
        } catch (shareErr) {
          if (shareErr instanceof Error && shareErr.name === 'AbortError') {
            setVideoNotice('');
            return;
          }
          // Fall through to instant download if native share fails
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
          ? 'Sign Language video saved — attach it directly in WhatsApp!'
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

  const handleSelectSuggestedReply = (reply: string) => {
    setReplyDraft(reply);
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

  // Empty state: Ready to paste WhatsApp message or write a sentence to create AI Sign Video Action
  if (!translation) {
    return (
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/70 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
              <Film className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                AI Sign Language Video Action & WhatsApp Answer
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Write any sentence or paste a copied WhatsApp message in any language — SilentVoice animates a smooth ISL / ASL video action and lets you answer right back on WhatsApp.
              </p>
            </div>
          </div>

          <div
            className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-800 shrink-0"
            role="group"
            aria-label="Sign Language Standard"
          >
            {(['ISL', 'ASL'] as const).map((sys) => (
              <button
                key={sys}
                type="button"
                onClick={() => onChangeSignSystem(sys)}
                className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  signSystem === sys
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {sys === 'ISL' ? 'Indian Sign (ISL)' : 'American Sign (ASL)'}
              </button>
            ))}
          </div>
        </div>

        {(onTranslateSentence || onPasteWhatsAppText) && (
          <form onSubmit={handleQuickTranslateSubmit} className="flex flex-wrap items-center gap-2 pt-1">
            {onPasteWhatsAppText && (
              <button
                type="button"
                onClick={onPasteWhatsAppText}
                className="min-h-[44px] px-4 rounded-xl border border-emerald-600/50 bg-emerald-50/70 dark:bg-emerald-950/35 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
              >
                <ClipboardPaste className="w-4 h-4 shrink-0" />
                <span>Paste Copied WhatsApp Message</span>
              </button>
            )}

            {onTranslateSentence && (
              <>
                <input
                  type="text"
                  value={quickInput}
                  onChange={(e) => setQuickInput(e.target.value)}
                  placeholder="Write any sentence (e.g. Did you eat lunch? / क्या आपने खाना खाया?)"
                  aria-label="Write a sentence to generate an AI Sign Language video action"
                  className="flex-1 min-w-[210px] min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-teal-600"
                />
                <button
                  type="submit"
                  disabled={!quickInput.trim()}
                  className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-45 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Film className="w-4 h-4 shrink-0" />
                  <span>Make Sign Video Action</span>
                </button>
              </>
            )}
          </form>
        )}
      </section>
    );
  }

  const activeStep: SignStep = translation.steps[Math.min(stepIndex, Math.max(0, totalSteps - 1))] ?? {
    gloss: translation.originalSentence.toUpperCase(),
    spokenWord: translation.originalSentence,
    pose: 'open_explain',
    handMotion: 'Show clear facial expression and natural open hand gesture.',
    facialCue: 'Friendly attentive eye contact',
  };

  const suggestedReplies = translation.suggestedReplies ?? [];

  const cardBody = (
    <div className="space-y-5">
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/70 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
            <Film className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              AI Sign Language Video Action ({translation.signSystem})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-1.5">
              <span>
                {translation.fromCache
                  ? 'Instant Local Cache (Free)'
                  : translation.mode === 'online-ai'
                  ? 'AI Sign Action Choreography'
                  : 'Instant Offline Sign Action'}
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
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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
        </div>
      </div>

      {/* Main Animated Video Stage + Live Sign Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-3 border-t border-slate-100 dark:border-slate-800 items-start">
        {/* Left: 60 FPS Live Animated AI Sign Video Stage */}
        <div className="lg:col-span-6 flex flex-col gap-3">
          <div className="relative overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-950 shadow-xs">
            <canvas
              ref={canvasRef}
              className="w-full aspect-[4/3] block"
              role="img"
              aria-label={`Animated ${translation.signSystem} sign language video action for: ${translation.originalSentence}`}
            />
          </div>

          {/* Clickable Timeline Progress Bar */}
          <div
            className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden cursor-pointer"
            role="progressbar"
            aria-label="Sign action video progress"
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

          {/* Transport + Export Sign Video Controls */}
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
                    <span>Play Video</span>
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
                title="Replay video from start"
                aria-label="Replay sign video"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() =>
                  setSpeedMs((prev) => (prev === 1650 ? 2350 : prev === 2350 ? 1150 : 1650))
                }
                className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-mono font-semibold text-slate-700 dark:text-slate-200 hover:border-teal-600 tabular-nums whitespace-nowrap shrink-0"
                title="Change sign video playback speed"
              >
                {speedMs === 2350 ? '0.7x' : speedMs === 1150 ? '1.4x' : '1.0x'}
              </button>
            </div>

            {/* Export / Share Real Sign Video File */}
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
                <span>{isExportingVideo ? 'Rendering...' : 'Share Sign Video'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleExportOrShareVideo('download')}
                disabled={isExportingVideo}
                className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-200 dark:border-slate-700 hover:border-teal-600 text-slate-700 dark:text-slate-200 inline-flex items-center justify-center disabled:opacity-50"
                title="Download Sign Language Video Clip"
                aria-label="Download Sign Language Video Clip"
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
        </div>

        {/* Right: Active Sign Gloss + Hand Motion + Full Sequence Selector */}
        <div className="lg:col-span-6 space-y-4">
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
            <div>
              <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Action Breakdown ({translation.signSystem})
              </h3>
              <p className="mt-0.5 text-sm sm:text-base text-slate-900 dark:text-slate-100 leading-relaxed">
                {activeStep.handMotion}
              </p>
            </div>

            <div>
              <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Facial Expression Cue
              </h3>
              <p className="mt-0.5 text-sm text-slate-700 dark:text-slate-300">
                {activeStep.facialCue}
              </p>
            </div>
          </div>

          {/* Complete Sentence & Clickable Sign Sequence Steps */}
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Message:{' '}
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {translation.originalSentence}
              </span>
              {translation.englishMeaning &&
                translation.englishMeaning.toLowerCase() !==
                  translation.originalSentence.toLowerCase() && (
                  <span> ({translation.englishMeaning})</span>
                )}
            </p>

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
        </div>
      </div>

      {/* Direct User Answer Loop: Answer This Message on WhatsApp or in Sign Video */}
      <div className="pt-4 border-t border-slate-200/80 dark:border-slate-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Your Answer to This Message ({myLanguageName})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Tap a smart answer or write your own reply to send straight back on WhatsApp, speak aloud, or show as Sign Video.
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
            placeholder="Write your answer here to reply on WhatsApp or convert to Sign Video..."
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
            disabled={!replyDraft.trim()}
            className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-teal-600 text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <Volume2 className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
            <span>Speak</span>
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
      </div>
    </div>
  );

  if (isFullscreenCard) {
    return (
      <div
        className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-xs p-4 sm:p-8 flex items-center justify-center overflow-y-auto"
        role="dialog"
        aria-modal="true"
        aria-label="Full screen AI Sign Language Video Action"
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
      className="rounded-2xl bg-white dark:bg-slate-900 border border-teal-200 dark:border-teal-900/70 p-5 sm:p-6"
    >
      {cardBody}
    </section>
  );
};
