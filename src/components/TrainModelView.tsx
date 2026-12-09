import React, { useMemo, useState } from 'react';
import { Bot, CheckCircle2, Globe, Loader2, Plus, Trash2, Volume2 } from 'lucide-react';
import { CameraLipStage, type CapturePayload } from './CameraLipStage';
import { JarvisExplainPanel } from './JarvisExplainPanel';
import {
  GLOBAL_LANGUAGES,
  INDIAN_OFFICIAL_LANGUAGES,
  INDIAN_REGIONAL_LANGUAGES,
  getLanguageByCode,
  getLocalizedCorePhrasebook,
} from '../lib/languages';
import { buildOfflineJarvisExplanation } from '../lib/jarvisOffline';
import {
  getCachedJarvisExplanation,
  setCachedJarvisExplanation,
} from '../lib/modelCache';
import { speakText } from '../lib/speechEngine';
import type { AppSettings, JarvisExplanation, LearnedProfile } from '../types';

interface TrainModelViewProps {
  settings: AppSettings;
  learnedProfiles: LearnedProfile[];
  stats: {
    totalRecognitions: number;
    totalConfirmations: number;
    totalCorrections: number;
  };
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onAddTrainingSample: (
    phrase: string,
    sequence: number[][],
    category: LearnedProfile['category'],
    gestureHint?: string
  ) => void;
  onDeleteProfile: (id: string) => void;
}

