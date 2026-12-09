import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  FlipHorizontal2,
  Hand,
  Loader2,
  Play,
  Radio,
  RefreshCw,
  Square,
} from 'lucide-react';
import {
  OfflineLipVisionEngine,
  featureToVector,
  normalizeSequence,
  summarizeKinematics,
} from '../lib/lipVisionEngine';
import type { KinematicsSummary, LipFrameFeatures } from '../types';

export interface CapturePayload {
  sequence: number[][];
  summary: KinematicsSummary;
  frames: string[]; // JPEG data URLs captured in volatile memory only when requested
}

interface CameraLipStageProps {
  mode: 'recognize' | 'train';
  mirrorFrontCamera: boolean;
  onToggleMirror: () => void;
  captureFramesForOnline?: boolean;
  isProcessing?: boolean;
  onCaptureComplete: (payload: CapturePayload) => void;
  onQuickGestureTrigger?: (gestureKey: 'hello' | 'yes' | 'no' | 'water' | 'help' | 'wait') => void;
  captureDurationMs?: number;
  actionLabel?: string;
}

export const CameraLipStage: React.FC<CameraLipStageProps> = ({
  mode,
  mirrorFrontCamera,
  onToggleMirror,
  captureFramesForOnline = false,
  isProcessing = false,
  onCaptureComplete,
  onQuickGestureTrigger,
  captureDurationMs = 2400,
  actionLabel,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const workCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const snapshotCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const engineRef = useRef<OfflineLipVisionEngine>(new OfflineLipVisionEngine());
  const rafRef = useRef<number | null>(null);

  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [cameraState, setCameraState] = useState<'idle' | 'starting' | 'active' | 'error'>('idle');
  const [cameraError, setCameraError] = useState<string>('');
  const [isCapturing, setIsCapturing] = useState(false);
  const [captureProgress, setCaptureProgress] = useState(0);
  const [autoReadEnabled, setAutoReadEnabled] = useState(false);

  const [liveFeatures, setLiveFeatures] = useState<LipFrameFeatures | null>(null);
  const apertureHistoryRef = useRef<number[]>(Array(32).fill(0.15));

  // Mutable capture buffers (RAM only, zero disk persistence)
  const capturingRef = useRef(false);
  const captureStartRef = useRef(0);
  const seqBufferRef = useRef<number[][]>([]);
  const frameBufferRef = useRef<string[]>([]);
  const lastFrameSnapRef = useRef(0);

  // Hands-free Auto-Read motion tracker
  const autoActiveRef = useRef(false);
  const autoSpeakingStartRef = useRef(0);
  const autoLastEnergyTimeRef = useRef(0);
  const autoCooldownUntilRef = useRef(0);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraState('idle');
    setAutoReadEnabled(false);
  }, []);

  const finishCapture = useCallback(() => {
    capturingRef.current = false;
    setIsCapturing(false);
    setCaptureProgress(0);

    const rawSeq = seqBufferRef.current.slice();
    const snappedFrames = frameBufferRef.current.slice();
    // Immediately clear volatile RAM buffers
    seqBufferRef.current = [];
    frameBufferRef.current = [];

    if (rawSeq.length < 4) return;

    const normalized = normalizeSequence(rawSeq, 24);
    const summary = summarizeKinematics(normalized);
    onCaptureComplete({
      sequence: normalized,
      summary,
      frames: snappedFrames,
    });
  }, [onCaptureComplete]);

  const startCapture = useCallback(() => {
    if (capturingRef.current || isProcessing) return;
    seqBufferRef.current = [];
    frameBufferRef.current = [];
    captureStartRef.current = performance.now();
    lastFrameSnapRef.current = 0;
    capturingRef.current = true;
    setIsCapturing(true);
    setCaptureProgress(0);
  }, [isProcessing]);

  const startCamera = useCallback(
    async (targetFacing: 'user' | 'environment') => {
      stopCamera();
      setCameraState('starting');
      setCameraError('');
      engineRef.current.reset();

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraState('error');
        setCameraError('Camera access is unavailable in this browser. Use the Gesture & Viseme Pad below.');
        return;
      }

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: targetFacing },
              width: { ideal: 640 },
              height: { ideal: 480 },
            },
            audio: false,
          });
        } catch {
          // Fallback to any available camera if requested facingMode isn't present
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play();
        }
        setCameraState('active');
      } catch (err) {
        setCameraState('error');
        const msg =
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Camera permission was denied. Allow camera access or use the Gesture & Viseme Pad below.'
            : 'No physical camera detected on this device. You can still communicate using the Gesture & Viseme Pad below.';
        setCameraError(msg);
      }
    },
    [stopCamera]
  );

  // Stop camera on unmount
  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  // Real-time local on-device frame processing loop
  useEffect(() => {
    if (cameraState !== 'active') return;

    if (!workCanvasRef.current) {
      const c = document.createElement('canvas');
      c.width = 120;
      c.height = 90;
      workCanvasRef.current = c;
    }
    if (!snapshotCanvasRef.current) {
      const s = document.createElement('canvas');
      s.width = 320;
      s.height = 240;
      snapshotCanvasRef.current = s;
    }

    let lastAnalysisTs = 0;

    const tick = (now: number) => {
      const video = videoRef.current;
      const overlay = overlayCanvasRef.current;
      const work = workCanvasRef.current;

      if (video && video.readyState >= 2 && work && overlay) {
        if (now - lastAnalysisTs >= 66) {
          // ~15 FPS on-device vision saves mobile battery while capturing every syllable
          lastAnalysisTs = now;
          const wCtx = work.getContext('2d', { willReadFrequently: true });
          if (wCtx) {
            wCtx.save();
            if (facingMode === 'user' && mirrorFrontCamera) {
              wCtx.translate(work.width, 0);
              wCtx.scale(-1, 1);
            }
            wCtx.drawImage(video, 0, 0, work.width, work.height);
            wCtx.restore();

            const imgData = wCtx.getImageData(0, 0, work.width, work.height);
            const feat = engineRef.current.analyzeFrame(imgData);
            setLiveFeatures(feat);

            const hist = apertureHistoryRef.current;
            hist.push(feat.mouthAperture);
            if (hist.length > 32) hist.shift();

            // Draw subtle tracking guide overlay on canvas
            const oCtx = overlay.getContext('2d');
            if (oCtx) {
              const ow = overlay.width;
              const oh = overlay.height;
              oCtx.clearRect(0, 0, ow, oh);

              // Subtle mouth alignment zone
              const rx = ow * 0.25;
              const ry = oh * 0.36;
              const rw = ow * 0.5;
              const rh = oh * 0.44;

              oCtx.strokeStyle = capturingRef.current
                ? 'rgba(45, 212, 191, 0.95)'
                : 'rgba(255, 255, 255, 0.45)';
              oCtx.lineWidth = capturingRef.current ? 2.5 : 1.5;
              oCtx.setLineDash([8, 6]);
              oCtx.strokeRect(rx, ry, rw, rh);
              oCtx.setLineDash([]);

              // Detected lip bounding box
              const bx = feat.mouthBox.x * ow;
              const by = feat.mouthBox.y * oh;
              const bw = feat.mouthBox.w * ow;
              const bh = feat.mouthBox.h * oh;

              oCtx.strokeStyle = '#2DD4BF';
              oCtx.lineWidth = 2;
              oCtx.strokeRect(bx, by, bw, bh);

              // Corner anchor marks
              const corner = 10;
              oCtx.strokeStyle = '#FFFFFF';
              oCtx.lineWidth = 2.5;
              // Top-left
              oCtx.beginPath();
              oCtx.moveTo(rx, ry + corner);
              oCtx.lineTo(rx, ry);
              oCtx.lineTo(rx + corner, ry);
              // Top-right
              oCtx.moveTo(rx + rw - corner, ry);
              oCtx.lineTo(rx + rw, ry);
              oCtx.lineTo(rx + rw, ry + corner);
              // Bottom-left
              oCtx.moveTo(rx, ry + rh - corner);
              oCtx.lineTo(rx, ry + rh);
              oCtx.lineTo(rx + corner, ry + rh);
              // Bottom-right
              oCtx.moveTo(rx + rw - corner, ry + rh);
              oCtx.lineTo(rx + rw, ry + rh);
              oCtx.lineTo(rx + rw, ry + rh - corner);
              oCtx.stroke();
            }

            // Record sequence during active burst capture
            if (capturingRef.current) {
              seqBufferRef.current.push(featureToVector(feat));
              const elapsed = now - captureStartRef.current;
              setCaptureProgress(Math.min(100, Math.round((elapsed / captureDurationMs) * 100)));

              // Capture up to 4 lightweight keyframes in RAM only when Online AI Boost is requested
              if (
                captureFramesForOnline &&
                frameBufferRef.current.length < 4 &&
                now - lastFrameSnapRef.current >= captureDurationMs / 4.2
              ) {
                lastFrameSnapRef.current = now;
                const snap = snapshotCanvasRef.current;
                const sCtx = snap?.getContext('2d');
                if (snap && sCtx) {
                  sCtx.save();
                  if (facingMode === 'user' && mirrorFrontCamera) {
                    sCtx.translate(snap.width, 0);
                    sCtx.scale(-1, 1);
                  }
                  sCtx.drawImage(video, 0, 0, snap.width, snap.height);
                  sCtx.restore();
                  frameBufferRef.current.push(snap.toDataURL('image/jpeg', 0.68));
                }
              }

              if (elapsed >= captureDurationMs) {
                finishCapture();
              }
            } else if (
              autoReadEnabled &&
              mode === 'recognize' &&
              !isProcessing &&
              now > autoCooldownUntilRef.current
            ) {
              // Hands-free articulation trigger: starts when lips move, finishes on pause
              const activeMotion = feat.frameDiffEnergy > 0.14 || feat.peripheralMotion > 0.2;
              if (activeMotion) {
                if (!autoActiveRef.current) {
                  autoActiveRef.current = true;
                  autoSpeakingStartRef.current = now;
                  seqBufferRef.current = [];
                  frameBufferRef.current = [];
                  lastFrameSnapRef.current = 0;
                }
                autoLastEnergyTimeRef.current = now;
                seqBufferRef.current.push(featureToVector(feat));

                if (
                  captureFramesForOnline &&
                  frameBufferRef.current.length < 4 &&
                  now - lastFrameSnapRef.current >= 450
                ) {
                  lastFrameSnapRef.current = now;
                  const snap = snapshotCanvasRef.current;
                  const sCtx = snap?.getContext('2d');
                  if (snap && sCtx) {
                    sCtx.drawImage(video, 0, 0, snap.width, snap.height);
                    frameBufferRef.current.push(snap.toDataURL('image/jpeg', 0.65));
                  }
                }
              } else if (autoActiveRef.current) {
                const silenceDuration = now - autoLastEnergyTimeRef.current;
                const speechDuration = now - autoSpeakingStartRef.current;
                if (silenceDuration > 650 && speechDuration > 550) {
                  autoActiveRef.current = false;
                  autoCooldownUntilRef.current = now + 2000;
                  finishCapture();
                } else if (silenceDuration > 650) {
                  autoActiveRef.current = false;
                  seqBufferRef.current = [];
                  frameBufferRef.current = [];
                }
              }
            }
          }
        }
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [
    autoReadEnabled,
    cameraState,
    captureDurationMs,
    captureFramesForOnline,
    facingMode,
    finishCapture,
    isProcessing,
    mirrorFrontCamera,
    mode,
  ]);

  const handleFlipCamera = () => {
    const next = facingMode === 'user' ? 'environment' : 'user';
    setFacingMode(next);
    if (cameraState === 'active') {
      void startCamera(next);
    }
  };

  // Synthetic realistic kinematic waveform generator when user uses Practice/No-Camera Pad
  const handleSimulatedLipSample = (
    key: 'hello' | 'yes' | 'no' | 'water' | 'help' | 'wait'
  ) => {
    if (onQuickGestureTrigger && mode === 'recognize') {
      onQuickGestureTrigger(key);
      return;
    }
    const seq: number[][] = Array.from({ length: 24 }, (_, i) => {
      const t = i / 23;
      const wave = Math.sin(t * Math.PI * (key === 'water' ? 3 : key === 'help' ? 2 : 1.5));
      const ap = Math.max(0.08, Math.min(0.85, 0.22 + Math.abs(wave) * (key === 'help' ? 0.58 : 0.36)));
      const width = key === 'yes' ? 0.68 : key === 'no' ? 0.34 : 0.5;
      const vy = key === 'yes' ? Math.sin(t * Math.PI * 4) * 0.28 : 0.02;
      const vx = key === 'no' ? Math.sin(t * Math.PI * 4) * 0.28 : 0.02;
      const periph = key === 'hello' || key === 'wait' ? 0.32 : 0.04;
      const energy = Math.abs(Math.cos(t * Math.PI * 3)) * 0.28;
      return [ap, width, 0.44, vy, vx, energy, periph];
    });
    onCaptureComplete({
      sequence: seq,
      summary: summarizeKinematics(seq),
      frames: [],
    });
  };

  const sparkPath = apertureHistoryRef.current
    .map((val, i) => {
      const x = (i / 31) * 140;
      const y = 26 - Math.min(1, val) * 22;
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <div className="flex flex-col h-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 overflow-hidden">
      {/* Camera Viewport */}
      <div className="relative w-full aspect-[4/3] sm:aspect-[16/10] bg-slate-950 overflow-hidden">
        <video
          ref={videoRef}
          playsInline
          muted
          className={`w-full h-full object-cover transition-opacity duration-200 ${
            cameraState === 'active' ? 'opacity-100' : 'opacity-0'
          } ${facingMode === 'user' && mirrorFrontCamera ? '-scale-x-100' : ''}`}
        />
        <canvas
          ref={overlayCanvasRef}
          width={640}
          height={400}
          className="absolute inset-0 w-full h-full pointer-events-none"
        />

        {/* Top camera metadata scrim */}
        {cameraState === 'active' && (
          <div className="absolute inset-x-0 top-0 p-3 sm:p-4 bg-gradient-to-b from-black/75 via-black/35 to-transparent flex items-center justify-between gap-3">
            <div className="text-xs font-medium text-white/95 flex items-center gap-2">
              <span>{facingMode === 'user' ? 'Front Camera' : 'Back Camera'}</span>
              <span aria-hidden="true" className="text-white/50">·</span>
              <span>
                {isCapturing
                  ? `Reading lips ${captureProgress}%`
                  : autoReadEnabled
                  ? 'Hands-Free Auto-Read'
                  : 'Align lips inside frame'}
              </span>
            </div>

            {/* Live Lip Aperture Sparkline */}
            <div className="hidden sm:flex items-center gap-2 text-[11px] font-mono text-teal-200 tabular-nums">
              <svg width="84" height="24" viewBox="0 0 140 28" className="overflow-visible" aria-hidden="true">
                <path
                  d={sparkPath}
                  fill="none"
                  stroke="#5EEAD4"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span>
                {liveFeatures ? `${Math.round(liveFeatures.mouthAperture * 100)}%` : '0%'}
              </span>
            </div>
          </div>
        )}

        {/* Capture progress bar at bottom of video */}
        {isCapturing && (
          <div className="absolute inset-x-0 bottom-0 h-1.5 bg-white/20">
            <div
              className="h-full bg-teal-400 transition-transform duration-75 origin-left"
              style={{ transform: `scaleX(${captureProgress / 100})` }}
            />
          </div>
        )}

        {/* Idle / Starting / Error States */}
        {cameraState !== 'active' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-slate-900">
            <div className="w-14 h-14 rounded-2xl bg-teal-600/20 text-teal-300 flex items-center justify-center mb-4">
              {cameraState === 'starting' ? (
                <Loader2 className="w-7 h-7 animate-spin" />
              ) : cameraState === 'error' ? (
                <CameraOff className="w-7 h-7" />
              ) : (
                <Camera className="w-7 h-7" />
              )}
            </div>
            <h3 className="text-base sm:text-lg font-semibold text-white">
              {cameraState === 'starting'
                ? 'Starting Camera...'
                : cameraState === 'error'
                ? 'Camera Unavailable'
                : 'Ready to Read Lips & Gestures'}
            </h3>
            <p className="mt-1.5 text-sm text-slate-300 max-w-md leading-relaxed">
              {cameraState === 'error'
                ? cameraError
                : 'Use your front camera for self-communication or switch to the back camera to read someone else’s lips. Video is processed in memory and never saved.'}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => void startCamera(facingMode)}
                disabled={cameraState === 'starting'}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
              >
                <Camera className="w-4 h-4" />
                <span>Start {facingMode === 'user' ? 'Front' : 'Back'} Camera</span>
              </button>
              <button
                type="button"
                onClick={handleFlipCamera}
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Switch to {facingMode === 'user' ? 'Back' : 'Front'}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Camera Action Toolbar */}
      <div className="p-4 sm:p-5 flex flex-col gap-4 flex-1 justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          {cameraState === 'active' ? (
            <>
              <button
                type="button"
                onClick={isCapturing ? finishCapture : startCapture}
                disabled={isProcessing}
                className={`flex-1 min-w-[180px] min-h-[48px] px-5 py-2.5 rounded-xl font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
                  isCapturing
                    ? 'bg-amber-600 hover:bg-amber-700 text-white'
                    : 'bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white'
                } disabled:opacity-60`}
              >
                {isProcessing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Interpreting...</span>
                  </>
                ) : isCapturing ? (
                  <>
                    <Square className="w-4 h-4 fill-current" />
                    <span>Finish Now ({captureProgress}%)</span>
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4 fill-current" />
                    <span>{actionLabel ?? 'Read Lip Movement (2.4s)'}</span>
                  </>
                )}
              </button>

              {mode === 'recognize' && (
                <button
                  type="button"
                  onClick={() => setAutoReadEnabled((prev) => !prev)}
                  className={`min-h-[48px] px-4 rounded-xl text-sm font-medium inline-flex items-center gap-2 border transition-colors whitespace-nowrap shrink-0 ${
                    autoReadEnabled
                      ? 'bg-teal-50 dark:bg-teal-950/60 border-teal-600 text-teal-800 dark:text-teal-200'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <Radio className="w-4 h-4" />
                  <span>{autoReadEnabled ? 'Auto-Read On' : 'Auto-Read'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleFlipCamera}
                className="min-h-[48px] min-w-[48px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0"
                title="Switch between front and back camera"
                aria-label="Switch front and back camera"
              >
                <RefreshCw className="w-4 h-4" />
                <span className="hidden sm:inline">{facingMode === 'user' ? 'Back Cam' : 'Front Cam'}</span>
              </button>

              {facingMode === 'user' && (
                <button
                  type="button"
                  onClick={onToggleMirror}
                  className={`min-h-[48px] min-w-[48px] px-3 rounded-xl border inline-flex items-center justify-center transition-colors shrink-0 ${
                    mirrorFrontCamera
                      ? 'border-teal-600/50 bg-teal-50/70 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                  title="Mirror front camera"
                  aria-label="Toggle front camera mirror"
                >
                  <FlipHorizontal2 className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={stopCamera}
                className="min-h-[48px] min-w-[48px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center transition-colors shrink-0"
                title="Turn off camera"
                aria-label="Turn off camera"
              >
                <CameraOff className="w-4 h-4" />
              </button>
            </>
          ) : (
            <div className="w-full">
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
                  <Hand className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Quick Gesture & Viseme Pad (works with or without camera)</span>
                </span>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                {(
                  [
                    { key: 'hello', label: 'Wave · Hello' },
                    { key: 'yes', label: 'Nod · Yes' },
                    { key: 'no', label: 'Shake · No' },
                    { key: 'water', label: 'Lip · Water' },
                    { key: 'help', label: 'Palm · Help' },
                    { key: 'wait', label: 'Hold · Wait' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => handleSimulatedLipSample(item.key)}
                    className="min-h-[44px] px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:border-teal-600 hover:bg-teal-50/70 dark:hover:bg-teal-950/40 text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors text-center truncate"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Clean unboxed live kinematic telemetry */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
            <span>
              Mouth aperture {liveFeatures ? `${Math.round(liveFeatures.mouthAperture * 100)}%` : '—'}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Motion {liveFeatures ? `${Math.round(liveFeatures.frameDiffEnergy * 100)}%` : '—'}
            </span>
            <span aria-hidden="true">·</span>
            <span>Zero-retention RAM processing</span>
          </div>
        </div>
      </div>
    </div>
  );
};
