import React, { useState } from 'react';
import { Bot, Loader2, Volume2, VolumeX, X } from 'lucide-react';
import { speakText, stopSpeaking } from '../lib/speechEngine';
import type { JarvisExplanation } from '../types';

interface JarvisExplainPanelProps {
  explanation: JarvisExplanation | null;
  isLoading: boolean;
  error?: string;
  speechRate: number;
  speechPitch: number;
  onSelectReply?: (replyText: string) => void;
  onClose?: () => void;
}

export const JarvisExplainPanel: React.FC<JarvisExplainPanelProps> = ({
  explanation,
  isLoading,
  error,
  speechRate,
  speechPitch,
  onSelectReply,
  onClose,
}) => {
  const [isSpeaking, setIsSpeaking] = useState(false);

  if (!isLoading && !explanation && !error) {
    return null;
  }

  const handleSpeakExplanation = () => {
    if (!explanation) return;
    if (isSpeaking) {
      stopSpeaking();
      setIsSpeaking(false);
      return;
    }
    const spokenText = [
      explanation.plainMeaning,
      explanation.faceExpressionGuide,
      explanation.signLanguageGuide,
      explanation.lipMovementGuide.join(' '),
      explanation.gestureTip,
    ]
      .filter(Boolean)
      .join(' ');
    speakText({
      text: spokenText,
      languageCode: explanation.languageCode,
      rate: speechRate,
      pitch: speechPitch,
      onStart: () => setIsSpeaking(true),
      onEnd: () => setIsSpeaking(false),
    });
  };

  return (
    <section
      aria-live="polite"
      className="rounded-2xl bg-white dark:bg-slate-900 border border-teal-200 dark:border-teal-900/70 p-5 sm:p-6 space-y-4"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/70 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
            <Bot className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Jarvis Complete Face, Lip & Sign Explain
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isLoading
                ? 'Analyzing complete facial expression, lip shapes, and ISL/ASL signs...'
                : explanation
                ? [
                    explanation.fromCache
                      ? 'Instant App Cache'
                      : explanation.providerUsed === 'grok'
                      ? 'Grok (xAI) Jarvis'
                      : explanation.providerUsed === 'local'
                      ? 'Local Server Jarvis'
                      : explanation.mode === 'online-jarvis'
                      ? 'Gemini Jarvis'
                      : 'Offline Local Jarvis',
                    explanation.languageName,
                  ].join(' · ')
                : 'Assistive face, lip & sign language guide'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {explanation && !isLoading && (
            <button
              type="button"
              onClick={handleSpeakExplanation}
              className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-teal-600 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              {isSpeaking ? (
                <>
                  <VolumeX className="w-3.5 h-3.5" />
                  <span>Stop</span>
                </>
              ) : (
                <>
                  <Volume2 className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                  <span>Read Aloud</span>
                </>
              )}
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={() => {
                stopSpeaking();
                setIsSpeaking(false);
                onClose();
              }}
              className="min-h-[40px] min-w-[40px] rounded-xl text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 inline-flex items-center justify-center"
              aria-label="Close Jarvis explanation"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {isLoading && (
        <div className="py-6 flex items-center justify-center gap-2.5 text-sm text-slate-600 dark:text-slate-300">
          <Loader2 className="w-4 h-4 animate-spin text-teal-700 dark:text-teal-400" />
          <span>Jarvis is explaining face expression, lip movement, and sign language...</span>
        </div>
      )}

      {error && !isLoading && (
        <p className="text-xs font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-xl px-3.5 py-2.5">
          {error}
        </p>
      )}

      {explanation && !isLoading && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-2 border-t border-slate-100 dark:border-slate-800">
          {/* Meaning, Complete Face Expression & Sign Language */}
          <div className="lg:col-span-6 space-y-3">
            <div>
              <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Clear Meaning
              </h3>
              <p className="mt-1 text-sm sm:text-base text-slate-900 dark:text-slate-100 leading-relaxed">
                {explanation.plainMeaning}
              </p>
            </div>

            {explanation.faceExpressionGuide && (
              <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800">
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Complete Face Expression
                </h3>
                <p className="mt-1 text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
                  {explanation.faceExpressionGuide}
                </p>
              </div>
            )}

            {explanation.signLanguageGuide && (
              <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800">
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Sign Language (ISL / ASL)
                </h3>
                <p className="mt-1 text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
                  {explanation.signLanguageGuide}
                </p>
              </div>
            )}

            <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800">
              <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Pronunciation Guide
              </h3>
              <p className="mt-1 text-sm font-medium text-teal-800 dark:text-teal-300">
                {explanation.pronunciationGuide}
              </p>
            </div>
          </div>

          {/* Step-by-Step Lip Articulation, Gesture & Suggested Replies */}
          <div className="lg:col-span-6 space-y-4">
            <div>
              <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                How the Lips Move (Viseme Guide)
              </h3>
              <ol className="mt-2 space-y-2 text-sm text-slate-800 dark:text-slate-200">
                {explanation.lipMovementGuide.map((step, idx) => (
                  <li key={idx} className="flex items-start gap-2.5 leading-snug">
                    <span className="font-mono text-xs font-semibold text-teal-700 dark:text-teal-400 mt-0.5 tabular-nums">
                      0{idx + 1}.
                    </span>
                    <span>{step}</span>
                  </li>
                ))}
              </ol>
            </div>

            <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800">
              <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Companion Gesture Tip
              </h3>
              <p className="mt-1 text-sm text-slate-700 dark:text-slate-300">
                {explanation.gestureTip}
              </p>
            </div>

            {explanation.suggestedReplies.length > 0 && onSelectReply && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
                  Tap a Jarvis Suggested Reply ({explanation.languageName})
                </h3>
                <div className="flex flex-wrap gap-2">
                  {explanation.suggestedReplies.map((reply) => (
                    <button
                      key={reply}
                      type="button"
                      onClick={() => onSelectReply(reply)}
                      className="min-h-[40px] px-3.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-teal-600 bg-slate-50 dark:bg-slate-800/70 text-xs font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Volume2 className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400 shrink-0" />
                      <span>{reply}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
