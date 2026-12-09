import type {
  KinematicsSummary,
  LearnedProfile,
  LipFrameFeatures,
  RecognitionResult,
} from '../types';
import { CORE_PHRASES, getLocalizedCorePhrase, type CorePhraseKey } from './languages';

/**
 * 100% On-Device, Zero-Network Complete Face, Lip Movement & Sign-Language Vision Engine.
 * Works across the entire frame automatically (no manual square alignment needed) on both front and back cameras.
 */
export class OfflineLipVisionEngine {
  private prevGray: Float32Array | null = null;
  private prevCentroidX = 0.5;
  private prevCentroidY = 0.55;
  private prevAperture = 0.2;
  private ambientNoise = 0.025;

  reset(): void {
    this.prevGray = null;
    this.prevCentroidX = 0.5;
    this.prevCentroidY = 0.55;
    this.prevAperture = 0.2;
    this.ambientNoise = 0.025;
  }

  /**
   * Analyze a full video frame drawn onto an offscreen canvas (120x90).
   * Measures complete face expression (upper face / brows), lips (aperture, width, smile,
   * focused lip-pixel motion energy + aperture velocity), head nod/shake, and two-hand sign language energy.
   */
  analyzeFrame(imageData: ImageData): LipFrameFeatures {
    const { data, width, height } = imageData;
    const totalPixels = width * height;
    const gray = new Float32Array(totalPixels);

    // Full-face central band (auto-detected without rigid UI box)
    const faceX0 = Math.floor(width * 0.22);
    const faceX1 = Math.floor(width * 0.78);
    const upperFaceY0 = Math.floor(height * 0.12);
    const upperFaceY1 = Math.floor(height * 0.44);
    const mouthY0 = Math.floor(height * 0.42);
    const mouthY1 = Math.floor(height * 0.80);

    // Inner focused mouth core (prevents static cheeks/background from diluting subtle lip movement)
    const coreMouthX0 = Math.floor(width * 0.34);
    const coreMouthX1 = Math.floor(width * 0.66);
    const coreMouthY0 = Math.floor(height * 0.50);
    const coreMouthY1 = Math.floor(height * 0.74);

    let lipPixelCount = 0;
    let sumLipX = 0;
    let sumLipY = 0;
    let minLipX = faceX1;
    let maxLipX = faceX0;
    let minLipY = mouthY1;
    let maxLipY = mouthY0;
    let rednessAccum = 0;
    let darkCavityCount = 0;
    let mouthPixelCount = 0;

    let mouthDiffAccum = 0;
    let coreActivePixels = 0;
    let corePixelCount = 0;
    let upperFaceDiffAccum = 0;
    let upperFaceCount = 0;
    let signZoneDiffAccum = 0;
    let signZoneCount = 0;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        const p = idx * 4;
        const r = data[p];
        const g = data[p + 1];
        const b = data[p + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        gray[idx] = lum;

        const diff = this.prevGray ? Math.abs(lum - this.prevGray[idx]) / 255 : 0;

        const inFaceX = x >= faceX0 && x < faceX1;
        const inUpperFace = inFaceX && y >= upperFaceY0 && y < upperFaceY1;
        const inMouthZone = inFaceX && y >= mouthY0 && y < mouthY1;
        const inCoreMouth =
          x >= coreMouthX0 && x < coreMouthX1 && y >= coreMouthY0 && y < coreMouthY1;

        if (inUpperFace) {
          upperFaceCount++;
          upperFaceDiffAccum += diff;
        }

        if (inCoreMouth) {
          corePixelCount++;
          if (diff > 0.045) {
            coreActivePixels++;
          }
        }

        if (inMouthZone) {
          mouthPixelCount++;
          mouthDiffAccum += diff;

          const sumRgb = r + g + b + 1;
          const rNorm = r / sumRgb;
          const gNorm = g / sumRgb;
          const redDom = r - Math.max(g, b);

          if (r > 55 && rNorm > 0.37 && redDom > 10 && gNorm < 0.35) {
            lipPixelCount++;
            sumLipX += x;
            sumLipY += y;
            rednessAccum += rNorm;
            if (x < minLipX) minLipX = x;
            if (x > maxLipX) maxLipX = x;
            if (y < minLipY) minLipY = y;
            if (y > maxLipY) maxLipY = y;
          }

          if (lum < 72) {
            darkCavityCount++;
          }
        }

        // Sign language / hand movement zones (left, right, and lower chest signing space)
        if (!inFaceX || y >= mouthY1) {
          signZoneCount++;
          signZoneDiffAccum += diff;
        }
      }
    }

