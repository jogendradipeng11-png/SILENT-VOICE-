import type {
  KinematicsSummary,
  LearnedProfile,
  LipFrameFeatures,
  RecognitionResult,
} from '../types';
import { CORE_PHRASES, getLocalizedCorePhrase, type CorePhraseKey } from './languages';

/**
 * 100% On-Device, Zero-Network Lip Movement & Gesture Vision Engine.
 * Runs directly on HTML5 Canvas pixel buffers in volatile RAM without storing images.
 */
export class OfflineLipVisionEngine {
  private prevGray: Float32Array | null = null;
  private prevCentroidX = 0.5;
  private prevCentroidY = 0.5;
  private readonly sampleW = 120;
  private readonly sampleH = 90;

  reset(): void {
    this.prevGray = null;
    this.prevCentroidX = 0.5;
    this.prevCentroidY = 0.5;
  }

  /**
   * Analyze a single video frame drawn onto an offscreen canvas (120x90).
   */
  analyzeFrame(imageData: ImageData): LipFrameFeatures {
    const { data, width, height } = imageData;
    const totalPixels = width * height;
    const gray = new Float32Array(totalPixels);

    // Mouth Region of Interest (central-lower face band where user aligns mouth)
    const roiX0 = Math.floor(width * 0.25);
    const roiX1 = Math.floor(width * 0.75);
    const roiY0 = Math.floor(height * 0.36);
    const roiY1 = Math.floor(height * 0.80);

    let lipPixelCount = 0;
    let sumLipX = 0;
    let sumLipY = 0;
    let minLipX = roiX1;
    let maxLipX = roiX0;
    let minLipY = roiY1;
    let maxLipY = roiY0;
    let rednessAccum = 0;
    let darkCavityCount = 0;
    let roiPixelCount = 0;

    let roiDiffAccum = 0;
    let peripheralDiffAccum = 0;
    let peripheralCount = 0;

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

        const inRoi = x >= roiX0 && x < roiX1 && y >= roiY0 && y < roiY1;
        if (inRoi) {
          roiPixelCount++;
          roiDiffAccum += diff;

          // Lip chromaticity heuristic: reddish chroma (R > G and R > B) in normalized YCbCr / RGB space
          const sumRgb = r + g + b + 1;
          const rNorm = r / sumRgb;
          const gNorm = g / sumRgb;
          const redDom = r - Math.max(g, b);

          if (r > 65 && rNorm > 0.39 && redDom > 14 && gNorm < 0.34) {
            lipPixelCount++;
            sumLipX += x;
            sumLipY += y;
            rednessAccum += rNorm;
            if (x < minLipX) minLipX = x;
            if (x > maxLipX) maxLipX = x;
            if (y < minLipY) minLipY = y;
            if (y > maxLipY) maxLipY = y;
          }

          // Inner oral cavity tends to be darker than surrounding lips/skin
          if (lum < 68) {
            darkCavityCount++;
          }
        } else {
          peripheralCount++;
          peripheralDiffAccum += diff;
        }
      }
    }

    const centroidX = lipPixelCount > 8 ? sumLipX / lipPixelCount / width : this.prevCentroidX;
    const centroidY = lipPixelCount > 8 ? sumLipY / lipPixelCount / height : this.prevCentroidY;

    const horizontalMotion = Math.max(-1, Math.min(1, (centroidX - this.prevCentroidX) * 18));
    const verticalMotion = Math.max(-1, Math.min(1, (centroidY - this.prevCentroidY) * 18));

    this.prevCentroidX = centroidX;
    this.prevCentroidY = centroidY;
    this.prevGray = gray;

    const boxW = lipPixelCount > 8 ? Math.max(12, maxLipX - minLipX) : (roiX1 - roiX0) * 0.55;
    const boxH = lipPixelCount > 8 ? Math.max(8, maxLipY - minLipY) : (roiY1 - roiY0) * 0.35;
    const boxX = lipPixelCount > 8 ? minLipX : roiX0 + (roiX1 - roiX0) * 0.225;
    const boxY = lipPixelCount > 8 ? minLipY : roiY0 + (roiY1 - roiY0) * 0.32;

    const cavityRatio = Math.min(1, (darkCavityCount / Math.max(1, roiPixelCount)) * 3.8);
    const boxAspect = Math.min(1, boxH / Math.max(1, boxW));
    const mouthAperture = Math.max(0, Math.min(1, cavityRatio * 0.55 + boxAspect * 0.45));
    const lipWidthNorm = Math.max(0, Math.min(1, boxW / (roiX1 - roiX0)));
    const lipRednessRatio = lipPixelCount > 0 ? Math.min(1, rednessAccum / lipPixelCount) : 0.33;
    const frameDiffEnergy = Math.min(1, (roiDiffAccum / Math.max(1, roiPixelCount)) * 9.5);
    const peripheralMotion = Math.min(1, (peripheralDiffAccum / Math.max(1, peripheralCount)) * 8.5);

    return {
      mouthAperture,
      lipWidthNorm,
      lipRednessRatio,
      verticalMotion,
      horizontalMotion,
      frameDiffEnergy,
      peripheralMotion,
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
  ];
}

