import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Eye, MoveHorizontal, Rotate3d, User } from 'lucide-react';
import type { Avatar3DProfile, SignStep, SignTranslationResult } from '../types';
import { CameraPreset3D, Sign3DManController } from '../lib/sign3DManEngine';

export interface Exported3DSignVideo {
  blob: Blob;
  mimeType: string;
  extension: string;
  filename: string;
}

export interface Sign3DManStageHandle {
  exportVideo: (
    translation: SignTranslationResult,
    stepDurationMs?: number
  ) => Promise<Exported3DSignVideo>;
  jumpToStep: (stepIdx: number) => void;
  setCameraPreset: (preset: CameraPreset3D) => void;
}

interface Sign3DManStageProps {
  translation: SignTranslationResult | null;
  isPlaying: boolean;
  speedMs: number;
  activeStepIndex: number;
  isListening?: boolean;
  avatarProfile?: Avatar3DProfile;
  progressBarRef?: React.RefObject<HTMLDivElement | null>;
  onStepChange?: (stepIndex: number) => void;
  onWebGLError?: () => void;
  className?: string;
}

export const Sign3DManStage = forwardRef<Sign3DManStageHandle, Sign3DManStageProps>(
  (
    {
      translation,
      isPlaying,
      speedMs,
      activeStepIndex,
      isListening = false,
      avatarProfile,
      progressBarRef,
      onStepChange,
      onWebGLError,
      className = '',
    },
    ref
  ) => {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const controllerRef = useRef<Sign3DManController | null>(null);

    const [cameraPreset, setCameraPresetState] = useState<CameraPreset3D>('front');
    const [isDragging, setIsDragging] = useState(false);

    // Keep latest props in refs so React updates never tear down the WebGL context
    const propsRef = useRef({
      translation,
      isPlaying,
      speedMs,
      onStepChange,
      progressBarRef,
    });
    propsRef.current = {
      translation,
      isPlaying,
      speedMs,
      onStepChange,
      progressBarRef,
    };

    const clockRef = useRef({
      elapsedMs: 0,
      idleTimeSec: 0,
      lastTs: null as number | null,
      lastReportedStep: -1,
      exportLock: false,
      translationKey: '',
    });

    const dragRef = useRef<{ active: boolean; pointerId: number | null; lastX: number }>({
      active: false,
      pointerId: null,
      lastX: 0,
    });

    // Reset timeline when a new translated sentence arrives
    useEffect(() => {
      const nextKey = translation
        ? `${translation.originalSentence}::${translation.signSystem}::${translation.steps.length}`
        : '__idle__';
      if (clockRef.current.translationKey !== nextKey) {
        clockRef.current.translationKey = nextKey;
        clockRef.current.elapsedMs = 0;
        clockRef.current.lastReportedStep = 0;
      }
    }, [translation?.originalSentence, translation?.signSystem, translation?.steps.length]);

    // Imperative handle for parent controls & 3D video export
    useImperativeHandle(ref, () => ({
      async exportVideo(targetTranslation, stepDurationMs = 1550) {
        const ctrl = controllerRef.current;
        if (!ctrl) {
          throw new Error('3D AI Sign Man renderer is not ready yet.');
        }
        clockRef.current.exportLock = true;
        try {
          return await ctrl.export3DSignVideo(targetTranslation, stepDurationMs);
        } finally {
          clockRef.current.exportLock = false;
          clockRef.current.lastTs = null;
        }
      },
      jumpToStep(stepIdx: number) {
        const t = propsRef.current.translation;
        if (!t || t.steps.length === 0) return;
        const safeTotal = t.steps.length;
        const normalized = ((stepIdx % safeTotal) + safeTotal) % safeTotal;
        const currentSpeed = Math.max(400, propsRef.current.speedMs);
        clockRef.current.elapsedMs = normalized * currentSpeed + currentSpeed * 0.25;
        clockRef.current.lastReportedStep = normalized;
        propsRef.current.onStepChange?.(normalized);
      },
      setCameraPreset(preset: CameraPreset3D) {
        setCameraPresetState(preset);
        controllerRef.current?.setCameraPreset(preset);
      },
    }));

    // Mount WebGL 3D Man Controller once and run adaptive animation loop
    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      let ctrl: Sign3DManController;
      try {
        ctrl = new Sign3DManController(container);
      } catch {
        onWebGLError?.();
        return;
      }
      controllerRef.current = ctrl;
      if (avatarProfile) {
        ctrl.setAvatarProfile(avatarProfile);
      }

      let disposed = false;
      let rafId: number | null = null;
      let timerId: number | null = null;

      const prefersReduced =
        typeof window !== 'undefined' &&
        Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

      const scheduleNext = () => {
        if (disposed) return;
        if (ctrl.isSoftwareGl) {
          ctrl.afterDraw(tick, (id) => {
            timerId = id;
          });
        } else {
          rafId = window.requestAnimationFrame(tick);
        }
      };

      const tick = () => {
        if (disposed) return;

        // While exporting a 3D video clip, let export3DSignVideo drive the renderer exclusively
        if (clockRef.current.exportLock) {
          timerId = window.setTimeout(tick, 60);
          return;
        }

        const now = performance.now();
        if (clockRef.current.lastTs === null) {
          clockRef.current.lastTs = now;
        }
        const deltaMs = Math.min(100, Math.max(1, now - clockRef.current.lastTs));
        clockRef.current.lastTs = now;
        const deltaSec = deltaMs / 1000;
        clockRef.current.idleTimeSec += deltaSec;

        const {
          translation: activeTranslation,
          isPlaying: playing,
          speedMs: stepDur,
          onStepChange: notifyStep,
          progressBarRef: barRef,
        } = propsRef.current;

        let stepIdx = 0;
        let stepPhase = 0.5;
        let prevStep: SignStep | undefined;

        if (activeTranslation && activeTranslation.steps.length > 0) {
          const steps = activeTranslation.steps;
          const safeTotal = steps.length;
          const safeStepMs = Math.max(500, stepDur);
          const totalCycleMs = safeTotal * safeStepMs;

          if (playing) {
            clockRef.current.elapsedMs = (clockRef.current.elapsedMs + deltaMs) % totalCycleMs;
          }

          const wrapped = ((clockRef.current.elapsedMs % totalCycleMs) + totalCycleMs) % totalCycleMs;
          stepIdx = Math.min(safeTotal - 1, Math.floor(wrapped / safeStepMs));
          stepPhase = (wrapped - stepIdx * safeStepMs) / safeStepMs;
          prevStep = stepIdx > 0 ? steps[stepIdx - 1] : safeTotal > 1 ? steps[safeTotal - 1] : undefined;

          if (barRef?.current) {
            barRef.current.style.width = `${Math.min(100, (wrapped / totalCycleMs) * 100)}%`;
          }

          if (clockRef.current.lastReportedStep !== stepIdx) {
            clockRef.current.lastReportedStep = stepIdx;
            notifyStep?.(stepIdx);
          }
        }

        ctrl.renderStep({
          translation: activeTranslation,
          stepIndex: stepIdx,
          stepPhase,
          previousStep: prevStep,
          deltaSec,
          idleTimeSec: clockRef.current.idleTimeSec,
          reducedMotion: prefersReduced,
        });

        scheduleNext();
      };

      // Kick off first frame cleanly
      tick();

      return () => {
        disposed = true;
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        if (timerId !== null) window.clearTimeout(timerId);
        controllerRef.current = null;
        ctrl.dispose();
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Live-apply 3D Avatar customizations without recreating WebGL context
    useEffect(() => {
      controllerRef.current?.setAvatarProfile(avatarProfile);
    }, [avatarProfile]);

    const handleSelectPreset = (preset: CameraPreset3D) => {
      setCameraPresetState(preset);
      controllerRef.current?.setCameraPreset(preset);
    };

    const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if ((e.target as HTMLElement).closest('button')) return;
      dragRef.current = { active: true, pointerId: e.pointerId, lastX: e.clientX };
      setIsDragging(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Pointer capture may fail on synthetic events
      }
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragRef.current.active) return;
      const dx = e.clientX - dragRef.current.lastX;
      dragRef.current.lastX = e.clientX;
      controllerRef.current?.nudgeOrbitYaw(dx * 0.0085);
    };

    const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragRef.current.active) return;
      dragRef.current.active = false;
      setIsDragging(false);
      if (dragRef.current.pointerId !== null) {
        try {
          e.currentTarget.releasePointerCapture(dragRef.current.pointerId);
        } catch {
          // Ignore release errors
        }
      }
      dragRef.current.pointerId = null;
    };

    const totalSteps = translation?.steps.length ?? 0;
    const currentStep =
      translation && totalSteps > 0
        ? translation.steps[Math.min(activeStepIndex, totalSteps - 1)]
        : null;

    return (
      <div
        className={`relative overflow-hidden rounded-2xl border border-slate-700/70 bg-[#0B1525] select-none touch-none ${
          isDragging ? 'cursor-grabbing' : 'cursor-grab'
        } ${className}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        role="region"
        aria-label={
          translation
            ? `3D AI Sign Language Man signing ${translation.signSystem} for: ${translation.originalSentence}`
            : '3D AI Sign Language Man ready to translate voice or written language into sign video'
        }
      >
        {/* Isolated WebGL canvas container (always kept empty of React children) */}
        <div ref={mountRef} className="w-full aspect-[4/3]" />

        {/* Top-left clean studio tag (solid/rgba surface — no backdrop-blur over WebGL) */}
        <div className="pointer-events-none absolute top-3 left-3 flex items-center gap-2">
          <div className="px-2.5 py-1 rounded-lg bg-slate-950/85 border border-teal-500/40 text-[11px] font-semibold text-teal-200 inline-flex items-center gap-1.5">
            {avatarProfile?.customPhotoDataUrl ? (
              <img
                src={avatarProfile.customPhotoDataUrl}
                alt={avatarProfile.label}
                className="w-4 h-4 rounded-full object-cover border border-teal-400/70 shrink-0"
              />
            ) : (
              <User className="w-3.5 h-3.5 text-teal-400 shrink-0" aria-hidden="true" />
            )}
            <span>
              {translation
                ? `${avatarProfile?.label || '3D AI Sign Man'} · ${translation.signSystem}`
                : avatarProfile?.label || '3D AI Sign Man'}
            </span>
          </div>
          {isListening && (
            <div className="px-2.5 py-1 rounded-lg bg-emerald-950/90 border border-emerald-500/50 text-[11px] font-semibold text-emerald-200">
              Listening to Voice
            </div>
          )}
        </div>

        {/* Top-right 3D camera angle presets */}
        <div
          className="absolute top-3 right-3 inline-flex items-center gap-1 p-1 rounded-xl bg-slate-950/85 border border-slate-700/80"
          role="group"
          aria-label="3D camera angle"
        >
          {(
            [
              { id: 'front', label: 'Front', icon: Eye },
              { id: 'closeup', label: 'Close', icon: User },
              { id: 'angle', label: '3/4', icon: Rotate3d },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => handleSelectPreset(id)}
              className={`min-h-[30px] px-2 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                cameraPreset === id
                  ? 'bg-teal-600 text-white'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800/80'
              }`}
            >
              <Icon className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {/* Subtle drag hint */}
        <div className="pointer-events-none absolute right-3 bottom-[68px] hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-950/75 text-[10px] font-medium text-slate-300">
          <MoveHorizontal className="w-3 h-3 text-teal-400" aria-hidden="true" />
          <span>Drag to rotate 3D</span>
        </div>

        {/* Bottom non-blurred caption band for instant visual understanding by the user */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-[#0B1525]/92 border-t border-slate-800/90 px-3.5 py-2.5">
          {currentStep && translation ? (
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm sm:text-base font-bold tracking-tight text-teal-300 truncate">
                  {currentStep.gloss}
                </p>
                <p className="text-xs text-slate-200 truncate">
                  “{currentStep.spokenWord}” · {translation.originalSentence}
                </p>
              </div>
              <span className="text-xs font-mono font-semibold text-slate-300 tabular-nums shrink-0">
                {Math.min(activeStepIndex + 1, totalSteps)} / {totalSteps}
              </span>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-semibold text-teal-300 truncate">
                  Ready for Another Person’s Voice or Written Message
                </p>
                <p className="text-[11px] text-slate-300 truncate">
                  Speak, paste WhatsApp text, or type in any language — 3D Man signs it immediately for you.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }
);

Sign3DManStage.displayName = 'Sign3DManStage';