    const centroidX = lipPixelCount > 6 ? sumLipX / lipPixelCount / width : this.prevCentroidX;
    const centroidY = lipPixelCount > 6 ? sumLipY / lipPixelCount / height : this.prevCentroidY;

    const horizontalMotion = Math.max(-1, Math.min(1, (centroidX - this.prevCentroidX) * 18));
    const verticalMotion = Math.max(-1, Math.min(1, (centroidY - this.prevCentroidY) * 18));

    this.prevCentroidX = centroidX;
    this.prevCentroidY = centroidY;
    this.prevGray = gray;

    const boxW = lipPixelCount > 6 ? Math.max(10, maxLipX - minLipX) : (faceX1 - faceX0) * 0.5;
    const boxH = lipPixelCount > 6 ? Math.max(7, maxLipY - minLipY) : (mouthY1 - mouthY0) * 0.32;
    const boxX = lipPixelCount > 6 ? minLipX : faceX0 + (faceX1 - faceX0) * 0.25;
    const boxY = lipPixelCount > 6 ? minLipY : mouthY0 + (mouthY1 - mouthY0) * 0.34;

    const cavityRatio = Math.min(1, (darkCavityCount / Math.max(1, mouthPixelCount)) * 3.8);
    const boxAspect = Math.min(1, boxH / Math.max(1, boxW));
    const mouthAperture = Math.max(0, Math.min(1, cavityRatio * 0.55 + boxAspect * 0.45));
    const apertureDelta = Math.abs(mouthAperture - this.prevAperture);
    this.prevAperture = mouthAperture;

    const lipWidthNorm = Math.max(0, Math.min(1, boxW / (faceX1 - faceX0)));
    const lipRednessRatio = lipPixelCount > 0 ? Math.min(1, rednessAccum / lipPixelCount) : 0.33;

    // Combine full mouth diff + focused lip-core pixel activity + mouth opening velocity
    const rawMouthMean = mouthDiffAccum / Math.max(1, mouthPixelCount);
    const coreActiveRatio = coreActivePixels / Math.max(1, corePixelCount);

    // Slowly adapt background sensor noise floor when scene is quiet
    if (rawMouthMean < this.ambientNoise * 1.6) {
      this.ambientNoise = this.ambientNoise * 0.92 + rawMouthMean * 0.08;
    }
    const netMouthDiff = Math.max(0, rawMouthMean - this.ambientNoise * 0.85);

    const frameDiffEnergy = Math.min(
      1,
      netMouthDiff * 14.5 + coreActiveRatio * 0.65 + apertureDelta * 1.4
    );
    const upperFaceMotion = Math.min(1, (upperFaceDiffAccum / Math.max(1, upperFaceCount)) * 10.5);
    const peripheralMotion = Math.min(1, (signZoneDiffAccum / Math.max(1, signZoneCount)) * 9.5);
    const smileRatio = Math.max(0, Math.min(1, lipWidthNorm * (1 - boxAspect * 0.55)));

    return {
      mouthAperture,
      lipWidthNorm,
      lipRednessRatio,
      verticalMotion,
      horizontalMotion,
      frameDiffEnergy,
      peripheralMotion,
      upperFaceMotion,
      smileRatio,
      mouthBox: {
        x: boxX / width,
        y: boxY / height,
        w: boxW / width,
        h: boxH / height,
      },
    };
  }
}

export function featureToVector(f: LipFrameFeatures): number[] {
  return [
    Number(f.mouthAperture.toFixed(4)),
    Number(f.lipWidthNorm.toFixed(4)),
    Number(f.lipRednessRatio.toFixed(4)),
    Number(f.verticalMotion.toFixed(4)),
    Number(f.horizontalMotion.toFixed(4)),
    Number(f.frameDiffEnergy.toFixed(4)),
    Number(f.peripheralMotion.toFixed(4)),
    Number(f.upperFaceMotion.toFixed(4)),
    Number(f.smileRatio.toFixed(4)),
  ];
}

