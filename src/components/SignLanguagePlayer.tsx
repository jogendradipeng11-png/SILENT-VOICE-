import React, { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Hand,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import type { SignPoseKey, SignStep, SignSystem, SignTranslationResult } from '../types';

interface SignLanguagePlayerProps {
  translation: SignTranslationResult | null;
  signSystem: SignSystem;
  isEnhancing?: boolean;
  onChangeSignSystem: (system: SignSystem) => void;
}

/**
 * Clean, high-contrast vector upper-body + hand + directional-arrow sign illustration.
 * Designed so a sign-language person immediately recognizes the hand position,
 * motion path, and facial grammar cue at a glance.
 */
const SignPoseDiagram: React.FC<{ pose: SignPoseKey; gloss: string; letters?: string[] }> = ({
  pose,
  gloss,
  letters,
}) => {
  const isQuestion = pose === 'question';
  const isPain = pose === 'pain' || pose === 'shake_no';
  const isSmile =
    pose === 'namaste' ||
    pose === 'wave' ||
    pose === 'thank_you' ||
    pose === 'good_thumb' ||
    pose === 'love_heart' ||
    pose === 'nod_yes' ||
    pose === 'understand';

  return (
    <svg
      viewBox="0 0 260 210"
      className="w-full max-w-[260px] h-auto mx-auto select-none"
      role="img"
      aria-label={`Visual sign gesture for ${gloss}`}
    >
      {/* Subtle framing stage */}
      <rect
        x="8"
        y="8"
        width="244"
        height="194"
        rx="20"
        className="fill-slate-100/90 dark:fill-slate-950/80 stroke-slate-200 dark:stroke-slate-800"
        strokeWidth="1.5"
      />

      {/* Shoulders & torso */}
      <path
        d="M58 196 C62 152, 86 138, 130 138 C174 138, 198 152, 202 196"
        className="fill-slate-200 dark:fill-slate-800 stroke-slate-400 dark:stroke-slate-600"
        strokeWidth="2.2"
      />

      {/* Neck & Head */}
      <rect
        x="119"
        y="112"
        width="22"
        height="28"
        rx="8"
        className="fill-slate-100 dark:fill-slate-900 stroke-slate-400 dark:stroke-slate-600"
        strokeWidth="2"
      />
      <ellipse
        cx="130"
        cy="76"
        rx="34"
        ry="40"
        className="fill-white dark:fill-slate-900 stroke-slate-500 dark:stroke-slate-500"
        strokeWidth="2.2"
      />

      {/* Expressive Eyebrows (critical for ISL/ASL facial grammar) */}
      {isQuestion ? (
        <>
          <path d="M108 62 Q116 57 123 64" fill="none" stroke="#0F766E" strokeWidth="2.8" strokeLinecap="round" />
          <path d="M137 64 Q144 57 152 62" fill="none" stroke="#0F766E" strokeWidth="2.8" strokeLinecap="round" />
        </>
      ) : isPain ? (
        <>
          <path d="M108 60 L123 66" fill="none" stroke="#D97706" strokeWidth="2.8" strokeLinecap="round" />
          <path d="M152 60 L137 66" fill="none" stroke="#D97706" strokeWidth="2.8" strokeLinecap="round" />
        </>
      ) : (
        <>
          <path d="M108 61 Q116 56 123 61" fill="none" className="stroke-slate-600 dark:stroke-slate-300" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M137 61 Q144 56 152 61" fill="none" className="stroke-slate-600 dark:stroke-slate-300" strokeWidth="2.4" strokeLinecap="round" />
        </>
      )}

      {/* Eyes */}
      {pose === 'sleep' ? (
        <>
          <path d="M111 73 Q116 77 121 73" fill="none" className="stroke-slate-700 dark:stroke-slate-200" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M139 73 Q144 77 149 73" fill="none" className="stroke-slate-700 dark:stroke-slate-200" strokeWidth="2.2" strokeLinecap="round" />
        </>
      ) : (
        <>
          <circle cx="116" cy="72" r="3" className="fill-slate-800 dark:fill-slate-100" />
          <circle cx="144" cy="72" r="3" className="fill-slate-800 dark:fill-slate-100" />
        </>
      )}

      {/* Mouth expression */}
      {isSmile ? (
        <path d="M118 92 Q130 103 142 92" fill="none" stroke="#0F766E" strokeWidth="2.6" strokeLinecap="round" />
      ) : isPain ? (
        <path d="M119 98 Q130 90 141 98" fill="none" stroke="#D97706" strokeWidth="2.6" strokeLinecap="round" />
      ) : (
        <path d="M120 94 Q130 98 140 94" fill="none" className="stroke-slate-600 dark:stroke-slate-300" strokeWidth="2.4" strokeLinecap="round" />
      )}

      {/* Pose-specific Hands & Motion Arrows */}
      {pose === 'namaste' && (
        <g stroke="#0D9488" fill="#CCFBF1" strokeWidth="2.2">
          <path d="M130 124 L118 156 L130 162 Z" />
          <path d="M130 124 L142 156 L130 162 Z" />
          <path d="M108 136 Q130 122 152 136" fill="none" strokeDasharray="4 4" />
        </g>
      )}

      {pose === 'wave' && (
        <g>
          <path d="M188 122 L198 92 M182 118 L187 90 M194 125 L208 98 M178 128 L202 128 L196 150 L176 146 Z" fill="#CCFBF1" stroke="#0D9488" strokeWidth="2.2" strokeLinejoin="round" />
          <path d="M175 82 Q196 72 214 84" fill="none" stroke="#0D9488" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M210 79 L215 85 L208 88" fill="none" stroke="#0D9488" strokeWidth="2.2" strokeLinecap="round" />
        </g>
      )}

      {pose === 'nod_yes' && (
        <g>
          <circle cx="182" cy="138" r="14" fill="#CCFBF1" stroke="#0D9488" strokeWidth="2.4" />
          <path d="M182 108 L182 120 M177 115 L182 120 L187 115" fill="none" stroke="#0D9488" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M182 168 L182 156 M177 161 L182 156 L187 161" fill="none" stroke="#0D9488" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M130 22 L130 34 M125 29 L130 34 L135 29" fill="none" stroke="#0D9488" strokeWidth="2.4" strokeLinecap="round" />
        </g>
      )}

      {pose === 'shake_no' && (
        <g>
          <path d="M76 76 L92 76 M82 71 L76 76 L82 81" fill="none" stroke="#D97706" strokeWidth="2.5" strokeLinecap="round" />
          <path d="M184 76 L168 76 M178 71 L184 76 L178 81" fill="none" stroke="#D97706" strokeWidth="2.5" strokeLinecap="round" />
          <rect x="172" y="122" width="24" height="32" rx="8" fill="#FEF3C7" stroke="#D97706" strokeWidth="2.2" />
        </g>
      )}

      {pose === 'drink_water' && (
        <g>
          <path d="M158 110 C176 110, 178 142, 158 142" fill="#CCFBF1" stroke="#0D9488" strokeWidth="3" strokeLinecap="round" />
          <path d="M154 114 L144 98" fill="none" stroke="#0D9488" strokeWidth="2.6" strokeLinecap="round" strokeDasharray="3 3" />
          <path d="M144 105 L144 98 L151 99" fill="none" stroke="#0D9488" strokeWidth="2.2" strokeLinecap="round" />
        </g>
      )}

      {pose === 'eat_food' && (
        <g>
          <path d="M152 114 L164 102 L176 116 L162 128 Z" fill="#CCFBF1" stroke="#0D9488" strokeWidth="2.2" strokeLinejoin="round" />
          <path d="M156 108 L142 97" fill="none" stroke="#0D9488" strokeWidth="2.5" strokeLinecap="round" />
          <path d="M143 103 L142 97 L149 97" fill="none" stroke="#0D9488" strokeWidth="2.2" strokeLinecap="round" />
        </g>
      )}

      {pose === 'help_lift' && (
        <g>
          <rect x="102" y="156" width="56" height="12" rx="6" fill="#CCFBF1" stroke="#0D9488" strokeWidth="2.2" />
          <circle cx="130" cy="144" r="12" fill="#99F6E4" stroke="#0D9488" strokeWidth="2.2" />
          <path d="M130 132 L130 118" fill="none" stroke="#0D9488" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M90 158 L90 124 M85 130 L90 124 L95 130" fill="none" stroke="#0D9488" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M170 158 L170 124 M165 130 L170 124 L175 130" fill="none" stroke="#0D9488" strokeWidth="2.4" strokeLinecap="round" />
        </g>
      )}

      {pose === 'thank_you' && (
        <g>
          <rect x="122" y="106" width="28" height="12" rx="6" fill="#CCFBF1" stroke="#0D9488" strokeWidth="2.2" />
          <path d="M148 114 Q168 122 184 140" fill="none" stroke="#0D9488" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M176 140 L185 141 L183 132" fill="none" stroke="#0D9488" strokeWidth="2.2" strokeLinecap="round" />
        </g>
      )}

      {pose === 'sorry' && (
        <g>
          <circle cx="130" cy="160" r="14" fill="#CCFBF1" stroke="#0D9488" strokeWidth="2.2" />
          <path d="M110 160 A20 20 0 1 1 130 180" fill="none" stroke="#0D9488" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M126 175 L131 180 L126 185" fill="none" stroke="#0D9488" strokeWidth="2.2" strokeLinecap="round" />
        </g>
      )}

      {pose === 'pain' && (
        <g>
          <path d="M94 152 L118 152" stroke="#D97706" strokeWidth="3.2" strokeLinecap="round" />
          <path d="M166 152 L142 152" stroke="#D97706" strokeWidth="3.2" strokeLinecap="round" />
          <path d="M124 140 L130 148 L136 140 M124 164 L130 156 L136 164" fill="none" stroke="#D97706" strokeWidth="2.2" strokeLinecap="round" />
        </g>
      )}

      {pose === 'doctor' && (
        <g>
          <rect x="92" y="156" width="52" height="14" rx="7" fill="#CCFBF1" stroke="#0D9488" strokeWidth="2.2" />
          <path d="M146 134 L126 156 M152 138 L132 156" stroke="#0D9488" strokeWidth="3" strokeLinecap="round" />
          <path d="M116 140 L122 140 M119 137 L119 143" stroke="#0D9488" strokeWidth="2.2" strokeLinecap="round" />
        </g>
      )}

      {pose === 'call_phone' && (
        <g>
          <path d="M166 78 C178 88, 178 106, 162 114" fill="none" stroke="#0D9488" strokeWidth="4" strokeLinecap="round" />
          <circle cx="166" cy="78" r="5" fill="#CCFBF1" stroke="#0D9488" strokeWidth="2" />
          <circle cx="162" cy="114" r="5" fill="#CCFBF1" stroke="#0D9488" strokeWidth="2" />
        </g>
      )}

      {pose === 'wait_palm' && (
        <g>
          <rect x="86" y="128" width="26" height="36" rx="8" fill="#CCFBF1" stroke="#0D9488" strokeWidth="2.2" />
          <rect x="148" y="128" width="26" height="36" rx="8" fill="#CCFBF1" stroke="#0D9488" strokeWidth="2.2" />
          <path d="M99 124 L99 114 M161 124 L161 114" stroke="#0D9488" strokeWidth="2.4" strokeLinecap="round" />
        </g>
      )}

      {pose === 'come_here' && (
        <g>
          <circle cx="186" cy="138" r="12" fill="#CCFBF1" stroke="#0D9488" strokeWidth="2.2" />
          <path d="M180 132 Q160 124 144 136" fill="none" stroke="#0D9488" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M150 131 L144 136 L151 140" fill="none" stroke="#0D9488" strokeWidth="2.2" strokeLinecap="round" />
        </g>
      )}

      {pose === 'go_away' && (
        <g>
          <circle cx="164" cy="138" r="11" fill="#CCFBF1" stroke="#0D9488" strokeWidth="2.2" />
          <path d="M174 136 L210 126" fill="none" stroke="#0D9488" strokeWidth="2.8" strokeLinecap="round" />
          <path d="M202 122 L211 126 L205 133" fill="none" stroke="#0D9488" strokeWidth="2.4" strokeLinecap="round" />
        </g>
      )}

      {(pose === 'family' || pose === 'home') && (
        <g>
          <path d="M92 152 L130 122 L168 152" fill="none" stroke="#0D9488" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="130" cy="162" r="18" fill="none" stroke="#0D9488" strokeWidth="2" strokeDasharray="4 4" />
        </g>
      )}

      {pose === 'understand' && (
        <g>
          <circle cx="176" cy="84" r="10" fill="#CCFBF1" stroke="#0D9488" strokeWidth="2.2" />
          <path d="M176 74 L176 48" stroke="#0D9488" strokeWidth="3.2" strokeLinecap="round" />
          <path d="M168 54 L176 46 L184 54" fill="none" stroke="#0D9488" strokeWidth="2.4" strokeLinecap="round" />
        </g>
      )}

      {pose === 'speak_slowly' && (
        <g>
          <rect x="86" y="158" width="56" height="12" rx="6" fill="#CCFBF1" stroke="#0D9488" strokeWidth="2.2" />
          <rect x="114" y="142" width="44" height="12" rx="6" fill="#99F6E4" stroke="#0D9488" strokeWidth="2.2" />
          <path d="M116 134 L156 134 M150 129 L156 134 L150 139" fill="none" stroke="#0D9488" strokeWidth="2.4" strokeLinecap="round" />
        </g>
      )}

      {pose === 'question' && (
        <g>
          <path d="M78 152 Q92 162 108 152" fill="#CCFBF1" stroke="#0D9488" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M152 152 Q168 162 182 152" fill="#CCFBF1" stroke="#0D9488" strokeWidth="2.6" strokeLinecap="round" />
          <text x="192" y="64" className="fill-teal-700 dark:fill-teal-400 font-bold" fontSize="28">?</text>
        </g>
      )}

      {pose === 'point_self' && (
        <g>
          <circle cx="130" cy="158" r="8" fill="#CCFBF1" stroke="#0D9488" strokeWidth="2.4" />
          <path d="M174 158 L142 158 M148 152 L141 158 L148 164" fill="none" stroke="#0D9488" strokeWidth="2.8" strokeLinecap="round" />
        </g>
      )}

      {pose === 'point_you' && (
        <g>
          <circle cx="130" cy="158" r="9" fill="#CCFBF1" stroke="#0D9488" strokeWidth="2.4" />
          <path d="M140 158 L186 158 M179 152 L187 158 L179 164" fill="none" stroke="#0D9488" strokeWidth="2.8" strokeLinecap="round" />
        </g>
      )}

      {pose === 'love_heart' && (
        <g>
          <path d="M96 142 L164 176 M164 142 L96 176" stroke="#0D9488" strokeWidth="4.2" strokeLinecap="round" />
          <circle cx="130" cy="159" r="14" fill="#CCFBF1" fillOpacity="0.6" stroke="#0D9488" strokeWidth="2" />
        </g>
      )}

      {pose === 'good_thumb' && (
        <g>
          <rect x="164" y="138" width="26" height="22" rx="6" fill="#CCFBF1" stroke="#0D9488" strokeWidth="2.2" />
          <path d="M174 138 L174 116 C174 111, 182 111, 182 118 L182 138" fill="#99F6E4" stroke="#0D9488" strokeWidth="2.2" />
        </g>
      )}

      {pose === 'money' && (
        <g>
          <path d="M94 162 Q120 172 146 162" fill="#CCFBF1" stroke="#0D9488" strokeWidth="2.6" strokeLinecap="round" />
          <circle cx="130" cy="144" r="11" fill="#99F6E4" stroke="#0D9488" strokeWidth="2.2" />
          <path d="M130 124 L130 132" stroke="#0D9488" strokeWidth="2.4" strokeLinecap="round" />
        </g>
      )}

      {pose === 'restroom' && (
        <g>
          <rect x="168" y="124" width="22" height="32" rx="7" fill="#CCFBF1" stroke="#0D9488" strokeWidth="2.2" />
          <path d="M156 138 L164 138 M194 138 L202 138" stroke="#0D9488" strokeWidth="2.6" strokeLinecap="round" />
        </g>
      )}

      {pose === 'sleep' && (
        <g>
          <path d="M156 84 L182 96 L172 116 L148 104 Z" fill="#CCFBF1" stroke="#0D9488" strokeWidth="2.2" strokeLinejoin="round" />
        </g>
      )}

      {pose === 'time_watch' && (
        <g>
          <rect x="96" y="156" width="44" height="14" rx="7" fill="#CCFBF1" stroke="#0D9488" strokeWidth="2.2" />
          <circle cx="118" cy="163" r="6" fill="#FFFFFF" stroke="#0D9488" strokeWidth="2" />
          <path d="M148 136 L124 156" stroke="#0D9488" strokeWidth="2.8" strokeLinecap="round" />
        </g>
      )}

      {pose === 'fingerspell' && (
        <g>
          <rect x="158" y="120" width="46" height="44" rx="12" fill="#CCFBF1" stroke="#0D9488" strokeWidth="2.4" />
          <text
            x="181"
            y="148"
            textAnchor="middle"
            className="fill-teal-900 font-mono font-bold"
            fontSize="16"
          >
            {(letters ?? [gloss[0] || 'A']).slice(0, 3).join('')}
          </text>
        </g>
      )}

      {pose === 'open_explain' && (
        <g>
          <ellipse cx="96" cy="152" rx="14" ry="18" fill="#CCFBF1" stroke="#0D9488" strokeWidth="2.2" />
          <ellipse cx="164" cy="152" rx="14" ry="18" fill="#CCFBF1" stroke="#0D9488" strokeWidth="2.2" />
          <path d="M74 152 L82 152 M178 152 L186 152" stroke="#0D9488" strokeWidth="2.4" strokeLinecap="round" />
        </g>
      )}
    </svg>
  );
};

export const SignLanguagePlayer: React.FC<SignLanguagePlayerProps> = ({
  translation,
  signSystem,
  isEnhancing = false,
  onChangeSignSystem,
}) => {
  const [stepIndex, setStepIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [speedMs, setSpeedMs] = useState<number>(1700);
  const [isFullscreenCard, setIsFullscreenCard] = useState(false);

  // Reset to step 0 and auto-play whenever a new sentence translation arrives
  useEffect(() => {
    setStepIndex(0);
    setIsPlaying(true);
  }, [translation?.originalSentence, translation?.signSystem, translation?.steps.length]);

  const totalSteps = translation?.steps.length ?? 0;

  useEffect(() => {
    if (!isPlaying || totalSteps <= 1) return;
    const timer = window.setInterval(() => {
      setStepIndex((prev) => (prev + 1) % totalSteps);
    }, speedMs);
    return () => window.clearInterval(timer);
  }, [isPlaying, speedMs, totalSteps]);

  if (!translation) {
    return (
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/70 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
              <Hand className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Voice-to-Sign Language Translator (Free & Instant)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Speak or type any complete sentence in any Indian or world language above — SilentVoice converts it into visual ISL / ASL signs to show directly to a sign-language person.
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

  const cardBody = (
    <div className="space-y-4">
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/70 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
            <Hand className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Show to Sign Language Person ({translation.signSystem})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-1.5">
              <span>
                {translation.fromCache
                  ? 'Instant Local Cache (Free)'
                  : translation.mode === 'online-ai'
                  ? 'Fast AI Grammar Translation'
                  : 'Instant Offline Sign Engine'}
              </span>
              <span aria-hidden="true">·</span>
              <span>{translation.sourceLanguageName}</span>
              {isEnhancing && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-400">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>Refining full grammar...</span>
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
            className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-teal-600 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            {isFullscreenCard ? (
              <>
                <Minimize2 className="w-3.5 h-3.5" />
                <span>Exit Full Screen</span>
              </>
            ) : (
              <>
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Show Full Screen</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Main Visual Stage */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-3 border-t border-slate-100 dark:border-slate-800 items-center">
        {/* Left: Animated Visual Sign Illustration */}
        <div className="lg:col-span-5 flex flex-col items-center gap-3">
          <SignPoseDiagram
            pose={activeStep.pose}
            gloss={activeStep.gloss}
            letters={activeStep.fingerspellLetters}
          />

          {/* Step Transport Controls */}
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                setStepIndex((prev) => (prev - 1 + totalSteps) % totalSteps);
              }}
              disabled={totalSteps <= 1}
              className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-teal-600 inline-flex items-center justify-center disabled:opacity-40"
              aria-label="Previous sign"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setIsPlaying((prev) => !prev)}
              disabled={totalSteps <= 1}
              className="min-h-[40px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-45"
            >
              {isPlaying ? (
                <>
                  <Pause className="w-3.5 h-3.5" />
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Play Signs</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                setStepIndex((prev) => (prev + 1) % totalSteps);
              }}
              disabled={totalSteps <= 1}
              className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-teal-600 inline-flex items-center justify-center disabled:opacity-40"
              aria-label="Next sign"
            >
              <ChevronRight className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                setStepIndex(0);
                setIsPlaying(true);
              }}
              className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-teal-600 inline-flex items-center justify-center"
              title="Replay sentence from start"
              aria-label="Replay sign sequence"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() =>
                setSpeedMs((prev) => (prev === 1700 ? 2500 : prev === 2500 ? 1150 : 1700))
              }
              className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-mono font-semibold text-slate-700 dark:text-slate-200 hover:border-teal-600 tabular-nums"
              title="Change sign playback speed"
            >
              {speedMs === 2500 ? 'Slow' : speedMs === 1150 ? 'Fast' : '1.0x'}
            </button>
          </div>
        </div>

        {/* Right: Huge Readable Gloss + Hand Motion + Facial Grammar */}
        <div className="lg:col-span-7 space-y-4">
          <div>
            <p className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              Sign {stepIndex + 1} of {totalSteps} · Spoken word: “{activeStep.spokenWord}”
            </p>
            <p className="mt-1 text-3xl sm:text-4xl font-display font-bold tracking-tight text-teal-800 dark:text-teal-300">
              {activeStep.gloss}
            </p>
          </div>

          {/* Fingerspelling Letters Row when spelling custom words/names */}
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
                How to Sign ({translation.signSystem})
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

          {/* Complete Sentence & Clickable Sign Sequence Timeline */}
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Complete sentence: <span className="font-semibold text-slate-900 dark:text-slate-100">{translation.originalSentence}</span>
              {translation.englishMeaning &&
                translation.englishMeaning.toLowerCase() !== translation.originalSentence.toLowerCase() && (
                  <span> ({translation.englishMeaning})</span>
                )}
            </p>

            <div className="flex flex-wrap gap-1.5" role="list" aria-label="Sign sequence steps">
              {translation.steps.map((step, idx) => (
                <button
                  key={`${step.gloss}-${idx}`}
                  type="button"
                  onClick={() => {
                    setStepIndex(idx);
                    setIsPlaying(false);
                  }}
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

            <p className="text-xs text-slate-500 dark:text-slate-400 pt-1">
              {translation.facialGrammarSummary}
            </p>
          </div>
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
        aria-label="Full screen Sign Language display"
      >
        <div className="w-full max-w-4xl rounded-3xl bg-white dark:bg-slate-900 border border-teal-500/50 p-6 sm:p-8 shadow-2xl">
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
