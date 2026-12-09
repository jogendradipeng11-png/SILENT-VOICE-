import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  Check,
  Download,
  FileVideo,
  Loader2,
  MessageCircle,
  RefreshCw,
  Share2,
  Sparkles,
  Square,
  Upload,
  Video,
  Volume2,
} from 'lucide-react';
import { classifyOfflineSequence } from '../lib/lipVisionEngine';
import { buildWhatsAppUrl, speakText } from '../lib/speechEngine';
import { extractSignVideoFrames } from '../lib/videoFrameExtractor';
import type {
  AppSettings,
  LanguageOption,
  LearnedProfile,
  SignVideoAnalysisResult,
  WhatsAppContact,
} from '../types';

interface SignVideoWhatsAppStudioProps {
  isOnline: boolean;
  onlineAiAvailable: boolean;
  settings: AppSettings;
  currentLang: LanguageOption;
  learnedProfiles: LearnedProfile[];
  contacts: WhatsAppContact[];
  onApplyToMainOutput: (text: string, englishMeaning?: string) => void;
}

function pickSupportedVideoMime(): string {
  const candidates = [
    'video/mp4;codecs=avc1',
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  for (const mime of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}

export const SignVideoWhatsAppStudio: React.FC<SignVideoWhatsAppStudioProps> = ({
  isOnline,
  onlineAiAvailable,
  settings,
  currentLang,
  learnedProfiles,
  contacts,
  onApplyToMainOutput,
}) => {
  const [studioTab, setStudioTab] = useState<'record' | 'decode'>('record');

  // Camera video recorder state
  const liveVideoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);

  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [camActive, setCamActive] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedUrl, setRecordedUrl] = useState<string>('');

  // Uploaded incoming WhatsApp sign video state
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [uploadedUrl, setUploadedUrl] = useState<string>('');

  // Shared high-precision analysis & WhatsApp reply state
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState<SignVideoAnalysisResult | null>(null);
  const [selectedContactId, setSelectedContactId] = useState('');
  const [replyText, setReplyText] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  const canUseOnlineAi =
    isOnline &&
    !settings.strictOfflineMode &&
    settings.preferredProvider !== 'offline-cache' &&
    onlineAiAvailable;

  const stopRecorderStream = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // Ignore stop race
      }
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (liveVideoRef.current) {
      liveVideoRef.current.srcObject = null;
    }
    setIsRecording(false);
    setCamActive(false);
  }, []);

  // Stop camera ONLY on unmount (never when recordedUrl/uploadedUrl updates!)
  useEffect(() => {
    return () => {
      stopRecorderStream();
    };
  }, [stopRecorderStream]);

  // Revoke previous object URLs independently without touching the camera stream
  useEffect(() => {
    return () => {
      if (recordedUrl) URL.revokeObjectURL(recordedUrl);
    };
  }, [recordedUrl]);

  useEffect(() => {
    return () => {
      if (uploadedUrl) URL.revokeObjectURL(uploadedUrl);
    };
  }, [uploadedUrl]);

  // Release camera cleanly if another camera panel (e.g., CameraLipStage) becomes active
  useEffect(() => {
    const onReleaseCamera = (ev: Event) => {
      const detail = (ev as CustomEvent<{ owner?: string }>).detail;
      if (detail?.owner !== 'sign-video-studio') {
        stopRecorderStream();
      }
    };
    window.addEventListener('silentvoice-release-camera', onReleaseCamera);
    return () => window.removeEventListener('silentvoice-release-camera', onReleaseCamera);
  }, [stopRecorderStream]);

  const startRecorderCamera = async (targetFacing: 'user' | 'environment') => {
    window.dispatchEvent(
      new CustomEvent('silentvoice-release-camera', { detail: { owner: 'sign-video-studio' } })
    );
    stopRecorderStream();
    setErrorMessage('');
    setStatusMessage('');

    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMessage('Camera video recording is unavailable in this browser.');
      return;
    }

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: targetFacing }, width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      streamRef.current = stream;
      if (liveVideoRef.current) {
        liveVideoRef.current.srcObject = stream;
        await liveVideoRef.current.play();
      }
      setCamActive(true);
    } catch {
      setErrorMessage('Camera permission denied or camera unavailable. Allow access to record sign videos.');
    }
  };

  const handleStopRecording = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    setIsRecording(false);
  }, []);

  const handleStartRecording = () => {
    if (!streamRef.current) return;
    setErrorMessage('');
    setStatusMessage('');
    setRecordedBlob(null);
    setRecordedUrl('');
    setAnalysis(null);
    chunksRef.current = [];

    try {
      const mimeType = pickSupportedVideoMime();
      const rec = mimeType
        ? new MediaRecorder(streamRef.current, { mimeType })
        : new MediaRecorder(streamRef.current);

      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      rec.onstop = () => {
        const finalMime = rec.mimeType || 'video/webm';
        const blob = new Blob(chunksRef.current, { type: finalMime });
        chunksRef.current = [];
        if (blob.size > 0) {
          const url = URL.createObjectURL(blob);
          setRecordedBlob(blob);
          setRecordedUrl(url);
          setStatusMessage('Sign video recorded cleanly! Share to WhatsApp or tap AI Read to attach translated words.');
        }
      };

      recorderRef.current = rec;
      rec.start(250);
      setIsRecording(true);
      setRecordSeconds(0);

      timerRef.current = window.setInterval(() => {
        setRecordSeconds((prev) => {
          if (prev >= 59) {
            handleStopRecording();
            return 60;
          }
          return prev + 1;
        });
      }, 1000);
    } catch {
      setErrorMessage('Video recording is not supported on this browser. Try Chrome, Safari, or Edge.');
    }
  };

  const runVideoAnalysis = async (videoBlob: Blob) => {
    setErrorMessage('');
    setStatusMessage('');
    setIsAnalyzing(true);
    setAnalysis(null);

    let extracted: Awaited<ReturnType<typeof extractSignVideoFrames>> | null = null;
    try {
      extracted = await extractSignVideoFrames(videoBlob, 10);

      if (canUseOnlineAi && extracted.frames.length > 0) {
        const res = await fetch('/api/analyze-sign-video', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            frames: extracted.frames,
            targetLanguage: currentLang.code,
            languageName: currentLang.stateOrArea
              ? `${currentLang.name} (${currentLang.stateOrArea})`
              : currentLang.name,
            durationSec: extracted.durationSec,
            provider: settings.preferredProvider === 'offline-cache' ? 'auto' : settings.preferredProvider,
          }),
        });

        if (!res.ok) {
          const errData = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errData.error || `Sign video analysis returned ${res.status}`);
        }

        const data = (await res.json()) as SignVideoAnalysisResult;
        setAnalysis(data);
        setReplyText(data.suggestedReplies?.[0] ?? '');
        onApplyToMainOutput(data.transcript, data.englishMeaning);

        if (settings.autoSpeak && data.transcript) {
          speakText({
            text: data.transcript,
            languageCode: currentLang.code,
            rate: settings.speechRate,
            pitch: settings.speechPitch,
          });
        }
      } else {
        // 100% Offline Local Video Kinematics Fallback
        const offline = classifyOfflineSequence(
          extracted.sequence,
          learnedProfiles,
          currentLang.code
        );
        const offlineResult: SignVideoAnalysisResult = {
          transcript: offline.transcript,
          englishMeaning: offline.englishMeaning || offline.transcript,
          completeExplanation:
            offline.fastExplanation ||
            `Offline video analysis detected "${offline.transcript}" from lip, face, and hand motion cues. Connect online for full multi-sentence ISL/ASL video decoding.`,
          faceExpression: offline.faceExpression || extracted.summary.faceExpression,
          lipMovements: offline.visemeSequence,
          signBreakdown: [
            {
              sign: offline.signLanguage && offline.signLanguage !== 'None' ? offline.signLanguage : offline.gesture,
              meaning: offline.englishMeaning || offline.transcript,
            },
          ],
          confidence: offline.confidence,
          suggestedReplies: offline.alternatives.slice(0, 3),
          languageCode: currentLang.code,
          languageName: currentLang.name,
          mode: 'offline-instant',
          providerUsed: 'on-device-local',
        };
        setAnalysis(offlineResult);
        onApplyToMainOutput(offlineResult.transcript, offlineResult.englishMeaning);
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to reach online AI for this sign video.';
      if (extracted) {
        const offline = classifyOfflineSequence(
          extracted.sequence,
          learnedProfiles,
          currentLang.code
        );
        const offlineFallback: SignVideoAnalysisResult = {
          transcript: offline.transcript,
          englishMeaning: offline.englishMeaning || offline.transcript,
          completeExplanation:
            offline.fastExplanation ||
            `Offline fallback detected "${offline.transcript}" from lip, face, and sign motion cues.`,
          faceExpression: offline.faceExpression || extracted.summary.faceExpression,
          lipMovements: offline.visemeSequence,
          signBreakdown: [
            {
              sign: offline.signLanguage && offline.signLanguage !== 'None' ? offline.signLanguage : offline.gesture,
              meaning: offline.englishMeaning || offline.transcript,
            },
          ],
          confidence: offline.confidence,
          suggestedReplies: offline.alternatives.slice(0, 3),
          languageCode: currentLang.code,
          languageName: currentLang.name,
          mode: 'offline-instant',
          providerUsed: 'on-device-local',
        };
        setAnalysis(offlineFallback);
        onApplyToMainOutput(offlineFallback.transcript, offlineFallback.englishMeaning);
        setErrorMessage(`${msg} Showing instant Offline Video Read instead.`);
      } else {
        setErrorMessage(msg);
      }
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleUploadVideoFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    stopRecorderStream();
    const url = URL.createObjectURL(file);
    setUploadedFile(file);
    setUploadedUrl(url);
    setStudioTab('decode');
    void runVideoAnalysis(file);
    if (uploadInputRef.current) uploadInputRef.current.value = '';
  };

  const handleShareRecordedVideo = async () => {
    if (!recordedBlob) return;
    const ext = recordedBlob.type.includes('mp4') ? 'mp4' : 'webm';
    const fileName = `silentvoice-sign-${Date.now()}.${ext}`;
    const file = new File([recordedBlob], fileName, { type: recordedBlob.type || 'video/webm' });
    const shareText = analysis?.transcript
      ? `${analysis.transcript}${analysis.englishMeaning && analysis.englishMeaning !== analysis.transcript ? ` (${analysis.englishMeaning})` : ''}`
      : 'Sign language video recorded with SilentVoice';

    // Native mobile Web Share API sends video file directly into WhatsApp!
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({
          title: 'SilentVoice Sign Video',
          text: shareText,
          files: [file],
        });
        setStatusMessage('Opened system share sheet — select WhatsApp to send your sign video directly.');
        return;
      } catch {
        // User canceled or browser blocked; fall through cleanly to download
      }
    }

    // Desktop fallback: download video file so user can drop it into WhatsApp Web/Desktop
    const dlUrl = URL.createObjectURL(recordedBlob);
    const a = document.createElement('a');
    a.href = dlUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(dlUrl), 1500);
    setStatusMessage('Sign video saved to your device! Attach it in WhatsApp or send the translated words directly below.');
  };

  const selectedContact = contacts.find((c) => c.id === selectedContactId);
  const activeWhatsAppText =
    studioTab === 'record'
      ? analysis?.transcript || 'I recorded a sign language video for you.'
      : replyText.trim() || analysis?.transcript || '';
  const whatsappHref = buildWhatsAppUrl(activeWhatsAppText || 'Hello', selectedContact?.phone);

  const formatTimer = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

  return (
    <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-5 sm:p-6 space-y-5">
      {/* Header + Studio Mode Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/70 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
            <Video className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Sign Video Studio & WhatsApp Bridge
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Record a sign video to send on WhatsApp, or open any incoming WhatsApp sign video for high-precision AI reading and explanation.
            </p>
          </div>
        </div>

        <div
          className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-800 shrink-0"
          role="tablist"
          aria-label="Sign Video Studio Mode"
        >
          <button
            type="button"
            role="tab"
            aria-selected={studioTab === 'record'}
            onClick={() => setStudioTab('record')}
            className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              studioTab === 'record'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <Video className="w-3.5 h-3.5" />
            <span>Record & Send</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={studioTab === 'decode'}
            onClick={() => {
              stopRecorderStream();
              setStudioTab('decode');
            }}
            className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              studioTab === 'decode'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <FileVideo className="w-3.5 h-3.5" />
            <span>Open & Explain Video</span>
          </button>
        </div>
      </div>

      {/* Hidden video file input */}
      <input
        ref={uploadInputRef}
        type="file"
        accept="video/*,.mp4,.webm,.mov,.3gp"
        onChange={handleUploadVideoFile}
        className="hidden"
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 6 cols: Video Recorder OR Incoming Video Player */}
        <div className="lg:col-span-6 space-y-3">
          {studioTab === 'record' ? (
            <>
              <div className="relative aspect-[16/10] w-full rounded-xl bg-slate-950 overflow-hidden">
                {recordedUrl && !camActive ? (
                  <video
                    src={recordedUrl}
                    controls
                    playsInline
                    className="w-full h-full object-contain bg-black"
                  />
                ) : (
                  <video
                    ref={liveVideoRef}
                    playsInline
                    muted
                    className={`w-full h-full object-cover ${camActive ? 'opacity-100' : 'opacity-0'} ${
                      facingMode === 'user' && settings.mirrorFrontCamera ? '-scale-x-100' : ''
                    }`}
                  />
                )}

                {!camActive && !recordedUrl && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center p-5 text-center">
                    <p className="text-sm font-semibold text-white">
                      Record Sign Language Video for WhatsApp
                    </p>
                    <p className="text-xs text-slate-300 mt-1 max-w-sm">
                      Record with front or back camera, translate your signs into words automatically, and send the video or text straight to WhatsApp.
                    </p>
                    <div className="mt-4 flex flex-wrap justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => void startRecorderCamera(facingMode)}
                        className="min-h-[44px] px-4 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold inline-flex items-center gap-2"
                      >
                        <Camera className="w-4 h-4" />
                        <span>Open {facingMode === 'user' ? 'Front' : 'Back'} Camera</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const next = facingMode === 'user' ? 'environment' : 'user';
                          setFacingMode(next);
                        }}
                        className="min-h-[44px] px-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Switch Cam</span>
                      </button>
                    </div>
                  </div>
                )}

                {isRecording && (
                  <div className="absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-rose-700/90 text-white text-xs font-mono font-semibold tabular-nums">
                    REC {formatTimer(recordSeconds)}
                  </div>
                )}
              </div>

              {/* Recorder Controls */}
              <div className="flex flex-wrap items-center gap-2">
                {camActive ? (
                  <>
                    <button
                      type="button"
                      onClick={isRecording ? handleStopRecording : handleStartRecording}
                      className={`flex-1 min-w-[160px] min-h-[44px] px-4 rounded-xl text-xs font-semibold text-white inline-flex items-center justify-center gap-2 transition-colors ${
                        isRecording
                          ? 'bg-rose-700 hover:bg-rose-800'
                          : 'bg-teal-700 hover:bg-teal-800'
                      }`}
                    >
                      {isRecording ? (
                        <>
                          <Square className="w-3.5 h-3.5 fill-current" />
                          <span>Stop Recording ({formatTimer(recordSeconds)})</span>
                        </>
                      ) : (
                        <>
                          <Video className="w-4 h-4" />
                          <span>Start Recording Sign Video</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const next = facingMode === 'user' ? 'environment' : 'user';
                        setFacingMode(next);
                        void startRecorderCamera(next);
                      }}
                      disabled={isRecording}
                      className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 disabled:opacity-45"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Flip</span>
                    </button>

                    <button
                      type="button"
                      onClick={stopRecorderStream}
                      className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 inline-flex items-center justify-center"
                      aria-label="Close recorder camera"
                    >
                      <CameraOff className="w-4 h-4" />
                    </button>
                  </>
                ) : recordedBlob ? (
                  <>
                    <button
                      type="button"
                      onClick={() => void runVideoAnalysis(recordedBlob)}
                      disabled={isAnalyzing}
                      className="flex-1 min-w-[160px] min-h-[44px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                      {isAnalyzing ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Sparkles className="w-4 h-4" />
                      )}
                      <span>AI Read My Sign Video</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleShareRecordedVideo()}
                      className="min-h-[44px] px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Share2 className="w-4 h-4" />
                      <span>Share Video to WhatsApp</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void startRecorderCamera(facingMode)}
                      className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
                    >
                      Retake
                    </button>
                  </>
                ) : null}
              </div>
            </>
          ) : (
            <>
              <div className="relative aspect-[16/10] w-full rounded-xl bg-slate-950 overflow-hidden flex items-center justify-center">
                {uploadedUrl ? (
                  <video
                    src={uploadedUrl}
                    controls
                    playsInline
                    className="w-full h-full object-contain bg-black"
                  />
                ) : (
                  <div className="p-6 text-center">
                    <p className="text-sm font-semibold text-white">
                      Open a Sign Language Video Sent on WhatsApp
                    </p>
                    <p className="text-xs text-slate-300 mt-1 max-w-sm">
                      Select any sign-language video from your WhatsApp downloads or gallery. AI reads every frame (face, lips, and ISL/ASL signs) and explains it completely in {currentLang.name}.
                    </p>
                    <button
                      type="button"
                      onClick={() => uploadInputRef.current?.click()}
                      className="mt-4 min-h-[44px] px-5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold inline-flex items-center gap-2"
                    >
                      <Upload className="w-4 h-4" />
                      <span>Open Sign Video from WhatsApp / Gallery</span>
                    </button>
                  </div>
                )}
              </div>

              {uploadedFile && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => uploadInputRef.current?.click()}
                    className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-teal-600 inline-flex items-center gap-1.5"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Open Another Video</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void runVideoAnalysis(uploadedFile)}
                    disabled={isAnalyzing}
                    className="min-h-[42px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {isAnalyzing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>Re-Analyze in {currentLang.name}</span>
                  </button>
                  <span className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[180px]">
                    {uploadedFile.name}
                  </span>
                </div>
              )}
            </>
          )}

          {recordedBlob && studioTab === 'record' && (
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>
                Tip: On mobile, “Share Video to WhatsApp” attaches the video file directly to WhatsApp.
              </span>
            </div>
          )}
        </div>

        {/* Right 6 cols: High-Precision AI Video Explanation + Direct WhatsApp Reply */}
        <div className="lg:col-span-6 space-y-4">
          {errorMessage && (
            <p className="text-xs font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-xl px-3.5 py-2.5">
              {errorMessage}
            </p>
          )}
          {statusMessage && (
            <p className="text-xs font-medium text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 rounded-xl px-3.5 py-2.5">
              {statusMessage}
            </p>
          )}

          {isAnalyzing ? (
            <div className="rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 p-8 flex flex-col items-center justify-center text-center gap-3">
              <Loader2 className="w-6 h-6 animate-spin text-teal-700 dark:text-teal-400" />
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Reading complete sign video frame-by-frame...
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Decoding ISL/ASL handshapes, complete facial expressions, and lip movements into {currentLang.name}.
                </p>
              </div>
            </div>
          ) : analysis ? (
            <div className="rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3.5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    {analysis.mode === 'online-ai' ? 'High-Precision AI Video Read' : 'Offline Video Read'} · {analysis.confidence}% match · {analysis.languageName}
                  </p>
                  <p
                    dir={currentLang.dir ?? 'ltr'}
                    className="mt-1 text-xl sm:text-2xl font-display font-bold text-slate-900 dark:text-white leading-snug"
                  >
                    {analysis.transcript}
                  </p>
                  {analysis.englishMeaning && analysis.englishMeaning !== analysis.transcript && (
                    <p className="text-xs text-teal-800 dark:text-teal-300 mt-0.5">
                      English: {analysis.englishMeaning}
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() =>
                    speakText({
                      text: `${analysis.transcript}. ${analysis.completeExplanation}`,
                      languageCode: currentLang.code,
                      rate: settings.speechRate,
                      pitch: settings.speechPitch,
                    })
                  }
                  className="min-h-[40px] px-3 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  <span>Speak</span>
                </button>
              </div>

              <div className="pt-2.5 border-t border-slate-200/80 dark:border-slate-800 space-y-2 text-xs sm:text-sm">
                <p className="text-slate-800 dark:text-slate-200 leading-relaxed">
                  <span className="font-semibold text-slate-900 dark:text-white">Complete AI Explanation: </span>
                  {analysis.completeExplanation}
                </p>
                <p className="text-slate-700 dark:text-slate-300">
                  <span className="font-semibold text-slate-900 dark:text-white">Face Expression: </span>
                  {analysis.faceExpression}
                </p>
                <p className="text-slate-700 dark:text-slate-300">
                  <span className="font-semibold text-slate-900 dark:text-white">Lip Movements: </span>
                  {analysis.lipMovements}
                </p>
              </div>

              {analysis.signBreakdown.length > 0 && (
                <div className="pt-2.5 border-t border-slate-200/80 dark:border-slate-800">
                  <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                    Step-by-Step Signs Observed
                  </p>
                  <ol className="space-y-1 text-xs text-slate-800 dark:text-slate-200">
                    {analysis.signBreakdown.map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="font-mono font-semibold text-teal-700 dark:text-teal-400 tabular-nums">
                          0{idx + 1}.
                        </span>
                        <span>
                          <strong className="font-semibold">{item.sign}</strong> — {item.meaning}
                        </span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              {analysis.suggestedReplies.length > 0 && (
                <div className="pt-2.5 border-t border-slate-200/80 dark:border-slate-800 space-y-2">
                  <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Tap a Reply to Send Back on WhatsApp:
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {analysis.suggestedReplies.map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setReplyText(r)}
                        className={`min-h-[36px] px-3 py-1 rounded-lg border text-xs font-medium inline-flex items-center gap-1 transition-colors ${
                          replyText === r
                            ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/60 text-teal-900 dark:text-teal-200'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:border-teal-600'
                        }`}
                      >
                        {replyText === r && <Check className="w-3 h-3" />}
                        <span>{r}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 p-5 space-y-2">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Complete Sign Video Decoding & WhatsApp Messaging
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {studioTab === 'record'
                  ? 'Record a sign-language video on the left, then share the video file straight to WhatsApp or run AI Read to convert your signing into text words in any of the 208 Indian & world languages.'
                  : 'Open any sign-language video someone sent you on WhatsApp to get a complete frame-by-frame AI explanation, voice read-aloud, and one-tap WhatsApp reply.'}
              </p>
            </div>
          )}

          {/* Direct WhatsApp Word Send Bar */}
          <div className="space-y-2 pt-1">
            {studioTab === 'decode' && (
              <input
                type="text"
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                placeholder="Type or select a reply to send directly back on WhatsApp..."
                aria-label="WhatsApp reply message"
                className="w-full min-h-[42px] px-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100"
              />
            )}
            <div className="flex items-center gap-2">
              {contacts.length > 0 && (
                <select
                  value={selectedContactId}
                  onChange={(e) => setSelectedContactId(e.target.value)}
                  aria-label="WhatsApp contact for sign video"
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
                href={activeWhatsAppText ? whatsappHref : '#'}
                target={activeWhatsAppText ? '_blank' : undefined}
                rel="noopener noreferrer"
                onClick={(e) => {
                  if (!activeWhatsAppText) e.preventDefault();
                }}
                aria-disabled={!activeWhatsAppText}
                className={`flex-1 min-h-[44px] px-4 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
                  activeWhatsAppText
                    ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-400 pointer-events-none'
                }`}
              >
                <MessageCircle className="w-4 h-4 shrink-0" />
                <span>
                  {studioTab === 'record'
                    ? `Send Sign Words on WhatsApp${selectedContact ? ` to ${selectedContact.name}` : ''}`
                    : `Send Reply on WhatsApp${selectedContact ? ` to ${selectedContact.name}` : ''}`}
                </span>
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