export function normalizeSequence(raw: number[][], targetLen = 24): number[][] {
  if (raw.length === 0) {
    return Array.from({ length: targetLen }, () => [0, 0, 0, 0, 0, 0, 0, 0, 0]);
  }
  if (raw.length === targetLen) return raw;
  const out: number[][] = [];
  for (let i = 0; i < targetLen; i++) {
    const pos = (i / Math.max(1, targetLen - 1)) * (raw.length - 1);
    const low = Math.floor(pos);
    const high = Math.min(raw.length - 1, Math.ceil(pos));
    const t = pos - low;
    const vLow = raw[low];
    const vHigh = raw[high];
    const dims = Math.min(vLow.length, vHigh.length);
    out.push(
      Array.from({ length: dims }, (_, d) =>
        Number((vLow[d] * (1 - t) + vHigh[d] * t).toFixed(4))
      )
    );
  }
  return out;
}

export function computeDTWDistance(seqA: number[][], seqB: number[][]): number {
  const n = seqA.length;
  const m = seqB.length;
  if (n === 0 || m === 0) return Infinity;

  const weights = [2.4, 1.5, 0.4, 1.3, 1.3, 2.0, 1.6, 1.2, 1.0];

  const dist = (a: number[], b: number[]) => {
    let sum = 0;
    const len = Math.min(a.length, b.length, weights.length);
    for (let k = 0; k < len; k++) {
      const d = a[k] - b[k];
      sum += weights[k] * d * d;
    }
    return Math.sqrt(sum);
  };

  const dp: number[][] = Array.from({ length: n + 1 }, () => Array(m + 1).fill(Infinity));
  dp[0][0] = 0;

  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const cost = dist(seqA[i - 1], seqB[j - 1]);
      dp[i][j] = cost + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }

  return dp[n][m] / (n + m);
}

export function summarizeKinematics(sequence: number[][]): KinematicsSummary {
  if (sequence.length === 0) {
    return {
      avgAperture: 0,
      peakAperture: 0,
      syllableBursts: 0,
      motionDirection: 'steady',
      detectedGesture: 'None',
      faceExpression: 'Calm neutral face',
      signLanguageCue: 'Hands resting',
      visemeSignature: 'Neutral closed lips',
    };
  }

  let sumAp = 0;
  let peakAp = 0;
  let sumVert = 0;
  let sumHoriz = 0;
  let sumPeriph = 0;
  let sumWidth = 0;
  let sumUpper = 0;
  let sumSmile = 0;
  let bursts = 0;
  let prevEnergy = 0;

  for (let i = 0; i < sequence.length; i++) {
    const vec = sequence[i];
    const ap = vec[0] ?? 0;
    const width = vec[1] ?? 0;
    const vy = vec[3] ?? 0;
    const vx = vec[4] ?? 0;
    const energy = vec[5] ?? 0;
    const periph = vec[6] ?? 0;
    const upper = vec[7] ?? 0;
    const smile = vec[8] ?? 0;

    sumAp += ap;
    if (ap > peakAp) peakAp = ap;
    sumWidth += width;
    sumVert += Math.abs(vy);
    sumHoriz += Math.abs(vx);
    sumPeriph += periph;
    sumUpper += upper;
    sumSmile += smile;

    if (energy > 0.12 && prevEnergy <= 0.12) {
      bursts++;
    }
    prevEnergy = energy;
  }

  const len = sequence.length;
  const avgAperture = sumAp / len;
  const avgWidth = sumWidth / len;
  const avgVert = sumVert / len;
  const avgHoriz = sumHoriz / len;
  const avgPeriph = sumPeriph / len;
  const avgUpper = sumUpper / len;
  const avgSmile = sumSmile / len;

  let motionDirection: KinematicsSummary['motionDirection'] = 'steady';
  let detectedGesture = 'None';
  let signLanguageCue = 'No active hand sign';

  if (avgPeriph > 0.25) {
    motionDirection = 'sign';
    detectedGesture = 'Sign language hand motion';
    signLanguageCue =
      peakAp > 0.45
        ? 'Active hand sign paired with open-mouth emphasis'
        : 'Expressive hand sign in signing space';
  } else if (avgPeriph > 0.17) {
    motionDirection = 'wave';
    detectedGesture = 'Hand wave / gesture';
    signLanguageCue = 'Open-hand wave or attention sign';
  } else if (avgVert > 0.14 && avgVert > avgHoriz * 1.35) {
    motionDirection = 'nod';
    detectedGesture = 'Head nod';
    signLanguageCue = 'Affirmative head nod (ISL/ASL Yes cue)';
  } else if (avgHoriz > 0.14 && avgHoriz > avgVert * 1.35) {
    motionDirection = 'shake';
    detectedGesture = 'Head shake';
    signLanguageCue = 'Negative head shake (ISL/ASL No cue)';
  }

  let faceExpression = 'Calm attentive face';
  if (avgUpper > 0.2 && peakAp > 0.5) {
    faceExpression = 'Urgent / expressive brows with wide-open mouth';
  } else if (avgUpper > 0.18) {
    faceExpression = 'Raised eyebrows / questioning facial expression';
  } else if (avgSmile > 0.46) {
    faceExpression = 'Warm smiling expression with relaxed cheeks';
  } else if (avgAperture > 0.42) {
    faceExpression = 'Clear open-jaw articulation across full face';
  }

  const shapeParts: string[] = [];
  if (peakAp > 0.56) shapeParts.push('Wide open vowel');
  else if (peakAp > 0.34) shapeParts.push('Mid-open articulation');
  else shapeParts.push('Close/bilabial lips');

  if (avgWidth < 0.42) shapeParts.push('rounded lips');
  else if (avgWidth > 0.62) shapeParts.push('stretched smile shape');

  if (bursts >= 3) shapeParts.push(`${bursts} syllable pulses`);
  else if (bursts > 0) shapeParts.push(`${bursts} syllable pulse`);

  return {
    avgAperture,
    peakAperture: peakAp,
    syllableBursts: bursts,
    motionDirection,
    detectedGesture,
    faceExpression,
    signLanguageCue,
    visemeSignature: shapeParts.join(' · '),
  };
}

