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
  faceExpression?: string;
  signLanguage?: string;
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
  const regionNote = lang.stateOrArea ? ` (${lang.stateOrArea})` : '';

  const plainMeaning = matchedCore
    ? `"${clean}" expresses "${matchedCore.english}" in ${lang.name}${regionNote}. Ready for fast lip, face, and sign communication.`
    : `"${clean}" in ${lang.name} (${lang.nativeName}${regionNote}) has ${words.length} ${
        words.length === 1 ? 'word' : 'words'
      } (~${approxSyllables} lip-movement beats).`;

  const faceExpressionGuide = params.faceExpression
    ? `Complete face cue: ${params.faceExpression}. Eyes, brows, and cheek tension reinforce the tone of "${clean}".`
    : matchedCore?.category === 'emergency' || matchedCore?.category === 'medical'
    ? 'Expressive urgent face: raise or knit eyebrows slightly, widen eyes, and keep direct eye contact so listeners immediately recognize urgency.'
    : matchedCore?.category === 'social'
    ? 'Warm relaxed face: gentle smile, soft eyes, and slight head nod communicate friendliness alongside your lip movement.'
    : 'Clear calm face: relaxed brows, natural eye contact, and steady cheek articulation help front and back cameras read every cue accurately.';

  const signLanguageGuide =
    params.signLanguage && params.signLanguage !== 'None'
      ? `Observed sign cue: ${params.signLanguage}${matchedCore?.signCue ? ` · Standard ISL/ASL: ${matchedCore.signCue}` : ''}.`
      : matchedCore?.signCue
      ? `ISL / ASL Sign: ${matchedCore.signCue}.`
      : 'Keep hands at chest-to-chin height in view of either front or back camera; both ISL and ASL handshapes are auto-checked together with your face and lips.';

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
      'Bilabial closure (P / B / M / प-ब-म): press both lips gently together before releasing each syllable.'
    );
  }
  if (hasRounded) {
    lipMovementGuide.push(
      'Rounded vowel shape (O / U / ओ-उ): push lips forward into a clear circle for instant auto-detection.'
    );
  }
  if (hasWideOpen && lipMovementGuide.length < 3) {
    lipMovementGuide.push(
      'Wide vowel opening (A / आ): lower the jaw clearly so lip contrast reads smoothly from either camera.'
    );
  }
  if (lipMovementGuide.length < 3) {
    lipMovementGuide.push(
      'Keep your face and hands naturally visible — auto-check tracks lips, full face, and signs automatically without square guides.'
    );
  }

  const gestureTip = matchedCore
    ? `Pair with: ${matchedCore.gestureCue}.`
    : params.gesture && params.gesture !== 'None'
    ? `Companion gesture recognized: ${params.gesture}.`
    : 'Add a subtle head nod (yes), head shake (no), or raised palm (attention) for instant offline recognition.';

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
    faceExpressionGuide,
    signLanguageGuide,
    lipMovementGuide: lipMovementGuide.slice(0, 3),
    gestureTip,
    suggestedReplies,
    mode: 'offline-jarvis',
  };
}