/**
 * Resample any variable-length recorded frame sequence to a fixed 24-frame normalized tensor
 * so Dynamic Time Warping (DTW) comparisons are fast and invariant to FPS.
 */
export function normalizeSequence(raw: number[][], targetLen = 24): number[][] {
  if (raw.length === 0) {
    return Array.from({ length: targetLen }, () => [0, 0, 0, 0, 0, 0, 0]);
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
    out.push(vLow.map((val, d) => Number((val * (1 - t) + vHigh[d] * t).toFixed(4))));
  }
  return out;
}

/**
 * Weighted Dynamic Time Warping (DTW) distance between two kinematic lip/gesture sequences.
 * Lower distance = closer lip-movement match.
 */
export function computeDTWDistance(seqA: number[][], seqB: number[][]): number {
  const n = seqA.length;
  const m = seqB.length;
  if (n === 0 || m === 0) return Infinity;

  // Feature weights: mouth aperture & frame velocity carry highest speech signal
  const weights = [2.4, 1.5, 0.4, 1.3, 1.3, 2.0, 1.4];

  const dist = (a: number[], b: number[]) => {
    let sum = 0;
    for (let k = 0; k < Math.min(a.length, b.length); k++) {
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
      visemeSignature: 'Neutral closed lips',
    };
  }

  let sumAp = 0;
  let peakAp = 0;
  let sumVert = 0;
  let sumHoriz = 0;
  let sumPeriph = 0;
  let sumWidth = 0;
  let bursts = 0;
  let prevEnergy = 0;

  for (let i = 0; i < sequence.length; i++) {
    const [ap, width, , vy, vx, energy, periph] = sequence[i];
    sumAp += ap;
    if (ap > peakAp) peakAp = ap;
    sumWidth += width;
    sumVert += Math.abs(vy);
    sumHoriz += Math.abs(vx);
    sumPeriph += periph;

    if (energy > 0.16 && prevEnergy <= 0.16) {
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

  let motionDirection: KinematicsSummary['motionDirection'] = 'steady';
  let detectedGesture = 'None';

  if (avgPeriph > 0.22) {
    motionDirection = 'wave';
    detectedGesture = 'Hand gesture detected';
  } else if (avgVert > 0.14 && avgVert > avgHoriz * 1.35) {
    motionDirection = 'nod';
    detectedGesture = 'Head nod';
  } else if (avgHoriz > 0.14 && avgHoriz > avgVert * 1.35) {
    motionDirection = 'shake';
    detectedGesture = 'Head shake';
  }

  const shapeParts: string[] = [];
  if (peakAp > 0.58) shapeParts.push('Wide open vowel');
  else if (peakAp > 0.36) shapeParts.push('Mid-open articulation');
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
    visemeSignature: shapeParts.join(' · '),
  };
}

/**
 * Offline classification combining:
 * 1) Personalized DTW matching against user-trained LearnedProfile sequences (adaptive learning!)
 * 2) Built-in kinematic viseme & gesture classifier mapped to the selected world language.
 */
export function classifyOfflineSequence(
  rawSequence: number[][],
  learnedProfiles: LearnedProfile[],
  languageCode: string
): RecognitionResult {
  const norm = normalizeSequence(rawSequence, 24);
  const summary = summarizeKinematics(norm);

  // Step 1: Compare against personally trained profiles using DTW + confirmation boost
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
    // Slight reinforcement boost for phrases the user has frequently confirmed
    const reinforcementFactor = Math.max(0.78, 1 - Math.min(profile.confirmations, 12) * 0.018);
    const adjustedDist = minProfileDist * reinforcementFactor;
    scoredProfiles.push({ profile, score: adjustedDist });
    if (adjustedDist < bestDist) {
      bestDist = adjustedDist;
      bestProfile = profile;
    }
  }

  scoredProfiles.sort((a, b) => a.score - b.score);

  // Threshold for accepting a personally trained DTW match
  if (bestProfile && bestDist < 0.42) {
    const confidence = Math.round(Math.max(58, Math.min(96, (1 - bestDist / 0.65) * 100)));
    const altPhrases = scoredProfiles
      .slice(1, 4)
      .map((s) => s.profile.phrase)
      .filter((p) => p !== bestProfile!.phrase);

    // Fill alternatives with localized core phrases if fewer than 3
    const fallbackKeys: CorePhraseKey[] = ['water', 'help', 'thank_you', 'yes'];
    for (const k of fallbackKeys) {
      if (altPhrases.length >= 3) break;
      const phrase = getLocalizedCorePhrase(k, languageCode);
      if (phrase !== bestProfile.phrase && !altPhrases.includes(phrase)) {
        altPhrases.push(phrase);
      }
    }

    return {
      transcript: bestProfile.phrase,
      visemeSequence: `${summary.visemeSignature} (matched personal model)`,
      gesture: bestProfile.gestureHint || summary.detectedGesture,
      confidence,
      alternatives: altPhrases.slice(0, 3),
      engineUsed: 'offline-local',
      matchedProfileId: bestProfile.id,
      capturedSequence: norm,
      timestamp: Date.now(),
    };
  }

  // Step 2: Built-in kinematic + gesture heuristic across world languages
  let chosenKey: CorePhraseKey = 'hello';
  let altKeys: CorePhraseKey[] = ['thank_you', 'water', 'help'];

  if (summary.motionDirection === 'nod') {
    chosenKey = 'yes';
    altKeys = ['understand', 'thank_you', 'hello'];
  } else if (summary.motionDirection === 'shake') {
    chosenKey = 'no';
    altKeys = ['wait', 'pain', 'speak_slowly'];
  } else if (summary.motionDirection === 'wave') {
    chosenKey = summary.peakAperture > 0.5 ? 'help' : 'hello';
    altKeys = chosenKey === 'help' ? ['wait', 'call_family', 'hello'] : ['wait', 'thank_you', 'help'];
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
    chosenKey = 'wait';
    altKeys = ['yes', 'no', 'hello'];
  }

  const coreMeta = CORE_PHRASES.find((c) => c.key === chosenKey);
  const transcript = getLocalizedCorePhrase(chosenKey, languageCode);
  const alternatives = altKeys.map((k) => getLocalizedCorePhrase(k, languageCode));
  const confidence = summary.motionDirection !== 'steady' ? 82 : summary.syllableBursts > 0 ? 71 : 58;

  return {
    transcript,
    englishMeaning: coreMeta?.english,
    visemeSequence: summary.visemeSignature,
    gesture: summary.detectedGesture,
    confidence,
    alternatives,
    engineUsed: 'offline-local',
    capturedSequence: norm,
    timestamp: Date.now(),
  };
}