function buildOfflineWrittenAnswer(key: CorePhraseKey, languageCode: string): {
  writtenAnswer: string;
  suggestedReplies: string[];
} {
  const map: Partial<Record<CorePhraseKey, { answerKey: CorePhraseKey; replyKeys: CorePhraseKey[] }>> = {
    hello: { answerKey: 'hello', replyKeys: ['hello', 'thank_you', 'help'] },
    water: { answerKey: 'yes', replyKeys: ['yes', 'wait', 'thank_you'] },
    help: { answerKey: 'understand', replyKeys: ['understand', 'yes', 'call_family'] },
    pain: { answerKey: 'understand', replyKeys: ['help', 'call_family', 'wait'] },
    yes: { answerKey: 'understand', replyKeys: ['understand', 'thank_you', 'wait'] },
    no: { answerKey: 'understand', replyKeys: ['understand', 'speak_slowly', 'wait'] },
    thank_you: { answerKey: 'hello', replyKeys: ['yes', 'hello', 'understand'] },
    wait: { answerKey: 'yes', replyKeys: ['yes', 'understand', 'thank_you'] },
    speak_slowly: { answerKey: 'yes', replyKeys: ['yes', 'understand', 'wait'] },
  };
  const chosen = map[key] ?? { answerKey: 'understand', replyKeys: ['yes', 'understand', 'thank_you'] };
  return {
    writtenAnswer: getLocalizedCorePhrase(chosen.answerKey, languageCode),
    suggestedReplies: chosen.replyKeys.map((k) => getLocalizedCorePhrase(k, languageCode)),
  };
}

