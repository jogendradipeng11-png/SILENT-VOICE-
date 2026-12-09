import type { SignPoseKey, SignStep, SignSystem, SignTranslationResult } from '../types';

export type HandShape =
  | 'open'
  | 'flat'
  | 'fist'
  | 'cup'
  | 'pinch'
  | 'point'
  | 'phone'
  | 'namaste'
  | 'thumb'
  | 'w_hand'
  | 'h_two'
  | 'f_ok'
  | 'x_hook'
  | 'l_shape'
  | 'claw_5'
  | 'no_snap'
  | 'v_two'
  | 'fingerspell';

export interface Vec2 {
  x: number;
  y: number;
}

export interface SignerRigPose {
  // Normalized coordinates on a virtual 400 x 300 stage
  leftHand: Vec2;
  rightHand: Vec2;
  leftAngle: number; // radians
  rightAngle: number; // radians
  leftShape: HandShape;
  rightShape: HandShape;
  headOffsetX: number;
  headOffsetY: number;
  headTilt: number; // radians
  browLift: number; // -1 furrowed .. 0 neutral .. +1 raised
  eyeOpen: number; // 0 closed .. 1 open
  mouthOpen: number; // 0 closed .. 1 open
  mouthSmile: number; // -1 frown .. 0 neutral .. +1 smile
  accentTone: 'teal' | 'amber';
  trail?: {
    hand: 'left' | 'right' | 'both';
    points: Vec2[];
  };
  questionMark?: boolean;
  fingerspellLetter?: string;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeInOut(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
}

/** Smooth 0..1..0 wave with `cycles` oscillations */
function wave01(phase: number, cycles = 1): number {
  return 0.5 - 0.5 * Math.cos(phase * Math.PI * 2 * cycles);
}

/** Smooth -1..1 sine wave */
function osc(phase: number, cycles = 1): number {
  return Math.sin(phase * Math.PI * 2 * cycles);
}

function baseNeutralPose(): SignerRigPose {
  return {
    leftHand: { x: 132, y: 244 },
    rightHand: { x: 268, y: 244 },
    leftAngle: 0.15,
    rightAngle: -0.15,
    leftShape: 'open',
    rightShape: 'open',
    headOffsetX: 0,
    headOffsetY: 0,
    headTilt: 0,
    browLift: 0.1,
    eyeOpen: 1,
    mouthOpen: 0.12,
    mouthSmile: 0.25,
    accentTone: 'teal',
  };
}

/**
 * Evaluates the exact continuous upper-body + hand + facial grammar pose
 * for any of the 30 SignPoseKey values at animation phase `p` (0..1).
 */
export function evaluatePoseRig(
  pose: SignPoseKey,
  phase: number,
  letters?: string[],
  signSystem: SignSystem = 'ASL'
): SignerRigPose {
  const p = clamp(phase, 0, 1);
  const rig = baseNeutralPose();

  // Natural subtle lip articulation synced to sign cadence
  const lipPulse = 0.15 + 0.32 * Math.abs(Math.sin(p * Math.PI * 2.5));
  rig.mouthOpen = lipPulse;

  // Natural eye blink around phase 0.82
  const blinkDist = Math.abs(p - 0.82);
  if (blinkDist < 0.045) {
    rig.eyeOpen = Math.max(0.08, blinkDist / 0.045);
  }

  switch (pose) {
    case 'namaste': {
      const bow = wave01(p, 1);
      if (signSystem === 'ASL') {
        // HandSpeak ASL Hello: flat B-hand saluting smoothly outward from temple/forehead
        const out = easeInOut(Math.min(1, p * 1.25));
        rig.leftHand = { x: 138, y: 244 };
        rig.rightHand = { x: lerp(228, 294, out), y: lerp(96, 114, out) };
        rig.rightShape = 'flat';
        rig.rightAngle = lerp(-0.32, 0.22, out);
        rig.headTilt = out * 0.05;
        rig.mouthSmile = 0.92;
        rig.browLift = 0.42;
      } else {
        rig.leftHand = { x: 193, y: 198 - bow * 10 };
        rig.rightHand = { x: 207, y: 198 - bow * 10 };
        rig.leftShape = 'namaste';
        rig.rightShape = 'namaste';
        rig.leftAngle = -0.12;
        rig.rightAngle = 0.12;
        rig.headOffsetY = bow * 6;
        rig.headTilt = bow * 0.04;
        rig.mouthSmile = 0.85;
        rig.browLift = 0.35;
      }
      break;
    }

    case 'hello_salute': {
      // HandSpeak ASL Hello: crisp flat B-hand from forehead moving outward-forward
      const out = easeInOut(Math.min(1, p * 1.25));
      rig.leftHand = { x: 138, y: 244 };
      rig.rightHand = { x: lerp(228, 296, out), y: lerp(96, 112, out) };
      rig.rightShape = 'flat';
      rig.rightAngle = lerp(-0.32, 0.24, out);
      rig.headTilt = out * 0.05;
      rig.mouthSmile = 0.92;
      rig.browLift = 0.45;
      rig.trail = {
        hand: 'right',
        points: [
          { x: 228, y: 96 },
          { x: 266, y: 100 },
          { x: 296, y: 112 },
        ],
      };
      break;
    }

    case 'wave': {
      const swing = osc(p, 2);
      rig.leftHand = { x: 136, y: 242 };
      rig.rightHand = { x: 282 + swing * 22, y: 126 - Math.abs(swing) * 8 };
      rig.rightShape = 'open';
      rig.rightAngle = swing * 0.35;
      rig.mouthSmile = 0.9;
      rig.browLift = 0.4;
      rig.headTilt = swing * 0.05;
      rig.trail = {
        hand: 'right',
        points: [
          { x: 260, y: 118 },
          { x: 282, y: 110 },
          { x: 304, y: 120 },
        ],
      };
      break;
    }

    case 'nod_yes': {
      const nod = wave01(p, 2);
      rig.leftHand = { x: 138, y: 244 };
      rig.rightHand = { x: 264, y: 174 + nod * 18 };
      rig.rightShape = 'fist';
      rig.rightAngle = -0.2 + nod * 0.45;
      rig.headOffsetY = nod * 10 - 3;
      rig.mouthSmile = 0.8;
      rig.browLift = 0.25;
      rig.trail = {
        hand: 'right',
        points: [
          { x: 264, y: 162 },
          { x: 264, y: 196 },
        ],
      };
      break;
    }

    case 'shake_no': {
      const shake = osc(p, 2);
      const snap = wave01(p, 2);
      rig.leftHand = { x: 138, y: 244 };
      rig.rightHand = { x: 260 + shake * 12, y: 166 };
      rig.rightShape = signSystem === 'ASL' ? (snap > 0.45 ? 'no_snap' : 'h_two') : 'open';
      rig.rightAngle = shake * 0.25;
      rig.headOffsetX = shake * 10;
      rig.headTilt = -shake * 0.06;
      rig.browLift = -0.55;
      rig.mouthSmile = -0.35;
      rig.accentTone = 'amber';
      rig.trail = {
        hand: 'right',
        points: [
          { x: 246, y: 166 },
          { x: 274, y: 166 },
        ],
      };
      break;
    }

    case 'drink_water': {
      if (signSystem === 'ASL') {
        // HandSpeak ASL Water: W-hand (3 fingers up) tapping chin twice
        const tap = wave01(p, 2);
        rig.leftHand = { x: 138, y: 244 };
        rig.rightHand = { x: lerp(234, 212, tap), y: lerp(146, 134, tap) };
        rig.rightShape = 'w_hand';
        rig.rightAngle = -0.18;
        rig.mouthOpen = 0.22 + tap * 0.28;
        rig.mouthSmile = 0.2;
      } else {
        const lift = wave01(p, 1.5);
        rig.leftHand = { x: 138, y: 244 };
        rig.rightHand = { x: lerp(258, 224, lift), y: lerp(186, 134, lift) };
        rig.rightShape = 'cup';
        rig.rightAngle = lerp(0.05, -0.55, lift);
        rig.headOffsetY = -lift * 3;
        rig.mouthOpen = 0.2 + lift * 0.35;
        rig.mouthSmile = 0.15;
      }
      rig.trail = {
        hand: 'right',
        points: [
          { x: 244, y: 156 },
          { x: 214, y: 134 },
        ],
      };
      break;
    }

    case 'eat_food': {
      const tap = wave01(p, 2);
      rig.leftHand = { x: 140, y: 244 };
      rig.rightHand = { x: lerp(246, 214, tap), y: lerp(176, 132, tap) };
      rig.rightShape = 'pinch';
      rig.rightAngle = -0.35;
      rig.mouthOpen = 0.18 + tap * 0.4;
      rig.mouthSmile = 0.3;
      rig.trail = {
        hand: 'right',
        points: [
          { x: 246, y: 176 },
          { x: 214, y: 132 },
        ],
      };
      break;
    }

    case 'help_lift': {
      const lift = wave01(p, 1.5);
      const y = lerp(224, 174, lift);
      rig.leftHand = { x: 194, y: y + 12 };
      rig.rightHand = { x: 204, y: y - 4 };
      rig.leftShape = 'flat';
      rig.rightShape = 'thumb';
      rig.leftAngle = 0;
      rig.rightAngle = 0;
      rig.browLift = 0.35;
      rig.mouthSmile = 0.2;
      rig.trail = {
        hand: 'both',
        points: [
          { x: 200, y: 228 },
          { x: 200, y: 168 },
        ],
      };
      break;
    }

    case 'thank_you': {
      const out = easeInOut(Math.min(1, p * 1.25));
      rig.leftHand = { x: 138, y: 244 };
      rig.rightHand = { x: lerp(206, 266, out), y: lerp(136, 196, out) };
      rig.rightShape = 'flat';
      rig.rightAngle = lerp(-0.25, 0.3, out);
      rig.headOffsetY = out * 5;
      rig.mouthSmile = 0.92;
      rig.browLift = 0.3;
      rig.trail = {
        hand: 'right',
        points: [
          { x: 206, y: 136 },
          { x: 240, y: 160 },
          { x: 266, y: 196 },
        ],
      };
      break;
    }

    case 'sorry': {
      const ang = p * Math.PI * 4;
      rig.leftHand = { x: 136, y: 244 };
      rig.rightHand = {
        x: 200 + Math.cos(ang) * 18,
        y: 208 + Math.sin(ang) * 16,
      };
      rig.rightShape = 'flat';
      rig.rightAngle = -0.15;
      rig.browLift = -0.25;
      rig.headTilt = 0.08;
      rig.mouthSmile = -0.1;
      rig.trail = {
        hand: 'right',
        points: [
          { x: 182, y: 208 },
          { x: 200, y: 192 },
          { x: 218, y: 208 },
          { x: 200, y: 224 },
        ],
      };
      break;
    }

    case 'pain': {
      const twist = osc(p, 2.5);
      rig.leftHand = { x: 174 + twist * 6, y: 202 + twist * 4 };
      rig.rightHand = { x: 226 - twist * 6, y: 202 - twist * 4 };
      rig.leftShape = 'point';
      rig.rightShape = 'point';
      rig.leftAngle = 1.25 + twist * 0.25;
      rig.rightAngle = -1.25 - twist * 0.25;
      rig.browLift = -0.85;
      rig.mouthSmile = -0.6;
      rig.eyeOpen = 0.72;
      rig.accentTone = 'amber';
      break;
    }

    case 'doctor': {
      const tap = wave01(p, 2);
      rig.leftHand = { x: 174, y: 214 };
      rig.rightHand = { x: 188, y: lerp(188, 206, tap) };
      rig.leftShape = 'flat';
      rig.rightShape = 'point';
      rig.leftAngle = 0.2;
      rig.rightAngle = -0.7;
      rig.browLift = 0.1;
      rig.mouthSmile = 0.15;
      break;
    }

    case 'call_phone': {
      const tilt = wave01(p, 1.5);
      rig.leftHand = { x: 138, y: 244 };
      rig.rightHand = { x: 252 - tilt * 6, y: 120 - tilt * 5 };
      rig.rightShape = 'phone';
      rig.rightAngle = -0.3 + tilt * 0.12;
      rig.headTilt = 0.08;
      rig.browLift = 0.25;
      rig.mouthSmile = 0.45;
      break;
    }

    case 'wait_palm': {
      const wiggle = osc(p, 3);
      rig.leftHand = { x: 144, y: 186 + wiggle * 4 };
      rig.rightHand = { x: 256, y: 186 - wiggle * 4 };
      rig.leftShape = 'open';
      rig.rightShape = 'open';
      rig.leftAngle = -0.15;
      rig.rightAngle = 0.15;
      rig.browLift = 0.35;
      rig.mouthSmile = 0.15;
      break;
    }

    case 'come_here': {
      const beckon = wave01(p, 2);
      rig.leftHand = { x: 138, y: 244 };
      rig.rightHand = { x: lerp(296, 224, beckon), y: lerp(170, 186, beckon) };
      rig.rightShape = 'open';
      rig.rightAngle = lerp(0.45, -0.5, beckon);
      rig.mouthSmile = 0.6;
      rig.browLift = 0.3;
      rig.trail = {
        hand: 'right',
        points: [
          { x: 296, y: 170 },
          { x: 260, y: 162 },
          { x: 224, y: 186 },
        ],
      };
      break;
    }

    case 'go_away': {
      const sweep = easeInOut(Math.min(1, p * 1.25));
      rig.leftHand = { x: 138, y: 244 };
      rig.rightHand = { x: lerp(222, 310, sweep), y: lerp(188, 162, sweep) };
      rig.rightShape = 'point';
      rig.rightAngle = lerp(0.1, 0.9, sweep);
      rig.headOffsetX = sweep * 5;
      rig.trail = {
        hand: 'right',
        points: [
          { x: 222, y: 188 },
          { x: 310, y: 162 },
        ],
      };
      break;
    }

    case 'home':
    case 'family': {
      const pulse = wave01(p, 1);
      if (pose === 'home') {
        rig.leftHand = { x: 186 - pulse * 8, y: 162 + pulse * 8 };
        rig.rightHand = { x: 214 + pulse * 8, y: 162 + pulse * 8 };
        rig.leftShape = 'flat';
        rig.rightShape = 'flat';
        rig.leftAngle = 0.72;
        rig.rightAngle = -0.72;
      } else {
        const ang = easeInOut(p) * Math.PI;
        rig.leftHand = { x: 200 - Math.sin(ang) * 52, y: 196 + Math.cos(ang) * 16 };
        rig.rightHand = { x: 200 + Math.sin(ang) * 52, y: 196 + Math.cos(ang) * 16 };
        rig.leftShape = 'pinch';
        rig.rightShape = 'pinch';
      }
      rig.mouthSmile = 0.75;
      rig.browLift = 0.2;
      break;
    }

    case 'understand': {
      const snap = easeInOut(Math.min(1, p * 1.4));
      rig.leftHand = { x: 138, y: 244 };
      rig.rightHand = { x: 256, y: lerp(108, 86, snap) };
      rig.rightShape = snap > 0.35 ? 'point' : 'fist';
      rig.rightAngle = 0;
      rig.browLift = 0.65 * snap;
      rig.mouthSmile = 0.8;
      rig.headOffsetY = snap * 4;
      rig.trail = {
        hand: 'right',
        points: [
          { x: 256, y: 112 },
          { x: 256, y: 82 },
        ],
      };
      break;
    }

    case 'speak_slowly': {
      const glide = easeInOut(p);
      rig.leftHand = { x: 172, y: 214 };
      rig.rightHand = { x: lerp(188, 224, glide), y: lerp(206, 194, glide) };
      rig.leftShape = 'flat';
      rig.rightShape = 'flat';
      rig.leftAngle = 0.15;
      rig.rightAngle = -0.1;
      rig.browLift = 0.2;
      rig.mouthSmile = 0.3;
      rig.trail = {
        hand: 'right',
        points: [
          { x: 184, y: 206 },
          { x: 226, y: 192 },
        ],
      };
      break;
    }

    case 'question': {
      const sway = osc(p, 2);
      rig.leftHand = { x: 126 + sway * 10, y: 196 - Math.abs(sway) * 6 };
      rig.rightHand = { x: 274 - sway * 10, y: 196 - Math.abs(sway) * 6 };
      rig.leftShape = 'open';
      rig.rightShape = 'open';
      rig.leftAngle = -0.35 + sway * 0.2;
      rig.rightAngle = 0.35 - sway * 0.2;
      rig.browLift = -0.55;
      rig.headOffsetY = 4;
      rig.headTilt = 0.07;
      rig.mouthSmile = 0.0;
      rig.questionMark = true;
      break;
    }

    case 'point_self': {
      const tap = wave01(p, 1.5);
      rig.leftHand = { x: 138, y: 244 };
      rig.rightHand = { x: lerp(228, 200, tap), y: 202 };
      rig.rightShape = 'point';
      rig.rightAngle = -1.45;
      rig.browLift = 0.15;
      rig.mouthSmile = 0.35;
      break;
    }

    case 'point_you': {
      const ext = easeInOut(Math.min(1, p * 1.4));
      rig.leftHand = { x: 138, y: 244 };
      rig.rightHand = { x: lerp(224, 272, ext), y: lerp(206, 186, ext) };
      rig.rightShape = 'point';
      rig.rightAngle = 0.65;
      rig.browLift = 0.25;
      rig.mouthSmile = 0.35;
      rig.trail = {
        hand: 'right',
        points: [
          { x: 224, y: 206 },
          { x: 276, y: 184 },
        ],
      };
      break;
    }

    case 'love_heart': {
      const hug = wave01(p, 1);
      rig.leftHand = { x: 224 - hug * 6, y: 202 };
      rig.rightHand = { x: 176 + hug * 6, y: 202 };
      rig.leftShape = 'fist';
      rig.rightShape = 'fist';
      rig.leftAngle = -0.6;
      rig.rightAngle = 0.6;
      rig.mouthSmile = 0.95;
      rig.browLift = 0.3;
      rig.headTilt = 0.06;
      break;
    }

    case 'good_thumb': {
      const lift = wave01(p, 1.5);
      rig.leftHand = { x: 138, y: 244 };
      rig.rightHand = { x: 268, y: 184 - lift * 18 };
      rig.rightShape = 'thumb';
      rig.rightAngle = -0.05;
      rig.mouthSmile = 0.92;
      rig.browLift = 0.45;
      break;
    }

    case 'money': {
      const tap = wave01(p, 2.5);
      rig.leftHand = { x: 184, y: 214 };
      rig.rightHand = { x: 202, y: lerp(186, 206, tap) };
      rig.leftShape = 'flat';
      rig.rightShape = 'pinch';
      rig.leftAngle = 0.1;
      rig.rightAngle = -0.25;
      break;
    }

    case 'restroom': {
      const shake = osc(p, 3);
      rig.leftHand = { x: 138, y: 244 };
      rig.rightHand = { x: 266 + shake * 10, y: 180 };
      rig.rightShape = 'fist';
      rig.rightAngle = shake * 0.25;
      rig.browLift = 0.4;
      break;
    }

    case 'sleep': {
      const rest = wave01(p, 1);
      rig.leftHand = { x: 140, y: 244 };
      rig.rightHand = { x: 244 - rest * 4, y: 118 + rest * 4 };
      rig.rightShape = 'flat';
      rig.rightAngle = 0.45;
      rig.headTilt = 0.22;
      rig.headOffsetX = 6;
      rig.eyeOpen = 0.08;
      rig.mouthSmile = 0.35;
      rig.mouthOpen = 0.05;
      break;
    }

    case 'please_chest': {
      // HandSpeak Please: flat B-hand rubbing smoothly in a circle on the chest
      const a = p * Math.PI * 2 * 1.5;
      rig.leftHand = { x: 136, y: 244 };
      rig.rightHand = { x: 204 + Math.cos(a) * 16, y: 204 + Math.sin(a) * 13 };
      rig.rightShape = 'flat';
      rig.rightAngle = -0.22;
      rig.browLift = 0.3;
      rig.mouthSmile = 0.65;
      break;
    }

    case 'where_wag': {
      // HandSpeak WH-Question WHERE: raised index 1-hand wagging side-to-side, furrowed brows
      const wag = osc(p, 2.5);
      rig.leftHand = { x: 138, y: 244 };
      rig.rightHand = { x: 266 + wag * 18, y: 162 };
      rig.rightShape = 'point';
      rig.rightAngle = wag * 0.45;
      rig.browLift = -0.68; // WH-question furrowed brows
      rig.headOffsetY = 3;
      rig.headTilt = 0.05;
      rig.mouthSmile = -0.05;
      rig.questionMark = true;
      break;
    }

    case 'what_palms': {
      // HandSpeak WH-Question WHAT: both 5-hands palms up shaking lightly side to side, furrowed brows
      const shake = osc(p, 2);
      rig.leftHand = { x: 154 + shake * 10, y: 202 };
      rig.rightHand = { x: 246 - shake * 10, y: 202 };
      rig.leftShape = 'open';
      rig.rightShape = 'open';
      rig.leftAngle = -0.28 + shake * 0.14;
      rig.rightAngle = 0.28 - shake * 0.14;
      rig.browLift = -0.7; // WH-question furrowed brows
      rig.headOffsetY = 4;
      rig.mouthSmile = -0.08;
      rig.questionMark = true;
      break;
    }

    case 'who_chin': {
      // HandSpeak WH-Question WHO: thumb on chin, index finger bending twice near mouth, furrowed brows
      const bend = wave01(p, 2);
      rig.leftHand = { x: 138, y: 244 };
      rig.rightHand = { x: 214, y: 138 + bend * 4 };
      rig.rightShape = bend > 0.5 ? 'x_hook' : 'l_shape';
      rig.rightAngle = -0.18;
      rig.browLift = -0.65;
      rig.mouthOpen = 0.25;
      rig.headOffsetY = 3;
      rig.questionMark = true;
      break;
    }

    case 'when_circle': {
      // HandSpeak WH-Question WHEN: right index circles around stationary left index tip, furrowed brows
      const a = p * Math.PI * 2;
      rig.leftHand = { x: 184, y: 190 };
      rig.leftShape = 'point';
      rig.leftAngle = 0.1;
      rig.rightHand = { x: 196 + Math.cos(a) * 20, y: 178 + Math.sin(a) * 16 };
      rig.rightShape = 'point';
      rig.rightAngle = -0.25;
      rig.browLift = -0.65;
      rig.headOffsetY = 3;
      rig.questionMark = true;
      break;
    }

    case 'why_forehead': {
      // HandSpeak WH-Question WHY: touch forehead then pull outward into Y-hand, furrowed brows
      const pull = easeInOut(Math.min(1, p * 1.25));
      rig.leftHand = { x: 138, y: 244 };
      rig.rightHand = { x: lerp(218, 266, pull), y: lerp(96, 152, pull) };
      rig.rightShape = pull < 0.35 ? 'flat' : 'phone';
      rig.rightAngle = lerp(-0.25, 0.15, pull);
      rig.browLift = -0.72;
      rig.headOffsetY = 3;
      rig.questionMark = true;
      break;
    }

    case 'how_roll': {
      // HandSpeak WH-Question HOW: curved knuckles together rolling outward into open palms
      const roll = easeInOut(wave01(p, 1));
      rig.leftHand = { x: lerp(188, 170, roll), y: lerp(200, 192, roll) };
      rig.rightHand = { x: lerp(212, 230, roll), y: lerp(200, 192, roll) };
      rig.leftShape = roll < 0.45 ? 'cup' : 'open';
      rig.rightShape = roll < 0.45 ? 'cup' : 'open';
      rig.leftAngle = lerp(0.5, -0.35, roll);
      rig.rightAngle = lerp(-0.5, 0.35, roll);
      rig.browLift = -0.65;
      rig.headOffsetY = 3;
      rig.questionMark = true;
      break;
    }

    case 'name_tap': {
      // HandSpeak NAME: right H-hand (index+middle extended) tapping across left H-hand twice
      const tap = wave01(p, 2);
      rig.leftHand = { x: 184, y: 200 };
      rig.rightHand = { x: 206, y: lerp(182, 198, tap) };
      rig.leftShape = 'h_two';
      rig.rightShape = 'h_two';
      rig.leftAngle = 0.65;
      rig.rightAngle = -0.65;
      rig.browLift = 0.2;
      rig.mouthSmile = 0.35;
      break;
    }

    case 'friend_hook': {
      // HandSpeak FRIEND: hooked X index fingers alternating interlock twice
      const flip = wave01(p, 2);
      rig.leftHand = { x: 188, y: 196 + (flip - 0.5) * 14 };
      rig.rightHand = { x: 212, y: 196 - (flip - 0.5) * 14 };
      rig.leftShape = 'x_hook';
      rig.rightShape = 'x_hook';
      rig.leftAngle = 0.45 - flip * 0.5;
      rig.rightAngle = -0.45 + flip * 0.5;
      rig.mouthSmile = 0.85;
      rig.browLift = 0.35;
      break;
    }

    case 'work_tap': {
      // HandSpeak WORK: dominant S-fist tapping twice on back of non-dominant S-fist wrist
      const tap = wave01(p, 2);
      rig.leftHand = { x: 182, y: 208 };
      rig.rightHand = { x: 202, y: lerp(178, 198, tap) };
      rig.leftShape = 'fist';
      rig.rightShape = 'fist';
      rig.leftAngle = 0.35;
      rig.rightAngle = -0.35;
      rig.browLift = 0.1;
      break;
    }

    case 'school_clap': {
      // HandSpeak SCHOOL: flat B-hands clapping together gently twice
      const clap = wave01(p, 2);
      rig.leftHand = { x: 186, y: 206 };
      rig.rightHand = { x: 214 - clap * 14, y: lerp(178, 200, clap) };
      rig.leftShape = 'flat';
      rig.rightShape = 'flat';
      rig.leftAngle = 0.4;
      rig.rightAngle = -0.4;
      rig.mouthSmile = 0.45;
      break;
    }

    case 'hospital_cross': {
      // HandSpeak HOSPITAL: right H-hand tracing a "+" cross on left upper arm
      const cross = p < 0.5 ? p * 2 : (p - 0.5) * 2;
      rig.leftHand = { x: 138, y: 244 };
      rig.rightHand =
        p < 0.5
          ? { x: 152, y: lerp(164, 196, cross) }
          : { x: lerp(138, 166, cross), y: 180 };
      rig.rightShape = 'h_two';
      rig.rightAngle = -0.55;
      rig.browLift = -0.2;
      rig.accentTone = 'amber';
      break;
    }

    case 'want_pull': {
      // HandSpeak WANT: both claw-5 hands palms up pulling smoothly inward toward body
      const pull = easeInOut(wave01(p, 1));
      rig.leftHand = { x: lerp(152, 174, pull), y: lerp(206, 214, pull) };
      rig.rightHand = { x: lerp(248, 226, pull), y: lerp(206, 214, pull) };
      rig.leftShape = 'claw_5';
      rig.rightShape = 'claw_5';
      rig.leftAngle = -0.15;
      rig.rightAngle = 0.15;
      rig.browLift = 0.25;
      break;
    }

    case 'need_bend': {
      // HandSpeak NEED / MUST: X-hook hand nodding firmly downward twice
      const bend = wave01(p, 2);
      rig.leftHand = { x: 138, y: 244 };
      rig.rightHand = { x: 256, y: lerp(166, 196, bend) };
      rig.rightShape = 'x_hook';
      rig.rightAngle = lerp(-0.15, 0.45, bend);
      rig.browLift = -0.25;
      rig.headOffsetY = bend * 5;
      break;
    }

    case 'like_pull': {
      // HandSpeak LIKE: middle+thumb pulling forward from chest into F/pinch
      const pull = easeInOut(Math.min(1, p * 1.25));
      rig.leftHand = { x: 138, y: 244 };
      rig.rightHand = { x: lerp(204, 242, pull), y: 196 };
      rig.rightShape = pull < 0.4 ? 'open' : 'f_ok';
      rig.rightAngle = -0.1;
      rig.mouthSmile = 0.85;
      rig.browLift = 0.35;
      break;
    }

    case 'more_tap': {
      // HandSpeak MORE: both flat-O pinched hands tapping fingertips together twice
      const tap = wave01(p, 2);
      rig.leftHand = { x: lerp(166, 192, tap), y: 198 };
      rig.rightHand = { x: lerp(234, 208, tap), y: 198 };
      rig.leftShape = 'pinch';
      rig.rightShape = 'pinch';
      rig.leftAngle = 0.45;
      rig.rightAngle = -0.45;
      rig.browLift = 0.3;
      rig.mouthSmile = 0.45;
      break;
    }

    case 'finish_flip': {
      // HandSpeak FINISH / DONE: both 5-hands flipping wrists sharply outward
      const flip = easeInOut(wave01(p, 1.5));
      rig.leftHand = { x: lerp(164, 134, flip), y: 196 };
      rig.rightHand = { x: lerp(236, 266, flip), y: 196 };
      rig.leftShape = 'open';
      rig.rightShape = 'open';
      rig.leftAngle = lerp(0.15, -0.75, flip);
      rig.rightAngle = lerp(-0.15, 0.75, flip);
      rig.mouthOpen = 0.35 * flip;
      rig.browLift = 0.3;
      break;
    }

    case 'mother_chin': {
      // HandSpeak MOTHER: open 5-hand thumb tapping chin twice
      const tap = wave01(p, 2);
      rig.leftHand = { x: 138, y: 244 };
      rig.rightHand = { x: lerp(234, 214, tap), y: 138 };
      rig.rightShape = 'open';
      rig.rightAngle = 0.12;
      rig.mouthSmile = 0.75;
      rig.browLift = 0.3;
      break;
    }

    case 'father_forehead': {
      // HandSpeak FATHER: open 5-hand thumb tapping forehead twice
      const tap = wave01(p, 2);
      rig.leftHand = { x: 138, y: 244 };
      rig.rightHand = { x: lerp(236, 216, tap), y: 98 };
      rig.rightShape = 'open';
      rig.rightAngle = 0.1;
      rig.mouthSmile = 0.7;
      rig.browLift = 0.3;
      break;
    }

    case 'time_watch': {
      const tap = wave01(p, 2);
      rig.leftHand = { x: 176, y: 210 };
      rig.rightHand = { x: 192, y: lerp(182, 202, tap) };
      rig.leftShape = 'fist';
      rig.rightShape = 'x_hook';
      rig.rightAngle = -0.75;
      rig.browLift = 0.35;
      break;
    }

    case 'fingerspell': {
      const list = letters && letters.length > 0 ? letters : ['A'];
      const letterIdx = Math.min(list.length - 1, Math.floor(p * list.length));
      const localPhase = (p * list.length) % 1;
      const localBounce = wave01(localPhase, 1);
      const currentChar = (list[letterIdx] || 'A').toUpperCase();

      // Dynamic HandSpeak letter traces for J (scoop hook) and Z (zigzag)
      let dx = letterIdx % 2 === 0 ? -4 : 4;
      let dy = -localBounce * 8;
      if (currentChar === 'J') {
        dx = -Math.sin(localPhase * Math.PI) * 16;
        dy = Math.sin(localPhase * Math.PI) * 18;
      } else if (currentChar === 'Z') {
        if (localPhase < 0.33) {
          dx = lerp(-12, 12, localPhase / 0.33);
          dy = -10;
        } else if (localPhase < 0.66) {
          dx = lerp(12, -12, (localPhase - 0.33) / 0.33);
          dy = lerp(-10, 12, (localPhase - 0.33) / 0.33);
        } else {
          dx = lerp(-12, 14, (localPhase - 0.66) / 0.34);
          dy = 12;
        }
      }

      rig.leftHand = { x: 144, y: 236 };
      rig.rightHand = { x: 264 + dx, y: 162 + dy };
      rig.rightShape = 'fingerspell';
      rig.rightAngle = currentChar === 'J' ? -0.45 * localPhase : letterIdx % 2 === 0 ? -0.05 : 0.05;
      rig.fingerspellLetter = currentChar;
      rig.browLift = 0.2;
      rig.mouthSmile = 0.25;
      break;
    }

    case 'open_explain':
    default: {
      const spread = wave01(p, 1.5);
      rig.leftHand = { x: 148 - spread * 24, y: 202 - spread * 12 };
      rig.rightHand = { x: 252 + spread * 24, y: 202 - spread * 12 };
      rig.leftShape = 'open';
      rig.rightShape = 'open';
      rig.leftAngle = -0.35 * spread;
      rig.rightAngle = 0.35 * spread;
      rig.browLift = 0.25;
      rig.mouthSmile = 0.4;
      break;
    }
  }

  return rig;
}

export function interpolateRigs(from: SignerRigPose, to: SignerRigPose, t: number): SignerRigPose {
  const e = easeInOut(t);
  return {
    leftHand: {
      x: lerp(from.leftHand.x, to.leftHand.x, e),
      y: lerp(from.leftHand.y, to.leftHand.y, e),
    },
    rightHand: {
      x: lerp(from.rightHand.x, to.rightHand.x, e),
      y: lerp(from.rightHand.y, to.rightHand.y, e),
    },
    leftAngle: lerp(from.leftAngle, to.leftAngle, e),
    rightAngle: lerp(from.rightAngle, to.rightAngle, e),
    leftShape: e < 0.45 ? from.leftShape : to.leftShape,
    rightShape: e < 0.45 ? from.rightShape : to.rightShape,
    headOffsetX: lerp(from.headOffsetX, to.headOffsetX, e),
    headOffsetY: lerp(from.headOffsetY, to.headOffsetY, e),
    headTilt: lerp(from.headTilt, to.headTilt, e),
    browLift: lerp(from.browLift, to.browLift, e),
    eyeOpen: lerp(from.eyeOpen, to.eyeOpen, e),
    mouthOpen: lerp(from.mouthOpen, to.mouthOpen, e),
    mouthSmile: lerp(from.mouthSmile, to.mouthSmile, e),
    accentTone: e < 0.5 ? from.accentTone : to.accentTone,
    trail: e > 0.35 ? to.trail : undefined,
    questionMark: e > 0.4 ? to.questionMark : from.questionMark,
    fingerspellLetter: e > 0.35 ? to.fingerspellLetter : from.fingerspellLetter,
  };
}

/** Simple 2-bone analytical elbow solver so upper-arm + forearm move organically */
function solveElbow(shoulder: Vec2, wrist: Vec2, side: 'left' | 'right'): Vec2 {
  const dx = wrist.x - shoulder.x;
  const dy = wrist.y - shoulder.y;
  const dist = Math.hypot(dx, dy) || 1;
  const l1 = 68;
  const l2 = 66;
  const clamped = Math.min(dist, l1 + l2 - 2);
  const cosAngle = clamp((l1 * l1 + clamped * clamped - l2 * l2) / (2 * l1 * clamped), -1, 1);
  const baseAngle = Math.atan2(dy, dx);
  const bendDir = side === 'left' ? 1 : -1;
  const elbowAngle = baseAngle + bendDir * Math.acos(cosAngle) * 0.72;
  return {
    x: shoulder.x + Math.cos(elbowAngle) * Math.min(l1, dist * 0.62 + 24),
    y: shoulder.y + Math.sin(elbowAngle) * Math.min(l1, dist * 0.62 + 24) + 12,
  };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawHand(
  ctx: CanvasRenderingContext2D,
  pos: Vec2,
  angle: number,
  shape: HandShape,
  side: 'left' | 'right',
  accentColor: string,
  fingerspellLetter?: string
) {
  ctx.save();
  ctx.translate(pos.x, pos.y);
  ctx.rotate(angle);
  const mirror = side === 'left' ? -1 : 1;

  const skinFill = '#F6CBA6';
  const skinShadow = '#E2AE84';
  const outline = '#334155';

  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Soft studio highlight ring behind active signing hand
  ctx.beginPath();
  ctx.arc(0, 0, 21, 0, Math.PI * 2);
  ctx.fillStyle = accentColor === '#F59E0B' ? 'rgba(245, 158, 11, 0.14)' : 'rgba(20, 184, 166, 0.15)';
  ctx.fill();

  switch (shape) {
    case 'fist': {
      drawRoundedRect(ctx, -12, -11, 24, 22, 8);
      ctx.fillStyle = skinFill;
      ctx.fill();
      ctx.strokeStyle = outline;
      ctx.stroke();
      // Knuckle fold lines
      ctx.beginPath();
      ctx.moveTo(-6, -1);
      ctx.lineTo(6, -1);
      ctx.moveTo(-4, 5);
      ctx.lineTo(5, 5);
      ctx.strokeStyle = skinShadow;
      ctx.stroke();
      break;
    }

    case 'thumb': {
      // Fist base + crisp thumbs-up
      drawRoundedRect(ctx, -11, -4, 22, 18, 7);
      ctx.fillStyle = skinFill;
      ctx.fill();
      ctx.strokeStyle = outline;
      ctx.stroke();
      drawRoundedRect(ctx, -4, -22, 9, 20, 4.5);
      ctx.fillStyle = skinFill;
      ctx.fill();
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = 2.2;
      ctx.stroke();
      break;
    }

    case 'point': {
      drawRoundedRect(ctx, -10, -2, 20, 16, 7);
      ctx.fillStyle = skinFill;
      ctx.fill();
      ctx.strokeStyle = outline;
      ctx.stroke();
      // Extended index finger
      drawRoundedRect(ctx, -3.5, -24, 7, 24, 3.5);
      ctx.fillStyle = skinFill;
      ctx.fill();
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = 2.2;
      ctx.stroke();
      break;
    }

    case 'cup': {
      ctx.beginPath();
      ctx.arc(0, 0, 14, -Math.PI * 0.72, Math.PI * 0.72, mirror > 0);
      ctx.lineWidth = 7;
      ctx.strokeStyle = skinFill;
      ctx.stroke();
      ctx.lineWidth = 2;
      ctx.strokeStyle = accentColor;
      ctx.stroke();
      break;
    }

    case 'pinch': {
      ctx.beginPath();
      ctx.moveTo(0, -18);
      ctx.quadraticCurveTo(13, -4, 9, 12);
      ctx.quadraticCurveTo(0, 16, -9, 12);
      ctx.quadraticCurveTo(-13, -4, 0, -18);
      ctx.fillStyle = skinFill;
      ctx.fill();
      ctx.strokeStyle = accentColor;
      ctx.stroke();
      break;
    }

    case 'phone': {
      drawRoundedRect(ctx, -9, -8, 18, 16, 6);
      ctx.fillStyle = skinFill;
      ctx.fill();
      ctx.strokeStyle = outline;
      ctx.stroke();
      // Thumb up-left & pinky down-right
      ctx.beginPath();
      ctx.moveTo(-6, -6);
      ctx.lineTo(-18, -17);
      ctx.moveTo(6, 6);
      ctx.lineTo(18, 16);
      ctx.lineWidth = 5;
      ctx.strokeStyle = skinFill;
      ctx.stroke();
      ctx.lineWidth = 2;
      ctx.strokeStyle = accentColor;
      ctx.stroke();
      break;
    }

    case 'namaste': {
      ctx.beginPath();
      ctx.moveTo(0, -22);
      ctx.lineTo(9 * mirror, 6);
      ctx.lineTo(0, 14);
      ctx.closePath();
      ctx.fillStyle = skinFill;
      ctx.fill();
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = 2.2;
      ctx.stroke();
      break;
    }

    case 'flat': {
      drawRoundedRect(ctx, -11, -18, 22, 32, 8);
      ctx.fillStyle = skinFill;
      ctx.fill();
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = 2;
      ctx.stroke();
      // Subtle finger separation lines
      ctx.beginPath();
      ctx.moveTo(-4, -17);
      ctx.lineTo(-4, -4);
      ctx.moveTo(3, -17);
      ctx.lineTo(3, -4);
      ctx.strokeStyle = skinShadow;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      break;
    }

    case 'fingerspell': {
      drawRoundedRect(ctx, -18, -18, 36, 36, 10);
      ctx.fillStyle = '#0F766E';
      ctx.fill();
      ctx.strokeStyle = '#5EEAD4';
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 18px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText((fingerspellLetter || 'A').slice(0, 2), 0, 1);
      break;
    }

    case 'open':
    default: {
      // Palm
      drawRoundedRect(ctx, -10, -4, 20, 18, 7);
      ctx.fillStyle = skinFill;
      ctx.fill();
      ctx.strokeStyle = outline;
      ctx.stroke();
      // 4 fingers fanned
      const fingerAngles = [-0.36, -0.12, 0.12, 0.36];
      for (const fa of fingerAngles) {
        ctx.save();
        ctx.translate(0, -3);
        ctx.rotate(fa);
        drawRoundedRect(ctx, -2.6, -18, 5.2, 16, 2.6);
        ctx.fillStyle = skinFill;
        ctx.fill();
        ctx.strokeStyle = outline;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();
      }
      // Thumb
      ctx.save();
      ctx.translate(-9 * mirror, 4);
      ctx.rotate(-0.85 * mirror);
      drawRoundedRect(ctx, -2.5, -13, 5, 13, 2.5);
      ctx.fillStyle = skinFill;
      ctx.fill();
      ctx.strokeStyle = outline;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
      break;
    }
  }

  ctx.restore();
}

export interface RenderFrameOptions {
  translation: SignTranslationResult;
  stepIndex: number;
  /** 0..1 progress within the active step */
  stepPhase: number;
  /** 0..1 overall progress across the whole sentence */
  overallProgress: number;
  /** Previous step for smooth cross-step transition */
  previousStep?: SignStep;
  /** When true, show compact cinema caption bar inside canvas (used for exported video & live stage) */
  showOverlayHud?: boolean;
}

/**
 * Renders one crisp 60 FPS studio frame of the AI Sign Language Video Performer.
 */
export function renderSignerFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opts: RenderFrameOptions
): void {
  const { translation, stepIndex, stepPhase, overallProgress, previousStep, showOverlayHud = true } = opts;
  const steps = translation.steps;
  const activeStep: SignStep = steps[Math.min(stepIndex, Math.max(0, steps.length - 1))] ?? {
    gloss: translation.originalSentence.toUpperCase() || 'HELLO',
    spokenWord: translation.originalSentence,
    pose: 'open_explain',
    handMotion: 'Show clear open hand gesture.',
    facialCue: 'Friendly attentive eye contact',
  };

  // Cross-step smooth interpolation during the first 18% of each sign
  let rig = evaluatePoseRig(activeStep.pose, stepPhase, activeStep.fingerspellLetters, translation.signSystem);
  if (previousStep && stepPhase < 0.18) {
    const prevEndRig = evaluatePoseRig(
      previousStep.pose,
      0.98,
      previousStep.fingerspellLetters,
      translation.signSystem
    );
    rig = interpolateRigs(prevEndRig, rig, stepPhase / 0.18);
  }

  const accent = rig.accentTone === 'amber' ? '#F59E0B' : '#14B8A6';

  ctx.save();
  // Studio dark-teal slate gradient backdrop (maximizes hand & face contrast in all lighting)
  const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
  bgGrad.addColorStop(0, '#0F172A');
  bgGrad.addColorStop(0.65, '#112233');
  bgGrad.addColorStop(1, '#0B1320');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // Soft studio spotlight halo behind signer
  const halo = ctx.createRadialGradient(
    width * 0.5,
    height * 0.42,
    width * 0.05,
    width * 0.5,
    height * 0.42,
    width * 0.48
  );
  halo.addColorStop(0, 'rgba(20, 184, 166, 0.16)');
  halo.addColorStop(1, 'rgba(15, 23, 42, 0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, width, height);

  // Scale virtual 400x300 signer coordinate space cleanly into canvas
  const scale = Math.min(width / 400, (height - (showOverlayHud ? 44 : 0)) / 300);
  const offsetX = (width - 400 * scale) / 2;
  const offsetY = (height - (showOverlayHud ? 44 : 0) - 300 * scale) / 2;

  ctx.save();
  ctx.translate(offsetX, offsetY);
  ctx.scale(scale, scale);

  // 1) Torso & Shoulders
  const leftShoulder: Vec2 = { x: 146, y: 174 };
  const rightShoulder: Vec2 = { x: 254, y: 174 };

  const shirtGrad = ctx.createLinearGradient(120, 165, 280, 290);
  shirtGrad.addColorStop(0, '#134E4A');
  shirtGrad.addColorStop(1, '#0F3636');
  ctx.beginPath();
  ctx.moveTo(108, 296);
  ctx.quadraticCurveTo(116, 178, 156, 168);
  ctx.lineTo(244, 168);
  ctx.quadraticCurveTo(284, 178, 292, 296);
  ctx.closePath();
  ctx.fillStyle = shirtGrad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(94, 234, 212, 0.25)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Collar V accent
  ctx.beginPath();
  ctx.moveTo(180, 168);
  ctx.lineTo(200, 192);
  ctx.lineTo(220, 168);
  ctx.strokeStyle = 'rgba(204, 251, 241, 0.35)';
  ctx.lineWidth = 2.4;
  ctx.stroke();

  // 2) Neck & Head (with head nod, turn, and tilt)
  ctx.save();
  ctx.translate(200 + rig.headOffsetX, 118 + rig.headOffsetY);
  ctx.rotate(rig.headTilt);

  // Neck
  drawRoundedRect(ctx, -14, 26, 28, 34, 10);
  ctx.fillStyle = '#E6B78F';
  ctx.fill();

  // Ears
  ctx.beginPath();
  ctx.ellipse(-36, 0, 7, 11, 0, 0, Math.PI * 2);
  ctx.ellipse(36, 0, 7, 11, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#E6B78F';
  ctx.fill();

  // Hair back volume
  ctx.beginPath();
  ctx.ellipse(0, -16, 40, 38, 0, Math.PI, Math.PI * 2);
  ctx.fillStyle = '#1E293B';
  ctx.fill();

  // Face oval
  ctx.beginPath();
  ctx.ellipse(0, 0, 36, 43, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#F6CBA6';
  ctx.fill();
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.28)';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  // Hair front sweep
  ctx.beginPath();
  ctx.moveTo(-36, -8);
  ctx.quadraticCurveTo(-34, -46, 0, -47);
  ctx.quadraticCurveTo(35, -46, 36, -8);
  ctx.quadraticCurveTo(20, -26, -4, -24);
  ctx.quadraticCurveTo(-24, -22, -36, -8);
  ctx.fillStyle = '#1E293B';
  ctx.fill();

  // Expressive Eyebrows (crucial for ISL/ASL facial grammar)
  const browY = -14 - rig.browLift * 4;
  const innerOffset = rig.browLift < 0 ? -rig.browLift * 5 : 0;
  ctx.strokeStyle = '#1E293B';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  // Left eyebrow
  ctx.beginPath();
  ctx.moveTo(-24, browY + 1);
  ctx.quadraticCurveTo(-15, browY - 4, -6, browY + innerOffset);
  ctx.stroke();
  // Right eyebrow
  ctx.beginPath();
  ctx.moveTo(24, browY + 1);
  ctx.quadraticCurveTo(15, browY - 4, 6, browY + innerOffset);
  ctx.stroke();

  // Eyes (with smooth blink)
  if (rig.eyeOpen <= 0.2) {
    ctx.beginPath();
    ctx.moveTo(-20, -2);
    ctx.quadraticCurveTo(-14, 3, -8, -2);
    ctx.moveTo(8, -2);
    ctx.quadraticCurveTo(14, 3, 20, -2);
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 2.4;
    ctx.stroke();
  } else {
    const eyeH = 4.2 * rig.eyeOpen;
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.ellipse(-14, -2, 6, eyeH + 1.2, 0, 0, Math.PI * 2);
    ctx.ellipse(14, -2, 6, eyeH + 1.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0F172A';
    ctx.beginPath();
    ctx.ellipse(-14, -2, 3.2, Math.max(1.5, eyeH * 0.85), 0, 0, Math.PI * 2);
    ctx.ellipse(14, -2, 3.2, Math.max(1.5, eyeH * 0.85), 0, 0, Math.PI * 2);
    ctx.fill();
    // Crisp eye catchlights
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(-12.8, -3.2, 1.1, 0, Math.PI * 2);
    ctx.arc(15.2, -3.2, 1.1, 0, Math.PI * 2);
    ctx.fill();
  }

  // Subtle nose bridge
  ctx.beginPath();
  ctx.moveTo(0, 1);
  ctx.lineTo(-2, 10);
  ctx.lineTo(3, 11);
  ctx.strokeStyle = 'rgba(180, 120, 82, 0.55)';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Animated Lip-Sync Mouth
  const mouthY = 21;
  const smileCurve = rig.mouthSmile * 8;
  const openDepth = rig.mouthOpen * 9;
  ctx.beginPath();
  ctx.moveTo(-12, mouthY);
  ctx.quadraticCurveTo(0, mouthY + smileCurve * 0.5 - openDepth * 0.35, 12, mouthY);
  if (openDepth > 1.8) {
    ctx.quadraticCurveTo(0, mouthY + smileCurve + openDepth, -12, mouthY);
    ctx.fillStyle = '#7F1D1D';
    ctx.fill();
  }
  ctx.strokeStyle = '#9A3412';
  ctx.lineWidth = 2.4;
  ctx.stroke();

  ctx.restore();

  // 3) Motion Arc Trail (visual cue showing direction of sign action)
  if (rig.trail && rig.trail.points.length >= 2) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(rig.trail.points[0].x, rig.trail.points[0].y);
    for (let i = 1; i < rig.trail.points.length; i++) {
      ctx.lineTo(rig.trail.points[i].x, rig.trail.points[i].y);
    }
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = accent === '#F59E0B' ? 'rgba(251, 191, 36, 0.65)' : 'rgba(94, 234, 212, 0.65)';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();
  }

  // Optional floating Question marker
  if (rig.questionMark) {
    ctx.save();
    ctx.fillStyle = '#5EEAD4';
    ctx.font = '700 32px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('?', 314, 92 + Math.sin(stepPhase * Math.PI * 2) * 4);
    ctx.restore();
  }

  // 4) Articulated Left & Right Arms (2-bone IK shoulder -> elbow -> wrist)
  const leftElbow = solveElbow(leftShoulder, rig.leftHand, 'left');
  const rightElbow = solveElbow(rightShoulder, rig.rightHand, 'right');

  const drawArm = (shoulder: Vec2, elbow: Vec2, wrist: Vec2) => {
    // Upper sleeve
    ctx.beginPath();
    ctx.moveTo(shoulder.x, shoulder.y);
    ctx.lineTo(elbow.x, elbow.y);
    ctx.strokeStyle = '#0F766E';
    ctx.lineWidth = 22;
    ctx.lineCap = 'round';
    ctx.stroke();

    // Forearm
    ctx.beginPath();
    ctx.moveTo(elbow.x, elbow.y);
    ctx.lineTo(wrist.x, wrist.y);
    ctx.strokeStyle = '#E9BE96';
    ctx.lineWidth = 15;
    ctx.lineCap = 'round';
    ctx.stroke();

    // Subtle sleeve cuff accent
    ctx.beginPath();
    ctx.arc(elbow.x, elbow.y, 10, 0, Math.PI * 2);
    ctx.fillStyle = '#115E59';
    ctx.fill();
  };

  drawArm(leftShoulder, leftElbow, rig.leftHand);
  drawArm(rightShoulder, rightElbow, rig.rightHand);

  // 5) Detailed Hands
  drawHand(ctx, rig.leftHand, rig.leftAngle, rig.leftShape, 'left', accent);
  drawHand(ctx, rig.rightHand, rig.rightAngle, rig.rightShape, 'right', accent, rig.fingerspellLetter);

  ctx.restore();

  // 6) Clean Cinematic HUD Overlay (visible in live player + baked into exported video)
  if (showOverlayHud) {
    // Top subtle info line (no cluttered pill boxes)
    ctx.fillStyle = 'rgba(241, 245, 249, 0.82)';
    ctx.font = '600 12px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`${translation.signSystem} AI SIGN ACTION`, 16, 24);

    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(148, 163, 184, 0.9)';
    ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(`${stepIndex + 1} / ${Math.max(1, steps.length)}`, width - 16, 24);

    // Bottom subtitle strip
    const barH = 54;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fillRect(0, height - barH, width, barH);

    // Gloss title
    ctx.textAlign = 'left';
    ctx.fillStyle = '#5EEAD4';
    ctx.font = '700 16px system-ui, -apple-system, sans-serif';
    ctx.fillText(activeStep.gloss.slice(0, 32), 16, height - 30);

    // Spoken word / sentence subtitle
    ctx.fillStyle = 'rgba(226, 232, 240, 0.9)';
    ctx.font = '500 12px system-ui, -apple-system, sans-serif';
    const sub = activeStep.spokenWord
      ? `“${activeStep.spokenWord}” · ${translation.originalSentence}`
      : translation.originalSentence;
    const clippedSub = sub.length > 52 ? `${sub.slice(0, 51)}…` : sub;
    ctx.fillText(clippedSub, 16, height - 12);

    // Continuous progress hairline at very bottom
    ctx.fillStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.fillRect(0, height - 3, width, 3);
    ctx.fillStyle = '#14B8A6';
    ctx.fillRect(0, height - 3, width * clamp(overallProgress, 0, 1), 3);
  }

  ctx.restore();
}

export interface ExportedSignVideo {
  blob: Blob;
  mimeType: string;
  extension: string;
  filename: string;
}

/**
 * Renders the complete AI Sign Language sentence animation into a real shareable
 * video file (.webm / .mp4) entirely on-device (100% free & works offline)
 * so it can be downloaded or shared straight to WhatsApp.
 */
export async function exportSignActionVideo(
  translation: SignTranslationResult,
  stepDurationMs = 1500
): Promise<ExportedSignVideo> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Video recording export is not supported in this browser.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 480;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to initialize video rendering canvas.');
  }

  const captureCanvas = canvas as HTMLCanvasElement & {
    captureStream?: (fps?: number) => MediaStream;
  };
  if (typeof captureCanvas.captureStream !== 'function') {
    throw new Error('Canvas video stream capture is not supported in this browser.');
  }

  const mimeCandidates = [
    'video/mp4;codecs=avc1.42E01E',
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  const selectedMime =
    mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';

  const stream = captureCanvas.captureStream(30);
  const recorder = selectedMime
    ? new MediaRecorder(stream, { mimeType: selectedMime, videoBitsPerSecond: 1_800_000 })
    : new MediaRecorder(stream);

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const stopped = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const finalMime = recorder.mimeType || selectedMime || 'video/webm';
      resolve(new Blob(chunks, { type: finalMime }));
    };
    recorder.onerror = () => {
      stream.getTracks().forEach((t) => t.stop());
      reject(new Error('Failed to encode sign language video.'));
    };
  });

  const steps = translation.steps.length > 0 ? translation.steps : [
    {
      gloss: translation.originalSentence.toUpperCase() || 'HELLO',
      spokenWord: translation.originalSentence,
      pose: 'open_explain' as SignPoseKey,
      handMotion: 'Open hand gesture',
      facialCue: 'Warm attentive expression',
    },
  ];

  const totalDurationMs = steps.length * stepDurationMs + 450; // brief clean outro hold
  recorder.start(100);

  const startTs = performance.now();

  await new Promise<void>((resolve) => {
    const tick = () => {
      const elapsed = performance.now() - startTs;
      const clampedElapsed = Math.min(elapsed, totalDurationMs);
      const sequenceElapsed = Math.min(clampedElapsed, steps.length * stepDurationMs - 1);
      const stepIndex = Math.min(steps.length - 1, Math.floor(sequenceElapsed / stepDurationMs));
      const stepPhase = (sequenceElapsed - stepIndex * stepDurationMs) / stepDurationMs;
      const overallProgress = clampedElapsed / totalDurationMs;

      renderSignerFrame(ctx, canvas.width, canvas.height, {
        translation,
        stepIndex,
        stepPhase: clamp(stepPhase, 0, 1),
        overallProgress,
        previousStep: stepIndex > 0 ? steps[stepIndex - 1] : undefined,
        showOverlayHud: true,
      });

      if (elapsed < totalDurationMs) {
        requestAnimationFrame(tick);
      } else {
        resolve();
      }
    };
    requestAnimationFrame(tick);
  });

  if (recorder.state !== 'inactive') {
    recorder.stop();
  }

  const blob = await stopped;
  const finalMime = blob.type || selectedMime || 'video/webm';
  const extension = finalMime.includes('mp4') ? 'mp4' : 'webm';
  const slug = translation.originalSentence
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24) || 'sign-action';

  return {
    blob,
    mimeType: finalMime,
    extension,
    filename: `silentvoice-${translation.signSystem.toLowerCase()}-${slug}.${extension}`,
  };
}
