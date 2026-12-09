import type { JarvisExplanation } from '../types';
import {
  getLanguageByCode,
  getLocalizedCorePhrase,
  getLocalizedCorePhrasebook,
  type CorePhraseKey,
} from './languages';

/**
 * 100% Offline Local Jarvis Explainer.
 * Provides immediate meaning, viseme/lip-articulation coaching, gesture pairing,
 * and localized follow-up replies with zero network dependency.
 */
export function buildOfflineJarvisExplanation(params: {
  phrase: string;
  languageCode: string;
  visemeSequence?: string;
  gesture?: string;
}): JarvisExplanation {
  const clean = params.phrase.trim();
  const lang = getLanguageByCode(params.languageCode);
  const phrasebook = getLocalizedCorePhrasebook(params.languageCode);

  const matchedCore = phrasebook.find(
    (p) =>
      p.localizedText.toLowerCase() === clean.toLowerCase() ||
      p.english.toLowerCase() === clean.toLowerCase()
  );

  const words = clean.split(/\s+/).filter(Boolean);
  const approxSyllables = Math.max(1, Math.min(12, Math.round(clean.replace(/\s+/g, '').length / 2.6)));

  const plainMeaning = matchedCore
    ? `"${clean}" expresses "${matchedCore.english}" in ${lang.name} (${lang.nativeName}). Use it for clear ${matchedCore.category} communication.`
    : `"${clean}" is active in ${lang.name} (${lang.nativeName}) with about ${words.length} ${
        words.length === 1 ? 'word' : 'words'
      } (~${approxSyllables} lip-articulation beats). Turn on Hybrid Online AI for deeper contextual nuance in any regional dialect.`;

  const lipMovementGuide: string[] = [];

  if (matchedCore) {
    lipMovementGuide.push(`Primary lip pattern: ${matchedCore.visemeCue}.`);
  } else if (params.visemeSequence) {
    lipMovementGuide.push(`Measured lip movement: ${params.visemeSequence}.`);
  } else {
    lipMovementGuide.push(
      `Articulate steadily across ~${approxSyllables} clear syllable openings with brief pauses between words.`
    );
  }

  // Detect visual lip-shape cues in Latin or Indic scripts
  const hasBilabial = /[pbmवपफबभमபமவపబమಪಬಮപബമপবমપબમପବମਪਬਮ]/i.test(clean);
  const hasRounded = /[ouोौुूउऊओऔஒஓஉஊఒఓఉఊಒಓಉಊഒഓഉഊওউ]/i.test(clean);
  const hasWideOpen = /[aआाअஅஆఅఆಅಆഅആআঅ]/i.test(clean);

  if (hasBilabial) {
    lipMovementGuide.push(
      'Bilabial closure detected (P / B / M / प-ब-म): gently press both lips together before releasing each syllable.'
    );
  }
  if (hasRounded) {
    lipMovementGuide.push(
      'Rounded vowel shape (O / U / ओ-उ): push lips forward into a distinct small circle for stronger camera recognition.'
    );
  }
  if (hasWideOpen && lipMovementGuide.length < 3) {
    lipMovementGuide.push(
      'Wide vowel opening (A / आ): lower the jaw clearly so the mouth cavity contrast is easy to read on camera.'
    );
  }
  if (lipMovementGuide.length < 3) {
    lipMovementGuide.push(
      'Keep your mouth centered inside the camera guide frame and hold a half-second pause after finishing the phrase.'
    );
  }

  const gestureTip = matchedCore
    ? `Pair with: ${matchedCore.gestureCue}.`
    : params.gesture && params.gesture !== 'None'
    ? `Companion gesture recognized: ${params.gesture}.`
    : 'Add a subtle head nod (confirm), head shake (no), or raised open palm (attention) to boost offline accuracy.';

  const replyKeys: CorePhraseKey[] =
    matchedCore?.key === 'help' || matchedCore?.key === 'pain'
      ? ['call_family', 'water', 'thank_you']
      : matchedCore?.key === 'hello'
      ? ['speak_slowly', 'water', 'thank_you']
      : ['understand', 'thank_you', 'speak_slowly'];

  const suggestedReplies = replyKeys.map((k) => getLocalizedCorePhrase(k, params.languageCode));

  return {
    phrase: clean,
    languageName: lang.name,
    languageCode: lang.code,
    plainMeaning,
    pronunciationGuide: matchedCore
      ? `${clean} (${matchedCore.english})`
      : `${clean} · ${lang.nativeName}`,
    lipMovementGuide: lipMovementGuide.slice(0, 3),
    gestureTip,
    suggestedReplies,
    mode: 'offline-jarvis',
  };
}