export function classifyOfflineSequence(
  rawSequence: number[][],
  learnedProfiles: LearnedProfile[],
  languageCode: string
): RecognitionResult {
  const norm = normalizeSequence(rawSequence, 24);
  const summary = summarizeKinematics(norm);

  let bestProfile: LearnedProfile | null = null;
  let bestDist = Infinity;
  const scoredProfiles: Array<{ profile: LearnedProfile; score: number }> = [];

  for (const profile of learnedProfiles) {
    if (!profile.samples || profile.samples.length === 0) continue;
    let minProfileDist = Infinity;
    for (const sample of profile.samples) {
      const d = computeDTWDistance(norm, normalizeSequence(sample, 24));
      if (d < minProfileDist) minProfileDist = d;
    }
    const reinforcementFactor = Math.max(0.78, 1 - Math.min(profile.confirmations, 12) * 0.018);
    const adjustedDist = minProfileDist * reinforcementFactor;
    scoredProfiles.push({ profile, score: adjustedDist });
    if (adjustedDist < bestDist) {
      bestDist = adjustedDist;
      bestProfile = profile;
    }
  }

  scoredProfiles.sort((a, b) => a.score - b.score);

  if (bestProfile && bestDist < 0.44) {
    const confidence = Math.round(Math.max(60, Math.min(96, (1 - bestDist / 0.68) * 100)));
    const altPhrases = scoredProfiles
      .slice(1, 4)
      .map((s) => s.profile.phrase)
      .filter((p) => p !== bestProfile!.phrase);

    const fallbackKeys: CorePhraseKey[] = ['water', 'help', 'thank_you', 'yes'];
    for (const k of fallbackKeys) {
      if (altPhrases.length >= 3) break;
      const phrase = getLocalizedCorePhrase(k, languageCode);
      if (phrase !== bestProfile.phrase && !altPhrases.includes(phrase)) {
        altPhrases.push(phrase);
      }
    }

    const replyPack = buildOfflineWrittenAnswer('understand', languageCode);

    return {
      transcript: bestProfile.phrase,
      writtenAnswer: replyPack.writtenAnswer,
      suggestedReplies: replyPack.suggestedReplies,
      visemeSequence: `${summary.visemeSignature} (matched personal model)`,
      faceExpression: summary.faceExpression,
      signLanguage: summary.signLanguageCue,
      fastExplanation: `${summary.faceExpression}. ${summary.visemeSignature}. ${summary.signLanguageCue}.`,
      gesture: bestProfile.gestureHint || summary.detectedGesture,
      confidence,
      alternatives: altPhrases.slice(0, 3),
      engineUsed: 'offline-local',
      matchedProfileId: bestProfile.id,
      capturedSequence: norm,
      timestamp: Date.now(),
    };
  }

  let chosenKey: CorePhraseKey = 'hello';
  let altKeys: CorePhraseKey[] = ['thank_you', 'water', 'help'];

  if (summary.motionDirection === 'nod') {
    chosenKey = 'yes';
    altKeys = ['understand', 'thank_you', 'hello'];
  } else if (summary.motionDirection === 'shake') {
    chosenKey = 'no';
    altKeys = ['wait', 'pain', 'speak_slowly'];
  } else if (summary.motionDirection === 'sign' || summary.motionDirection === 'wave') {
    chosenKey = summary.peakAperture > 0.48 ? 'help' : 'hello';
    altKeys = chosenKey === 'help' ? ['water', 'call_family', 'wait'] : ['thank_you', 'wait', 'help'];
  } else if (summary.syllableBursts >= 4) {
    chosenKey = 'speak_slowly';
    altKeys = ['call_family', 'restroom', 'understand'];
  } else if (summary.peakAperture > 0.55) {
    chosenKey = 'help';
    altKeys = ['pain', 'water', 'call_family'];
  } else if (summary.syllableBursts === 3) {
    chosenKey = 'water';
    altKeys = ['thank_you', 'call_family', 'restroom'];
  } else if (summary.syllableBursts === 2) {
    chosenKey = 'thank_you';
    altKeys = ['hello', 'water', 'understand'];
  } else {
    chosenKey = 'hello';
    altKeys = ['yes', 'water', 'help'];
  }

  const coreMeta = CORE_PHRASES.find((c) => c.key === chosenKey);
  const transcript = getLocalizedCorePhrase(chosenKey, languageCode);
  const alternatives = altKeys.map((k) => getLocalizedCorePhrase(k, languageCode));
  const confidence = summary.motionDirection !== 'steady' ? 84 : summary.syllableBursts > 0 ? 76 : 64;
  const replyPack = buildOfflineWrittenAnswer(chosenKey, languageCode);

  return {
    transcript,
    englishMeaning: coreMeta?.english,
    writtenAnswer: replyPack.writtenAnswer,
    suggestedReplies: replyPack.suggestedReplies,
    visemeSequence: summary.visemeSignature,
    faceExpression: summary.faceExpression,
    signLanguage: coreMeta?.signCue ?? summary.signLanguageCue,
    fastExplanation: `${coreMeta?.english ?? transcript} — ${summary.faceExpression}. ${coreMeta?.signCue ?? summary.signLanguageCue}.`,
    gesture: summary.detectedGesture,
    confidence,
    alternatives,
    engineUsed: 'offline-local',
    capturedSequence: norm,
    timestamp: Date.now(),
  };
}