export const TrainModelView: React.FC<TrainModelViewProps> = ({
  settings,
  learnedProfiles,
  stats,
  onUpdateSettings,
  onAddTrainingSample,
  onDeleteProfile,
}) => {
  const currentLang = useMemo(
    () => getLanguageByCode(settings.languageCode),
    [settings.languageCode]
  );
  const localizedSuggestions = useMemo(
    () => getLocalizedCorePhrasebook(settings.languageCode),
    [settings.languageCode]
  );

  const [targetPhrase, setTargetPhrase] = useState(
    localizedSuggestions[4]?.localizedText ?? 'I need water'
  );
  const [gestureHint, setGestureHint] = useState('');
  const [category, setCategory] = useState<LearnedProfile['category']>('daily');
  const [recordedNotice, setRecordedNotice] = useState('');
  const [jarvisCoach, setJarvisCoach] = useState<JarvisExplanation | null>(null);
  const [isCoachLoading, setIsCoachLoading] = useState(false);

  const handleJarvisCoach = async () => {
    const clean = targetPhrase.trim();
    if (!clean) return;

    const cached = getCachedJarvisExplanation(clean, currentLang.code);
    if (cached) {
      setJarvisCoach(cached);
      return;
    }

    if (
      settings.strictOfflineMode ||
      settings.preferredProvider === 'offline-cache' ||
      !navigator.onLine
    ) {
      const offline = buildOfflineJarvisExplanation({
        phrase: clean,
        languageCode: currentLang.code,
        gesture: gestureHint || undefined,
      });
      setCachedJarvisExplanation(offline);
      setJarvisCoach(offline);
      return;
    }

    setIsCoachLoading(true);
    try {
      const res = await fetch('/api/jarvis-explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phrase: clean,
          languageCode: currentLang.code,
          languageName: currentLang.name,
          gesture: gestureHint || undefined,
          contextMode: 'training',
          provider: settings.preferredProvider,
        }),
      });
      if (!res.ok) throw new Error('Offline fallback');
      const data = (await res.json()) as JarvisExplanation;
      setCachedJarvisExplanation(data);
      setJarvisCoach(data);
    } catch {
      const offline = buildOfflineJarvisExplanation({
        phrase: clean,
        languageCode: currentLang.code,
        gesture: gestureHint || undefined,
      });
      setJarvisCoach(offline);
    } finally {
      setIsCoachLoading(false);
    }
  };

  const handleTrainingCapture = (payload: CapturePayload) => {
    const clean = targetPhrase.trim();
    if (!clean) return;
    onAddTrainingSample(
      clean,
      payload.sequence,
      category,
      gestureHint.trim() || (payload.summary.detectedGesture !== 'None' ? payload.summary.detectedGesture : undefined)
    );
    setRecordedNotice(
      `Saved new 24-frame lip pattern for "${clean}" (${payload.summary.visemeSignature}). Record 2–3 samples per phrase for best offline accuracy.`
    );
  };

  const renderApertureMiniWave = (samples: number[][][]) => {
    const seq = samples[samples.length - 1];
    if (!seq || seq.length === 0) return null;
    const path = seq
      .map((vec, i) => {
        const x = (i / Math.max(1, seq.length - 1)) * 96;
        const y = 24 - Math.min(1, vec[0] ?? 0) * 20;
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
    return (
      <svg width="96" height="26" viewBox="0 0 96 26" className="shrink-0" aria-hidden="true">
        <path
          d={path}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="text-teal-700 dark:text-teal-400"
        />
      </svg>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-slate-200/80 dark:border-slate-800">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50 [text-wrap:balance]">
            Personal Adaptive Learning Studio
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Teach SilentVoice your unique lip shapes and gestures. Samples are stored as encrypted kinematic signatures directly on your device.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="relative inline-flex items-center">
            <Globe className="w-4 h-4 text-slate-500 absolute left-3 pointer-events-none" aria-hidden="true" />
            <span className="sr-only">Training Language</span>
            <select
              value={settings.languageCode}
              onChange={(e) => {
                const nextCode = e.target.value;
                onUpdateSettings({ languageCode: nextCode });
                const nextBook = getLocalizedCorePhrasebook(nextCode);
                setTargetPhrase(nextBook[4]?.localizedText ?? targetPhrase);
              }}
              className="min-h-[42px] pl-9 pr-7 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-900 dark:text-slate-100"
            >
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
              <optgroup label="World Languages">
                {GLOBAL_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.name}
                  </option>
                ))}
              </optgroup>
            </select>
          </label>

          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            <span>{learnedProfiles.length} trained</span>
            <span aria-hidden="true">·</span>
            <span>{stats.totalConfirmations + stats.totalCorrections} updates</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left 7 cols: Phrase Selector + Camera Recorder */}
        <div className="lg:col-span-7 space-y-4 flex flex-col">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label
                  htmlFor="train-phrase-input"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Phrase to Teach ({currentLang.name})
                </label>
                <input
                  id="train-phrase-input"
                  type="text"
                  dir={currentLang.dir ?? 'ltr'}
                  value={targetPhrase}
                  onChange={(e) => setTargetPhrase(e.target.value)}
                  placeholder="Enter a phrase you want to mouth..."
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm font-medium text-slate-900 dark:text-slate-100 focus-visible:outline-2 focus-visible:outline-teal-600"
                />
              </div>

              <div>
                <label
                  htmlFor="train-category-select"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Category
                </label>
                <select
                  id="train-category-select"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as LearnedProfile['category'])}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm font-medium text-slate-900 dark:text-slate-100"
                >
                  <option value="daily">Daily Need</option>
                  <option value="medical">Medical</option>
                  <option value="emergency">Emergency</option>
                  <option value="social">Social</option>
                  <option value="custom">Custom</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <div>
                <label
                  htmlFor="train-gesture-input"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Optional Companion Gesture Cue
                </label>
                <input
                  id="train-gesture-input"
                  type="text"
                  value={gestureHint}
                  onChange={(e) => setGestureHint(e.target.value)}
                  placeholder="e.g., Nod twice, raise hand, tap chest"
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {localizedSuggestions.slice(0, 3).map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => {
                      setTargetPhrase(s.localizedText);
                      setGestureHint(s.gestureCue);
                      setCategory(s.category);
                    }}
                    className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-teal-600 transition-colors"
                  >
                    {s.localizedText}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => void handleJarvisCoach()}
                  disabled={!targetPhrase.trim() || isCoachLoading}
                  className="min-h-[38px] px-3 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-800 dark:hover:bg-white disabled:opacity-45 whitespace-nowrap"
                >
                  {isCoachLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Bot className="w-3.5 h-3.5" />
                  )}
                  <span>Jarvis Lip Guide</span>
                </button>
              </div>
            </div>

            {recordedNotice && (
              <div className="flex items-start gap-2.5 text-xs font-medium text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 rounded-xl p-3">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{recordedNotice}</span>
              </div>
            )}
          </div>

          <div className="flex-1">
            <CameraLipStage
              mode="train"
              mirrorFrontCamera={settings.mirrorFrontCamera}
              onToggleMirror={() =>
                onUpdateSettings({ mirrorFrontCamera: !settings.mirrorFrontCamera })
              }
              captureFramesForOnline={false}
              onCaptureComplete={handleTrainingCapture}
              actionLabel={`Record Sample for "${targetPhrase.trim().slice(0, 22) || 'Phrase'}"`}
            />
          </div>
        </div>

        {/* Right 5 cols: Trained Offline Model Library */}
        <div className="lg:col-span-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-5 sm:p-6 flex flex-col">
          <div className="pb-4 border-b border-slate-100 dark:border-slate-800">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Your On-Device Lip Model
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Matched in real time via Dynamic Time Warping (DTW) offline and prioritized in Hybrid Online AI mode.
            </p>
          </div>

          <div className="flex-1 overflow-y-auto max-h-[540px] divide-y divide-slate-100 dark:divide-slate-800">
            {learnedProfiles.length === 0 ? (
              <div className="py-16 text-center px-4">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  No personal lip samples recorded yet
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                  Type or select a phrase on the left and record 2–3 silent lip movements. Your device learns your exact mouth cadence while keeping all data encrypted locally.
                </p>
              </div>
            ) : (
              learnedProfiles.map((profile) => (
                <div
                  key={profile.id}
                  className="py-4 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {profile.phrase}
                      </p>
                    </div>
                    <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5 tabular-nums">
                      <span>{profile.samples.length} {profile.samples.length === 1 ? 'sample' : 'samples'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{profile.confirmations} confirmed</span>
                      {profile.gestureHint && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{profile.gestureHint}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {renderApertureMiniWave(profile.samples)}

                    <button
                      type="button"
                      onClick={() => {
                        setTargetPhrase(profile.phrase);
                        setGestureHint(profile.gestureHint ?? '');
                        setCategory(profile.category);
                      }}
                      className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-teal-600 hover:text-teal-700 dark:hover:text-teal-300 inline-flex items-center justify-center"
                      title="Record another sample for this phrase"
                      aria-label={`Record another sample for ${profile.phrase}`}
                    >
                      <Plus className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        speakText({
                          text: profile.phrase,
                          languageCode: profile.languageCode,
                          rate: settings.speechRate,
                          pitch: settings.speechPitch,
                        })
                      }
                      className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-teal-600 hover:text-teal-700 dark:hover:text-teal-300 inline-flex items-center justify-center"
                      title="Preview speech"
                      aria-label={`Speak ${profile.phrase}`}
                    >
                      <Volume2 className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onDeleteProfile(profile.id)}
                      className="min-h-[40px] min-w-[40px] rounded-xl text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 inline-flex items-center justify-center"
                      title="Delete learned profile"
                      aria-label={`Delete ${profile.phrase}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Jarvis Lip-Shape Coaching Panel */}
      <JarvisExplainPanel
        explanation={jarvisCoach}
        isLoading={isCoachLoading}
        speechRate={settings.speechRate}
        speechPitch={settings.speechPitch}
        onClose={() => setJarvisCoach(null)}
      />
    </div>
  );
};
