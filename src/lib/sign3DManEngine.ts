import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { Avatar3DProfile, SignPoseKey, SignStep, SignSystem, SignTranslationResult } from '../types';
import { evaluatePoseRig, interpolateRigs, type HandShape, type SignerRigPose } from './signActionAnimator';

export type CameraPreset3D = 'front' | 'closeup' | 'angle';

// Pre-allocated module-scope math helpers (zero GC allocations inside render loop)
const _vShoulder = new THREE.Vector3();
const _vTarget = new THREE.Vector3();
const _vElbow = new THREE.Vector3();
const _vDir = new THREE.Vector3();
const _vSide = new THREE.Vector3();
const _vBend = new THREE.Vector3();
const _vMid = new THREE.Vector3();
const _vUp = new THREE.Vector3(0, 1, 0);
const _vCamTargetPos = new THREE.Vector3();
const _vCamTargetLook = new THREE.Vector3();
const _vCamCurrentLook = new THREE.Vector3(0, 1.38, 0);
const _quat = new THREE.Quaternion();

interface FingerRig {
  root: THREE.Group;
  tip: THREE.Group;
}

interface HandRig3D {
  group: THREE.Group;
  palm: THREE.Mesh;
  thumb: FingerRig;
  index: FingerRig;
  middle: FingerRig;
  ring: FingerRig;
  pinky: FingerRig;
  halo: THREE.Mesh;
}

interface ArmRig3D {
  side: 'left' | 'right';
  shoulderAnchor: THREE.Vector3;
  upperArm: THREE.Mesh;
  elbowJoint: THREE.Mesh;
  forearm: THREE.Mesh;
  cuff: THREE.Mesh;
  hand: HandRig3D;
}

interface ManRig3D {
  root: THREE.Group;
  upperBody: THREE.Group;
  headGroup: THREE.Group;
  leftBrow: THREE.Mesh;
  rightBrow: THREE.Mesh;
  leftEyelid: THREE.Mesh;
  rightEyelid: THREE.Mesh;
  mouthInner: THREE.Mesh;
  lowerLip: THREE.Mesh;
  upperLip: THREE.Mesh;
  leftArm: ArmRig3D;
  rightArm: ArmRig3D;
  questionBadge: THREE.Sprite;
  letterBadge: THREE.Sprite;
  letterCanvas: HTMLCanvasElement;
  letterTexture: THREE.CanvasTexture;
  lastRenderedLetter: string;
  // Customizable 3D avatar refs ("3D Man", "3D Woman", or "Own Make")
  skinMat: THREE.MeshStandardMaterial;
  jacketMat: THREE.MeshStandardMaterial;
  cuffMat: THREE.MeshStandardMaterial;
  hairMat: THREE.MeshStandardMaterial;
  beardMat: THREE.MeshStandardMaterial;
  pedestalRimMat: THREE.MeshStandardMaterial;
  haloMat: THREE.MeshBasicMaterial;
  beardMesh: THREE.Mesh;
  hairCrownMesh: THREE.Mesh;
  hairQuiffMesh: THREE.Mesh;
  longHairGroup: THREE.Group;
  glassesGroup: THREE.Group;
  torsoMesh: THREE.Mesh;
  leftShoulderCap: THREE.Mesh;
  rightShoulderCap: THREE.Mesh;
}

interface Pose3DTargets {
  leftWrist: [number, number, number];
  rightWrist: [number, number, number];
  leftHandRot: [number, number, number];
  rightHandRot: [number, number, number];
}

export function detectSoftwareWebGL(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createTextSprite(
  text: string,
  bgColor: string,
  borderColor: string,
  textColor: string
): { sprite: THREE.Sprite; canvas: HTMLCanvasElement; texture: THREE.CanvasTexture } {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    drawBadgeCanvas(ctx, 160, text, bgColor, borderColor, textColor);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.24, 0.24, 1);
  sprite.visible = false;
  return { sprite, canvas, texture };
}

function drawBadgeCanvas(
  ctx: CanvasRenderingContext2D,
  size: number,
  text: string,
  bgColor: string,
  borderColor: string,
  textColor: string
): void {
  ctx.clearRect(0, 0, size, size);
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size * 0.42, 0, Math.PI * 2);
  ctx.fillStyle = bgColor;
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = borderColor;
  ctx.stroke();

  ctx.fillStyle = textColor;
  ctx.font = '700 72px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, size / 2, size / 2 + 4);
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(128, 128, 16, 128, 128, 124);
    grad.addColorStop(0, 'rgba(2, 6, 23, 0.65)');
    grad.addColorStop(0.55, 'rgba(2, 6, 23, 0.25)');
    grad.addColorStop(1, 'rgba(2, 6, 23, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createFabricWeaveTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#0F4C4C';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    for (let y = 0; y < 128; y += 4) {
      ctx.fillRect(0, y, 128, 1);
    }
    ctx.fillStyle = 'rgba(0,0,0,0.05)';
    for (let x = 0; x < 128; x += 4) {
      ctx.fillRect(x, 0, 1, 128);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  return tex;
}

function buildFinger(
  skinMat: THREE.MeshStandardMaterial,
  length: number,
  radius: number
): FingerRig {
  const root = new THREE.Group();
  const baseGeo = new THREE.CapsuleGeometry(radius, length * 0.48, 6, 10);
  const baseMesh = new THREE.Mesh(baseGeo, skinMat);
  baseMesh.position.y = length * 0.3;
  baseMesh.castShadow = true;
  root.add(baseMesh);

  const tip = new THREE.Group();
  tip.position.y = length * 0.56;
  const tipGeo = new THREE.CapsuleGeometry(radius * 0.88, length * 0.4, 6, 10);
  const tipMesh = new THREE.Mesh(tipGeo, skinMat);
  tipMesh.position.y = length * 0.24;
  tipMesh.castShadow = true;
  tip.add(tipMesh);

  root.add(tip);
  return { root, tip };
}

function buildHandRig(
  side: 'left' | 'right',
  skinMat: THREE.MeshStandardMaterial,
  haloMat: THREE.MeshBasicMaterial
): HandRig3D {
  const mirror = side === 'left' ? -1 : 1;
  const group = new THREE.Group();

  // Sculpted rounded palm
  const palmGeo = new THREE.BoxGeometry(0.088, 0.095, 0.028);
  const palm = new THREE.Mesh(palmGeo, skinMat);
  palm.position.set(0, 0.046, 0);
  palm.castShadow = true;
  group.add(palm);

  // Smooth palm bevel pads
  const wristPad = new THREE.Mesh(new THREE.SphereGeometry(0.042, 12, 10), skinMat);
  wristPad.scale.set(1.05, 0.72, 0.55);
  wristPad.position.set(0, 0.015, 0);
  group.add(wristPad);

  const thumb = buildFinger(skinMat, 0.064, 0.013);
  thumb.root.position.set(-0.046 * mirror, 0.036, 0.008);
  thumb.root.rotation.z = 0.58 * mirror;

  const index = buildFinger(skinMat, 0.076, 0.011);
  index.root.position.set(-0.03 * mirror, 0.092, 0);

  const middle = buildFinger(skinMat, 0.084, 0.0115);
  middle.root.position.set(-0.009 * mirror, 0.095, 0);

  const ring = buildFinger(skinMat, 0.077, 0.011);
  ring.root.position.set(0.013 * mirror, 0.092, 0);

  const pinky = buildFinger(skinMat, 0.062, 0.01);
  pinky.root.position.set(0.034 * mirror, 0.084, 0);

  group.add(thumb.root, index.root, middle.root, ring.root, pinky.root);

  // Subtle luminous signing aura ring around hand
  const halo = new THREE.Mesh(new THREE.RingGeometry(0.075, 0.092, 28), haloMat);
  halo.position.set(0, 0.065, -0.025);
  group.add(halo);

  return { group, palm, thumb, index, middle, ring, pinky, halo };
}

function buildArmRig(
  side: 'left' | 'right',
  shoulderPos: THREE.Vector3,
  sleeveMat: THREE.MeshStandardMaterial,
  cuffMat: THREE.MeshStandardMaterial,
  skinMat: THREE.MeshStandardMaterial,
  metalMat: THREE.MeshStandardMaterial,
  haloMat: THREE.MeshBasicMaterial,
  parent: THREE.Group
): ArmRig3D {
  const upperArm = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.066, 1, 14), sleeveMat);
  upperArm.castShadow = true;
  parent.add(upperArm);

  const elbowJoint = new THREE.Mesh(new THREE.SphereGeometry(0.055, 14, 12), sleeveMat);
  elbowJoint.castShadow = true;
  parent.add(elbowJoint);

  const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.049, 1, 14), skinMat);
  forearm.castShadow = true;
  parent.add(forearm);

  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.054, 0.056, 0.055, 16), cuffMat);
  cuff.castShadow = true;
  parent.add(cuff);

  // Subtle brushed metal watch on the left wrist for realistic 3D man detail
  if (side === 'left') {
    const watchBand = new THREE.Mesh(new THREE.TorusGeometry(0.043, 0.007, 8, 20), metalMat);
    watchBand.rotation.x = Math.PI / 2;
    watchBand.position.y = 0.004;
    const watchFace = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.01, 16), metalMat);
    watchFace.position.set(0, 0.004, 0.042);
    watchFace.rotation.x = Math.PI / 2;
    const handRig = buildHandRig(side, skinMat, haloMat);
    handRig.group.add(watchBand, watchFace);
    parent.add(handRig.group);
    return {
      side,
      shoulderAnchor: shoulderPos.clone(),
      upperArm,
      elbowJoint,
      forearm,
      cuff,
      hand: handRig,
    };
  }

  const hand = buildHandRig(side, skinMat, haloMat);
  parent.add(hand.group);

  return {
    side,
    shoulderAnchor: shoulderPos.clone(),
    upperArm,
    elbowJoint,
    forearm,
    cuff,
    hand,
  };
}

function build3DManCharacter(renderer: THREE.WebGLRenderer): ManRig3D {
  const root = new THREE.Group();
  const upperBody = new THREE.Group();
  root.add(upperBody);

  // Rich procedural PBR materials with clear roughness/metalness contrast
  const skinMat = new THREE.MeshStandardMaterial({
    color: 0xdca47d,
    roughness: 0.56,
    metalness: 0.02,
  });

  const fabricTex = createFabricWeaveTexture();
  fabricTex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  const jacketMat = new THREE.MeshStandardMaterial({
    color: 0x0f5c5c,
    map: fabricTex,
    roughness: 0.84,
    metalness: 0.04,
  });

  const innerShirtMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.78,
    metalness: 0.02,
  });

  const cuffMat = new THREE.MeshStandardMaterial({
    color: 0x0b3d3e,
    roughness: 0.76,
    metalness: 0.06,
  });

  const hairMat = new THREE.MeshStandardMaterial({
    color: 0x1a1d24,
    roughness: 0.68,
    metalness: 0.08,
  });

  const beardMat = new THREE.MeshStandardMaterial({
    color: 0x242830,
    roughness: 0.82,
    metalness: 0.04,
  });

  const eyeWhiteMat = new THREE.MeshPhysicalMaterial({
    color: 0xf8fafc,
    roughness: 0.12,
    metalness: 0.0,
    clearcoat: 0.85,
    clearcoatRoughness: 0.08,
  });

  const irisMat = new THREE.MeshStandardMaterial({
    color: 0x231710,
    roughness: 0.18,
    metalness: 0.05,
  });

  const lipMat = new THREE.MeshStandardMaterial({
    color: 0xb66956,
    roughness: 0.48,
    metalness: 0.02,
  });

  const mouthInteriorMat = new THREE.MeshStandardMaterial({
    color: 0x4c1414,
    roughness: 0.85,
    metalness: 0,
  });

  const metalAccentMat = new THREE.MeshStandardMaterial({
    color: 0xd4dbe4,
    roughness: 0.22,
    metalness: 0.88,
  });

  const haloMat = new THREE.MeshBasicMaterial({
    color: 0x2dd4bf,
    transparent: true,
    opacity: 0.32,
    side: THREE.DoubleSide,
  });

  // 1) Sculpted Athletic Male Torso (LatheGeometry profile for broad chest + waist taper)
  const torsoProfile = [
    new THREE.Vector2(0.0, 0.56),
    new THREE.Vector2(0.21, 0.58),
    new THREE.Vector2(0.225, 0.84),
    new THREE.Vector2(0.268, 1.15),
    new THREE.Vector2(0.255, 1.26),
    new THREE.Vector2(0.11, 1.32),
    new THREE.Vector2(0.0, 1.32),
  ];
  const torsoGeo = new THREE.LatheGeometry(torsoProfile, 28);
  const torsoMesh = new THREE.Mesh(torsoGeo, jacketMat);
  torsoMesh.scale.set(1.06, 1, 0.62);
  torsoMesh.castShadow = true;
  torsoMesh.receiveShadow = true;
  upperBody.add(torsoMesh);

  // Broad sculpted shoulder deltoids
  const leftShoulderCap = new THREE.Mesh(new THREE.SphereGeometry(0.095, 16, 14), jacketMat);
  leftShoulderCap.position.set(-0.275, 1.22, 0);
  leftShoulderCap.scale.set(1.0, 0.92, 0.88);
  leftShoulderCap.castShadow = true;
  upperBody.add(leftShoulderCap);

  const rightShoulderCap = leftShoulderCap.clone();
  rightShoulderCap.position.x = 0.275;
  upperBody.add(rightShoulderCap);

  // Crisp mandarin collar & under-shirt V-trim + metallic button placket
  const collarRing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.098, 0.112, 0.068, 22, 1, true),
    cuffMat
  );
  collarRing.position.set(0, 1.325, 0.005);
  upperBody.add(collarRing);

  const shirtV = new THREE.Mesh(new THREE.ConeGeometry(0.072, 0.16, 4), innerShirtMat);
  shirtV.rotation.x = Math.PI;
  shirtV.rotation.y = Math.PI / 4;
  shirtV.scale.set(1, 1, 0.28);
  shirtV.position.set(0, 1.24, 0.145);
  upperBody.add(shirtV);

  for (let i = 0; i < 3; i++) {
    const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.008, 12), metalAccentMat);
    btn.rotation.x = Math.PI / 2;
    btn.position.set(0, 1.13 - i * 0.085, 0.165 - i * 0.006);
    upperBody.add(btn);
  }

  // 2) Neck & Expressive 3D Male Head
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.076, 0.14, 18), skinMat);
  neck.position.set(0, 1.37, 0.0);
  neck.castShadow = true;
  upperBody.add(neck);

  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.54, 0.01);
  upperBody.add(headGroup);

  // Cranium + sculpted masculine jaw
  const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.148, 24, 22), skinMat);
  cranium.scale.set(0.92, 1.12, 0.98);
  cranium.castShadow = true;
  headGroup.add(cranium);

  const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.11, 0.145), skinMat);
  jaw.position.set(0, -0.09, 0.025);
  jaw.scale.set(0.95, 1, 0.92);
  headGroup.add(jaw);

  // Softly groomed masculine beard contour along chin & jawline
  const beard = new THREE.Mesh(new THREE.SphereGeometry(0.132, 18, 14, 0, Math.PI * 2, Math.PI * 0.56, Math.PI * 0.44), beardMat);
  beard.scale.set(0.95, 1.06, 0.96);
  beard.position.set(0, -0.025, 0.012);
  headGroup.add(beard);

  // Ears
  const leftEar = new THREE.Mesh(new THREE.SphereGeometry(0.032, 12, 10), skinMat);
  leftEar.scale.set(0.45, 1.15, 0.72);
  leftEar.position.set(-0.138, 0.0, -0.005);
  const rightEar = leftEar.clone();
  rightEar.position.x = 0.138;
  headGroup.add(leftEar, rightEar);

  // Nose bridge
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.062, 10), skinMat);
  nose.position.set(0, -0.004, 0.148);
  nose.rotation.x = 0.25;
  headGroup.add(nose);

  // Styled modern male hair (crown + swept front wave + side fade)
  const hairCrown = new THREE.Mesh(
    new THREE.SphereGeometry(0.156, 22, 18, 0, Math.PI * 2, 0, Math.PI * 0.56),
    hairMat
  );
  hairCrown.scale.set(0.95, 1.08, 1.03);
  hairCrown.position.set(0, 0.024, -0.012);
  hairCrown.castShadow = true;
  headGroup.add(hairCrown);

  const hairQuiff = new THREE.Mesh(new THREE.CapsuleGeometry(0.044, 0.115, 8, 14), hairMat);
  hairQuiff.rotation.z = Math.PI / 2 - 0.18;
  hairQuiff.rotation.y = 0.14;
  hairQuiff.position.set(0.012, 0.142, 0.072);
  hairQuiff.castShadow = true;
  headGroup.add(hairQuiff);

  // Optional Long Hair Group (hidden by default for classic 3D Man; shown for 3D Woman or Own Make long hair)
  const longHairGroup = new THREE.Group();
  const hairBack = new THREE.Mesh(new THREE.CapsuleGeometry(0.115, 0.24, 10, 16), hairMat);
  hairBack.position.set(0, -0.07, -0.078);
  hairBack.scale.set(1.22, 1.0, 0.72);
  longHairGroup.add(hairBack);

  const leftSideLock = new THREE.Mesh(new THREE.CapsuleGeometry(0.038, 0.22, 8, 12), hairMat);
  leftSideLock.position.set(-0.132, -0.075, -0.015);
  const rightSideLock = leftSideLock.clone();
  rightSideLock.position.x = 0.132;
  longHairGroup.add(leftSideLock, rightSideLock);
  longHairGroup.visible = false;
  headGroup.add(longHairGroup);

  // Optional Stylish Eyeglasses Group (hidden by default; toggleable in Own Make 3D customizer)
  const glassesGroup = new THREE.Group();
  const frameMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.25,
    metalness: 0.75,
  });
  const lensMat = new THREE.MeshPhysicalMaterial({
    color: 0xe0f2fe,
    roughness: 0.05,
    metalness: 0.0,
    transparent: true,
    opacity: 0.24,
  });
  const leftRim = new THREE.Mesh(new THREE.TorusGeometry(0.034, 0.0042, 8, 24), frameMat);
  leftRim.position.set(-0.052, 0.028, 0.149);
  const rightRim = leftRim.clone();
  rightRim.position.x = 0.052;
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.0055, 0.006), frameMat);
  bridge.position.set(0, 0.03, 0.151);
  const leftLens = new THREE.Mesh(new THREE.CircleGeometry(0.032, 20), lensMat);
  leftLens.position.set(-0.052, 0.028, 0.148);
  const rightLens = leftLens.clone();
  rightLens.position.x = 0.052;
  glassesGroup.add(leftRim, rightRim, bridge, leftLens, rightLens);
  glassesGroup.visible = false;
  headGroup.add(glassesGroup);

  // Expressive Eyes with catchlight + animated eyelids
  const createEye = (xSign: number) => {
    const eyeGroup = new THREE.Group();
    eyeGroup.position.set(0.052 * xSign, 0.028, 0.126);

    const sclera = new THREE.Mesh(new THREE.SphereGeometry(0.021, 14, 12), eyeWhiteMat);
    sclera.scale.set(1.08, 0.92, 0.65);
    eyeGroup.add(sclera);

    const iris = new THREE.Mesh(new THREE.SphereGeometry(0.0115, 12, 10), irisMat);
    iris.position.set(0, 0, 0.011);
    eyeGroup.add(iris);

    const catchlight = new THREE.Mesh(
      new THREE.SphereGeometry(0.0032, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    catchlight.position.set(0.004, 0.004, 0.021);
    eyeGroup.add(catchlight);

    const eyelid = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.042, 0.022), skinMat);
    eyelid.position.set(0, 0.022, 0.008);
    eyelid.scale.y = 0.15;
    eyeGroup.add(eyelid);

    headGroup.add(eyeGroup);
    return eyelid;
  };

  const leftEyelid = createEye(-1);
  const rightEyelid = createEye(1);

  // Expressive 3D Eyebrows (critical for ISL/ASL facial grammar)
  const browGeo = new THREE.CapsuleGeometry(0.0085, 0.046, 6, 10);
  const leftBrow = new THREE.Mesh(browGeo, hairMat);
  leftBrow.rotation.z = Math.PI / 2;
  leftBrow.position.set(-0.054, 0.066, 0.136);

  const rightBrow = new THREE.Mesh(browGeo, hairMat);
  rightBrow.rotation.z = Math.PI / 2;
  rightBrow.position.set(0.054, 0.066, 0.136);
  headGroup.add(leftBrow, rightBrow);

  // Animated Lip-Sync Mouth (Upper Lip + Lower Lip + Mouth Cavity)
  const mouthInner = new THREE.Mesh(new THREE.SphereGeometry(0.028, 12, 10), mouthInteriorMat);
  mouthInner.scale.set(1.25, 0.35, 0.35);
  mouthInner.position.set(0, -0.064, 0.136);
  headGroup.add(mouthInner);

  const upperLip = new THREE.Mesh(new THREE.CapsuleGeometry(0.0075, 0.052, 6, 10), lipMat);
  upperLip.rotation.z = Math.PI / 2;
  upperLip.position.set(0, -0.056, 0.144);
  headGroup.add(upperLip);

  const lowerLip = new THREE.Mesh(new THREE.CapsuleGeometry(0.008, 0.046, 6, 10), lipMat);
  lowerLip.rotation.z = Math.PI / 2;
  lowerLip.position.set(0, -0.072, 0.143);
  headGroup.add(lowerLip);

  // 3) Articulated Left & Right 3D Arms + 5-Fingered Hands
  const leftArm = buildArmRig(
    'left',
    new THREE.Vector3(-0.275, 1.21, 0.01),
    jacketMat,
    cuffMat,
    skinMat,
    metalAccentMat,
    haloMat,
    upperBody
  );
  const rightArm = buildArmRig(
    'right',
    new THREE.Vector3(0.275, 1.21, 0.01),
    jacketMat,
    cuffMat,
    skinMat,
    metalAccentMat,
    haloMat,
    upperBody
  );

  // 4) Grounded Studio Presenter Pedestal (keeps man cleanly grounded at y = 0)
  const pedestalMat = new THREE.MeshStandardMaterial({
    color: 0x162235,
    roughness: 0.42,
    metalness: 0.35,
  });
  const pedestalRimMat = new THREE.MeshStandardMaterial({
    color: 0x14b8a6,
    roughness: 0.25,
    metalness: 0.72,
    emissive: 0x0d9488,
    emissiveIntensity: 0.35,
  });

  const baseDisc = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.48, 0.56, 36), pedestalMat);
  baseDisc.position.set(0, 0.28, 0);
  baseDisc.receiveShadow = true;
  root.add(baseDisc);

  const trimRing = new THREE.Mesh(new THREE.TorusGeometry(0.43, 0.012, 10, 48), pedestalRimMat);
  trimRing.rotation.x = Math.PI / 2;
  trimRing.position.set(0, 0.56, 0);
  root.add(trimRing);

  // Soft grounded studio floor + contact shadow
  const floorPlane = new THREE.Mesh(
    new THREE.CircleGeometry(3.2, 48),
    new THREE.MeshStandardMaterial({
      color: 0x0d1626,
      roughness: 0.72,
      metalness: 0.15,
    })
  );
  floorPlane.rotation.x = -Math.PI / 2;
  floorPlane.position.y = 0;
  floorPlane.receiveShadow = true;
  root.add(floorPlane);

  const contactShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1.5, 1.5),
    new THREE.MeshBasicMaterial({
      map: createContactShadowTexture(),
      transparent: true,
      depthWrite: false,
      opacity: 0.55,
    })
  );
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.01;
  root.add(contactShadow);

  // 5) Floating 3D Sign Indicators (Question "?" and Fingerspell Letter)
  const qBadge = createTextSprite('?', '#0F766E', '#5EEAD4', '#FFFFFF');
  qBadge.sprite.position.set(0.36, 1.72, 0.15);
  root.add(qBadge.sprite);

  const lBadge = createTextSprite('A', '#0F766E', '#5EEAD4', '#FFFFFF');
  lBadge.sprite.position.set(0.36, 1.38, 0.34);
  root.add(lBadge.sprite);

  return {
    root,
    upperBody,
    headGroup,
    leftBrow,
    rightBrow,
    leftEyelid,
    rightEyelid,
    mouthInner,
    lowerLip,
    upperLip,
    leftArm,
    rightArm,
    questionBadge: qBadge.sprite,
    letterBadge: lBadge.sprite,
    letterCanvas: lBadge.canvas,
    letterTexture: lBadge.texture,
    lastRenderedLetter: 'A',
    skinMat,
    jacketMat,
    cuffMat,
    hairMat,
    beardMat,
    pedestalRimMat,
    haloMat,
    beardMesh: beard,
    hairCrownMesh: hairCrown,
    hairQuiffMesh: hairQuiff,
    longHairGroup,
    glassesGroup,
    torsoMesh,
    leftShoulderCap,
    rightShoulderCap,
  };
}

/**
 * Maps 2D parametric rig positions + HandSpeak 5-parameter depth & palm orientation
 * semantics into true 3D signing space coordinates.
 */
function compute3DPoseTargets(
  pose: SignPoseKey,
  rig2D: SignerRigPose,
  signSystem: SignSystem = 'ASL',
  fingerspellLetter?: string
): Pose3DTargets {
  // Convert 2D stage (x: 0..400, y: 0..300) into 3D torso-centered coordinates
  const mapX = (px: number) => (px - 200) * 0.0044;
  const mapY = (py: number) => 1.54 - (py - 118) * 0.0042;

  let lz = 0.24;
  let rz = 0.26;
  let lPitch = -0.22;
  let rPitch = -0.22;
  let lYaw = 0.2;
  let rYaw = -0.2;

  switch (pose) {
    case 'namaste':
      if (signSystem === 'ASL') {
        rz = 0.28;
        rPitch = 0.05;
        rYaw = -0.15;
      } else {
        lz = 0.28;
        rz = 0.28;
        lYaw = 1.2;
        rYaw = -1.2;
      }
      break;
    case 'hello_salute':
      rz = 0.26;
      rPitch = 0.05;
      rYaw = -0.18;
      break;
    case 'drink_water':
      if (signSystem === 'ASL') {
        // HandSpeak ASL Water: W-hand palm sideways/inward tapping chin
        rz = 0.21;
        rPitch = -0.15;
        rYaw = -1.15;
      } else {
        rz = 0.22;
        rPitch = -0.5;
        rYaw = -0.7;
      }
      break;
    case 'eat_food':
      rz = 0.21;
      rPitch = -0.55;
      rYaw = -0.65;
      break;
    case 'thank_you':
      rz = 0.36;
      rPitch = 0.55;
      rYaw = -0.05;
      break;
    case 'please_chest':
    case 'sorry':
    case 'point_self':
    case 'love_heart':
    case 'like_pull':
      lz = 0.22;
      rz = 0.22;
      rPitch = -0.45;
      rYaw = -0.1;
      break;
    case 'go_away':
    case 'point_you':
      rz = 0.42;
      rPitch = 0.45;
      break;
    case 'call_phone':
    case 'sleep':
      rz = 0.12;
      rYaw = -0.85;
      break;
    case 'where_wag':
      rz = 0.36;
      rPitch = 0.08;
      rYaw = 0.05;
      break;
    case 'what_palms':
    case 'question':
    case 'want_pull':
    case 'open_explain':
      // Palms facing upward / outward in neutral signing space
      lz = 0.35;
      rz = 0.35;
      lPitch = 0.85;
      rPitch = 0.85;
      lYaw = 0.25;
      rYaw = -0.25;
      break;
    case 'who_chin':
      rz = 0.21;
      rPitch = -0.15;
      rYaw = -1.0;
      break;
    case 'when_circle':
      lz = 0.3;
      rz = 0.35;
      lPitch = 0.1;
      rPitch = 0.15;
      break;
    case 'why_forehead':
      rz = 0.24;
      rPitch = -0.2;
      rYaw = -0.4;
      break;
    case 'how_roll':
      lz = 0.34;
      rz = 0.34;
      lPitch = 0.65;
      rPitch = 0.65;
      lYaw = 0.7;
      rYaw = -0.7;
      break;
    case 'name_tap':
    case 'work_tap':
    case 'school_clap':
    case 'more_tap':
    case 'friend_hook':
      lz = 0.32;
      rz = 0.34;
      lPitch = 0.25;
      rPitch = 0.25;
      lYaw = 0.75;
      rYaw = -0.75;
      break;
    case 'hospital_cross':
      lz = 0.2;
      rz = 0.25;
      rPitch = -0.35;
      rYaw = 0.55;
      break;
    case 'mother_chin':
    case 'father_forehead':
      rz = 0.2;
      rPitch = 0.05;
      rYaw = -1.15;
      break;
    case 'need_bend':
    case 'finish_flip':
    case 'wait_palm':
      lz = 0.34;
      rz = 0.34;
      lPitch = 0.25;
      rPitch = 0.25;
      break;
    case 'help_lift':
      lz = 0.32;
      rz = 0.34;
      lPitch = 0.95;
      rPitch = 0.1;
      break;
    case 'fingerspell': {
      // HandSpeak ASL manual alphabet orientations
      rz = 0.34;
      rPitch = 0.05;
      rYaw = 0.0;
      const ch = (fingerspellLetter || '').toUpperCase();
      if (ch === 'G' || ch === 'H') {
        rYaw = -1.25;
        rPitch = 0.15;
      } else if (ch === 'P' || ch === 'Q') {
        rPitch = 0.95;
      } else if (/^[1-5]$/.test(ch)) {
        // HandSpeak rule: ASL numbers 1–5 face palm inward toward signer
        rYaw = Math.PI * 0.88;
      }
      break;
    }
    default:
      break;
  }

  return {
    leftWrist: [mapX(rig2D.leftHand.x), mapY(rig2D.leftHand.y), lz],
    rightWrist: [mapX(rig2D.rightHand.x), mapY(rig2D.rightHand.y), rz],
    leftHandRot: [lPitch, lYaw, -rig2D.leftAngle],
    rightHandRot: [rPitch, rYaw, -rig2D.rightAngle],
  };
}

interface FingerPoseSpec {
  thumb: [number, number, number, number]; // [rotX, rotY, rotZ, tipX]
  index: [number, number, number]; // [baseCurl, tipCurl, spreadZ]
  middle: [number, number, number];
  ring: [number, number, number];
  pinky: [number, number, number];
}

/**
 * HandSpeak ASL Manual Alphabet (A–Z) & Numbers (0–9) 5-finger kinematic pose lookup.
 */
function getManualAlphabetFingerSpec(charRaw?: string): FingerPoseSpec {
  const ch = (charRaw || 'A').toUpperCase().slice(0, 1);
  switch (ch) {
    case 'A':
      // Fist with thumb resting cleanly alongside index finger (HandSpeak A vs S rule)
      return {
        thumb: [0.18, 0.05, 0.35, 0.1],
        index: [1.35, 1.3, 0],
        middle: [1.4, 1.35, 0],
        ring: [1.4, 1.35, 0],
        pinky: [1.35, 1.3, 0],
      };
    case 'B':
    case '4':
      // 4 fingers straight & together, thumb tucked across palm
      return {
        thumb: [0.85, -0.55, -0.1, 0.6],
        index: [0.05, 0.04, ch === '4' ? 0.16 : 0.01],
        middle: [0.05, 0.04, ch === '4' ? 0.05 : 0],
        ring: [0.05, 0.04, ch === '4' ? -0.05 : -0.01],
        pinky: [0.06, 0.04, ch === '4' ? -0.16 : -0.02],
      };
    case 'C':
      return {
        thumb: [0.45, -0.2, 0.55, 0.45],
        index: [0.68, 0.72, 0.02],
        middle: [0.72, 0.75, 0],
        ring: [0.72, 0.75, -0.02],
        pinky: [0.68, 0.7, -0.04],
      };
    case 'D':
    case '1':
      return {
        thumb: [0.65, -0.35, 0.25, 0.55],
        index: [0.04, 0.04, 0],
        middle: [1.2, 1.1, 0],
        ring: [1.3, 1.2, 0],
        pinky: [1.35, 1.25, 0],
      };
    case 'E':
      return {
        thumb: [0.95, -0.45, 0.1, 0.7],
        index: [1.05, 1.25, 0],
        middle: [1.08, 1.28, 0],
        ring: [1.08, 1.28, 0],
        pinky: [1.05, 1.2, 0],
      };
    case 'F':
    case '9':
      // Thumb + index pinch OK ring; middle, ring, pinky straight & spread
      return {
        thumb: [0.72, -0.3, 0.35, 0.45],
        index: [0.95, 0.85, 0.04],
        middle: [0.06, 0.05, 0.08],
        ring: [0.07, 0.06, -0.04],
        pinky: [0.09, 0.07, -0.16],
      };
    case 'G':
      return {
        thumb: [0.25, -0.1, 0.4, 0.1],
        index: [0.08, 0.06, 0],
        middle: [1.35, 1.3, 0],
        ring: [1.38, 1.32, 0],
        pinky: [1.35, 1.28, 0],
      };
    case 'H':
    case 'U':
      return {
        thumb: [0.75, -0.4, 0.15, 0.55],
        index: [0.05, 0.04, 0.01],
        middle: [0.05, 0.04, -0.01],
        ring: [1.38, 1.32, 0],
        pinky: [1.35, 1.28, 0],
      };
    case 'I':
    case 'J':
      // Only pinky extended upward
      return {
        thumb: [0.75, -0.35, 0.2, 0.6],
        index: [1.35, 1.3, 0],
        middle: [1.4, 1.35, 0],
        ring: [1.4, 1.35, 0],
        pinky: [0.06, 0.05, -0.15],
      };
    case 'K':
    case 'P':
      return {
        thumb: [0.35, -0.25, 0.35, 0.1],
        index: [0.05, 0.04, 0.16],
        middle: [0.42, 0.08, -0.06],
        ring: [1.38, 1.32, 0],
        pinky: [1.35, 1.28, 0],
      };
    case 'L':
      return {
        thumb: [-0.08, 0.05, 0.95, 0.05],
        index: [0.04, 0.04, 0.05],
        middle: [1.38, 1.32, 0],
        ring: [1.4, 1.35, 0],
        pinky: [1.35, 1.3, 0],
      };
    case 'M':
    case 'N':
    case 'T':
      return {
        thumb: [0.82, -0.35, 0.15, 0.45],
        index: [1.18, 1.15, 0],
        middle: [1.22, 1.18, 0],
        ring: [ch === 'M' ? 1.22 : 1.38, 1.22, 0],
        pinky: [1.38, 1.32, 0],
      };
    case 'O':
    case '0':
      return {
        thumb: [0.78, -0.3, 0.4, 0.48],
        index: [0.85, 0.82, 0.04],
        middle: [0.88, 0.85, 0],
        ring: [0.9, 0.85, -0.03],
        pinky: [0.9, 0.82, -0.06],
      };
    case 'Q':
      return {
        thumb: [0.25, -0.1, 0.45, 0.1],
        index: [0.1, 0.08, 0.02],
        middle: [1.38, 1.32, 0],
        ring: [1.4, 1.35, 0],
        pinky: [1.35, 1.3, 0],
      };
    case 'R':
      return {
        thumb: [0.75, -0.35, 0.2, 0.55],
        index: [0.08, 0.06, -0.08],
        middle: [0.12, 0.08, 0.12],
        ring: [1.38, 1.32, 0],
        pinky: [1.35, 1.28, 0],
      };
    case 'S':
      // Fist with thumb wrapped tightly across front of fingers
      return {
        thumb: [0.9, -0.45, -0.05, 0.65],
        index: [1.38, 1.32, 0],
        middle: [1.42, 1.36, 0],
        ring: [1.42, 1.36, 0],
        pinky: [1.38, 1.32, 0],
      };
    case 'V':
    case '2':
      return {
        thumb: [0.75, -0.38, 0.18, 0.55],
        index: [0.04, 0.04, 0.2],
        middle: [0.05, 0.04, -0.14],
        ring: [1.38, 1.32, 0],
        pinky: [1.35, 1.28, 0],
      };
    case 'W':
    case '6':
      // 3 fingers up (index, middle, ring); thumb touches pinky
      return {
        thumb: [0.72, -0.35, 0.2, 0.52],
        index: [0.05, 0.04, 0.18],
        middle: [0.05, 0.04, 0.02],
        ring: [0.06, 0.05, -0.16],
        pinky: [1.28, 1.22, 0],
      };
    case '3':
      // ASL 3: Thumb, index, middle extended
      return {
        thumb: [-0.08, 0.05, 0.85, 0.05],
        index: [0.05, 0.04, 0.16],
        middle: [0.05, 0.04, -0.1],
        ring: [1.38, 1.32, 0],
        pinky: [1.35, 1.28, 0],
      };
    case '5':
      return {
        thumb: [0.1, 0.05, 0.72, 0.08],
        index: [0.06, 0.06, 0.18],
        middle: [0.05, 0.05, 0.04],
        ring: [0.07, 0.06, -0.08],
        pinky: [0.09, 0.08, -0.2],
      };
    case '7':
      // Thumb touches ring finger; index, middle, pinky up
      return {
        thumb: [0.75, -0.32, 0.25, 0.52],
        index: [0.05, 0.04, 0.16],
        middle: [0.05, 0.04, 0.02],
        ring: [1.1, 1.05, 0],
        pinky: [0.08, 0.06, -0.18],
      };
    case '8':
      // Thumb touches middle finger; index, ring, pinky up
      return {
        thumb: [0.75, -0.32, 0.25, 0.52],
        index: [0.05, 0.04, 0.16],
        middle: [1.1, 1.05, 0],
        ring: [0.06, 0.05, -0.06],
        pinky: [0.08, 0.06, -0.18],
      };
    case 'X':
      // Hooked index finger
      return {
        thumb: [0.72, -0.35, 0.2, 0.55],
        index: [0.52, 1.15, 0],
        middle: [1.38, 1.32, 0],
        ring: [1.4, 1.35, 0],
        pinky: [1.35, 1.3, 0],
      };
    case 'Y':
      return {
        thumb: [-0.2, 0.1, 0.95, 0.05],
        index: [1.35, 1.3, 0],
        middle: [1.4, 1.35, 0],
        ring: [1.38, 1.35, 0],
        pinky: [0.08, 0.06, -0.35],
      };
    case 'Z':
    default:
      return {
        thumb: [0.68, -0.35, 0.25, 0.55],
        index: [0.04, 0.04, 0],
        middle: [1.35, 1.3, 0],
        ring: [1.38, 1.3, 0],
        pinky: [1.35, 1.25, 0],
      };
  }
}

/**
 * Applies true 3D 5-finger articulation with smooth exponential damping for every
 * HandSpeak HandShape and every manual alphabet letter (A–Z) & number (0–9).
 */
function applyHandShape3D(
  hand: HandRig3D,
  shape: HandShape,
  side: 'left' | 'right',
  dt: number,
  fingerspellLetter?: string
): void {
  const m = side === 'left' ? -1 : 1;
  const k = 18; // Fast crisp finger damping without mechanical snapping

  const dampFinger = (f: FingerRig, baseCurl: number, tipCurl: number, spreadZ = 0) => {
    f.root.rotation.x = THREE.MathUtils.damp(f.root.rotation.x, baseCurl, k, dt);
    f.root.rotation.z = THREE.MathUtils.damp(f.root.rotation.z, spreadZ * m, k, dt);
    f.tip.rotation.x = THREE.MathUtils.damp(f.tip.rotation.x, tipCurl, k, dt);
  };

  const dampThumb = (rx: number, ry: number, rz: number, tipX: number) => {
    hand.thumb.root.rotation.x = THREE.MathUtils.damp(hand.thumb.root.rotation.x, rx, k, dt);
    hand.thumb.root.rotation.y = THREE.MathUtils.damp(hand.thumb.root.rotation.y, ry * m, k, dt);
    hand.thumb.root.rotation.z = THREE.MathUtils.damp(hand.thumb.root.rotation.z, rz * m, k, dt);
    hand.thumb.tip.rotation.x = THREE.MathUtils.damp(hand.thumb.tip.rotation.x, tipX, k, dt);
  };

  const applySpec = (spec: FingerPoseSpec) => {
    dampThumb(spec.thumb[0], spec.thumb[1], spec.thumb[2], spec.thumb[3]);
    dampFinger(hand.index, spec.index[0], spec.index[1], spec.index[2]);
    dampFinger(hand.middle, spec.middle[0], spec.middle[1], spec.middle[2]);
    dampFinger(hand.ring, spec.ring[0], spec.ring[1], spec.ring[2]);
    dampFinger(hand.pinky, spec.pinky[0], spec.pinky[1], spec.pinky[2]);
  };

  switch (shape) {
    case 'fingerspell':
      applySpec(getManualAlphabetFingerSpec(fingerspellLetter));
      break;

    case 'w_hand':
      applySpec(getManualAlphabetFingerSpec('W'));
      break;

    case 'h_two':
      applySpec(getManualAlphabetFingerSpec('H'));
      break;

    case 'v_two':
      applySpec(getManualAlphabetFingerSpec('V'));
      break;

    case 'f_ok':
      applySpec(getManualAlphabetFingerSpec('F'));
      break;

    case 'x_hook':
      applySpec(getManualAlphabetFingerSpec('X'));
      break;

    case 'l_shape':
      applySpec(getManualAlphabetFingerSpec('L'));
      break;

    case 'claw_5':
      dampThumb(0.32, -0.1, 0.65, 0.42);
      dampFinger(hand.index, 0.58, 0.85, 0.16);
      dampFinger(hand.middle, 0.58, 0.85, 0.04);
      dampFinger(hand.ring, 0.6, 0.85, -0.06);
      dampFinger(hand.pinky, 0.62, 0.82, -0.18);
      break;

    case 'no_snap':
      // HandSpeak ASL NO: index & middle fingers snapped down to meet thumb
      dampThumb(0.65, -0.25, 0.45, 0.25);
      dampFinger(hand.index, 0.82, 0.25, 0.02);
      dampFinger(hand.middle, 0.85, 0.25, -0.02);
      dampFinger(hand.ring, 1.38, 1.32, 0);
      dampFinger(hand.pinky, 1.35, 1.28, 0);
      break;

    case 'fist':
      applySpec(getManualAlphabetFingerSpec('S'));
      break;

    case 'thumb':
      dampThumb(-0.25, 0.1, 0.65, 0.05);
      dampFinger(hand.index, 1.35, 1.3, 0);
      dampFinger(hand.middle, 1.4, 1.35, 0);
      dampFinger(hand.ring, 1.4, 1.35, 0);
      dampFinger(hand.pinky, 1.35, 1.3, 0);
      break;

    case 'point':
      applySpec(getManualAlphabetFingerSpec('1'));
      break;

    case 'phone':
      applySpec(getManualAlphabetFingerSpec('Y'));
      break;

    case 'cup':
      applySpec(getManualAlphabetFingerSpec('C'));
      break;

    case 'pinch':
      dampThumb(0.85, -0.35, 0.35, 0.3);
      dampFinger(hand.index, 0.9, 0.45, 0.08);
      dampFinger(hand.middle, 0.95, 0.45, 0.03);
      dampFinger(hand.ring, 1.0, 0.45, -0.04);
      dampFinger(hand.pinky, 1.0, 0.45, -0.08);
      break;

    case 'flat':
    case 'namaste':
      dampThumb(0.12, -0.25, 0.22, 0.05);
      dampFinger(hand.index, 0.05, 0.04, 0.01);
      dampFinger(hand.middle, 0.05, 0.04, 0);
      dampFinger(hand.ring, 0.05, 0.04, -0.01);
      dampFinger(hand.pinky, 0.06, 0.04, -0.02);
      break;

    case 'open':
    default:
      applySpec(getManualAlphabetFingerSpec('5'));
      break;
  }
}

/**
 * Aligns a cylinder mesh cleanly between point A and point B using pre-allocated vectors.
 */
function placeLimbSegment(mesh: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3): void {
  _vMid.addVectors(a, b).multiplyScalar(0.5);
  _vDir.subVectors(b, a);
  const len = Math.max(0.05, _vDir.length());
  mesh.position.copy(_vMid);
  mesh.scale.set(1, len, 1);
  _vDir.divideScalar(len);
  _quat.setFromUnitVectors(_vUp, _vDir);
  mesh.quaternion.copy(_quat);
}

/**
 * 3D analytical 2-bone arm IK solver (shoulder -> elbow -> wrist) with zero allocations.
 */
function updateArm3D(
  arm: ArmRig3D,
  targetX: number,
  targetY: number,
  targetZ: number,
  handRot: [number, number, number],
  shape: HandShape,
  isActiveAccent: boolean,
  dt: number,
  fingerspellLetter?: string
): void {
  _vShoulder.copy(arm.shoulderAnchor);
  _vTarget.set(targetX, targetY, targetZ);

  const l1 = 0.31;
  const l2 = 0.29;

  _vDir.subVectors(_vTarget, _vShoulder);
  let dist = _vDir.length();
  const maxReach = l1 + l2 - 0.015;
  const minReach = 0.12;
  if (dist > maxReach) {
    _vDir.multiplyScalar(maxReach / dist);
    _vTarget.addVectors(_vShoulder, _vDir);
    dist = maxReach;
  } else if (dist < minReach) {
    dist = minReach;
  }

  // Law of cosines for elbow bend height
  const cosA = THREE.MathUtils.clamp((l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist), -1, 1);
  const along = l1 * cosA;
  const perp = Math.sqrt(Math.max(0.0001, l1 * l1 - along * along));

  _vDir.normalize();
  // Natural outward + slightly downward/back elbow pole vector
  _vSide.set(arm.side === 'left' ? -0.78 : 0.78, -0.52, -0.35).normalize();
  // Gram-Schmidt orthogonalize pole vector against shoulder->wrist axis
  const proj = _vSide.dot(_vDir);
  _vBend.copy(_vSide).addScaledVector(_vDir, -proj);
  if (_vBend.lengthSq() < 0.001) {
    _vBend.set(arm.side === 'left' ? -1 : 1, -0.5, 0);
  }
  _vBend.normalize();

  _vElbow.copy(_vShoulder).addScaledVector(_vDir, along).addScaledVector(_vBend, perp);

  placeLimbSegment(arm.upperArm, _vShoulder, _vElbow);
  arm.elbowJoint.position.copy(_vElbow);
  placeLimbSegment(arm.forearm, _vElbow, _vTarget);

  // Place sleeve cuff near elbow
  _vMid.lerpVectors(_vElbow, _vTarget, 0.14);
  arm.cuff.position.copy(_vMid);
  arm.cuff.quaternion.copy(arm.forearm.quaternion);

  // Position & orient hand with smooth damping
  arm.hand.group.position.copy(_vTarget);
  arm.hand.group.rotation.x = THREE.MathUtils.damp(arm.hand.group.rotation.x, handRot[0], 14, dt);
  arm.hand.group.rotation.y = THREE.MathUtils.damp(arm.hand.group.rotation.y, handRot[1], 14, dt);
  arm.hand.group.rotation.z = THREE.MathUtils.damp(arm.hand.group.rotation.z, handRot[2], 14, dt);
  applyHandShape3D(arm.hand, shape, arm.side, dt, fingerspellLetter);

  const haloMat = arm.hand.halo.material as THREE.MeshBasicMaterial;
  haloMat.opacity = isActiveAccent ? 0.34 : 0.12;
}

export class Sign3DManController {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly isSoftwareGl: boolean;

  private readonly man: ManRig3D;
  private readonly envTexture: THREE.Texture;
  private readonly resizeObserver: ResizeObserver;
  private readonly container: HTMLElement;

  private orbitYaw = 0;
  private targetOrbitYaw = 0;
  private cameraPreset: CameraPreset3D = 'front';
  private isDisposed = false;

  // Smoothed pose state so transitions glide effortlessly
  private curLeftWrist = new THREE.Vector3(-0.3, 0.98, 0.22);
  private curRightWrist = new THREE.Vector3(0.3, 0.98, 0.22);

  constructor(container: HTMLElement) {
    this.container = container;
    this.isSoftwareGl = detectSoftwareWebGL();

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b1525);
    this.scene.fog = new THREE.FogExp2(0x0b1525, 0.16);

    const width = Math.max(300, container.clientWidth || 480);
    const height = Math.max(240, container.clientHeight || 360);

    this.camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 25);
    this.camera.position.set(0, 1.46, 2.38);
    this.camera.lookAt(0, 1.32, 0);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true, // Required so MediaRecorder / canvas capture works reliably on all GPUs
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    container.innerHTML = '';
    container.appendChild(this.renderer.domElement);

    // Mandatory studio environment reflection map (RoomEnvironment)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.envTexture;
    pmrem.dispose();

    // Balanced 3-Point Studio Lighting Rig (Warm Key + Cool Hemisphere Fill + Teal Rim Backlight)
    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.9);
    hemiLight.position.set(0, 4, 0);
    this.scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff4e6, 1.85);
    keyLight.position.set(2.2, 3.2, 2.8);
    keyLight.castShadow = !this.isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 10;
    keyLight.shadow.camera.left = -1.6;
    keyLight.shadow.camera.right = 1.6;
    keyLight.shadow.camera.top = 2.4;
    keyLight.shadow.camera.bottom = -0.4;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.72);
    fillLight.position.set(-2.4, 2.0, 2.2);
    this.scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0x5eead4, 1.05);
    rimLight.position.set(0.2, 2.4, -2.5);
    this.scene.add(rimLight);

    // Build Composite 3D AI Sign Language Man
    this.man = build3DManCharacter(this.renderer);
    this.scene.add(this.man.root);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);
  }

  setCameraPreset(preset: CameraPreset3D): void {
    this.cameraPreset = preset;
    if (preset === 'front') this.targetOrbitYaw = 0;
    else if (preset === 'closeup') this.targetOrbitYaw = 0;
    else if (preset === 'angle') this.targetOrbitYaw = 0.42;
  }

  /**
   * Live-updates the 3D signer's appearance ("3D Man", "3D Woman", or "Own Make" custom avatar)
   * without tearing down or recreating the WebGL context.
   */
  setAvatarProfile(profile?: Avatar3DProfile): void {
    if (this.isDisposed) return;
    if (!profile) {
      this.man.skinMat.color.set('#DCA47D');
      this.man.jacketMat.color.set('#0F5C5C');
      this.man.cuffMat.color.set('#0B3D3E');
      this.man.hairMat.color.set('#1A1D24');
      this.man.beardMat.color.set('#242830');
      this.man.pedestalRimMat.color.set('#14B8A6');
      this.man.pedestalRimMat.emissive.set('#0D9488');
      this.man.haloMat.color.set('#2DD4BF');
      this.man.beardMesh.visible = true;
      this.man.hairCrownMesh.visible = true;
      this.man.hairQuiffMesh.visible = true;
      this.man.longHairGroup.visible = false;
      this.man.glassesGroup.visible = false;
      this.man.torsoMesh.scale.set(1.06, 1, 0.62);
      this.man.leftShoulderCap.scale.set(1.0, 0.92, 0.88);
      this.man.rightShoulderCap.scale.set(1.0, 0.92, 0.88);
      return;
    }

    try {
      this.man.skinMat.color.set(profile.skinColor || '#DCA47D');
      this.man.jacketMat.color.set(profile.outfitColor || '#0F5C5C');
      const darkerCuff = new THREE.Color(profile.outfitColor || '#0F5C5C').multiplyScalar(0.74);
      this.man.cuffMat.color.copy(darkerCuff);
      this.man.hairMat.color.set(profile.hairColor || '#1A1D24');
      this.man.beardMat.color.set(profile.hairColor || '#242830');
      const accent = new THREE.Color(profile.accentColor || '#14B8A6');
      this.man.pedestalRimMat.color.copy(accent);
      this.man.pedestalRimMat.emissive.copy(accent).multiplyScalar(0.65);
      this.man.haloMat.color.copy(accent);
    } catch {
      // ignore invalid CSS hex gracefully
    }

    this.man.beardMesh.visible = Boolean(profile.hasBeard);
    this.man.glassesGroup.visible = Boolean(profile.hasGlasses);

    const style = profile.hairStyle || 'classic';
    this.man.hairCrownMesh.visible = style !== 'none';
    this.man.hairQuiffMesh.visible = style === 'classic';
    this.man.longHairGroup.visible = style === 'long';

    if (profile.preset === 'woman') {
      this.man.torsoMesh.scale.set(0.92, 1, 0.56);
      this.man.leftShoulderCap.scale.set(0.84, 0.84, 0.82);
      this.man.rightShoulderCap.scale.set(0.84, 0.84, 0.82);
    } else {
      this.man.torsoMesh.scale.set(1.06, 1, 0.62);
      this.man.leftShoulderCap.scale.set(1.0, 0.92, 0.88);
      this.man.rightShoulderCap.scale.set(1.0, 0.92, 0.88);
    }
  }

  nudgeOrbitYaw(deltaRad: number): void {
    this.targetOrbitYaw = THREE.MathUtils.clamp(this.targetOrbitYaw + deltaRad, -0.95, 0.95);
  }

  handleResize(): void {
    if (this.isDisposed) return;
    const width = Math.max(240, this.container.clientWidth || 480);
    const height = Math.max(180, this.container.clientHeight || 360);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  /**
   * Advances and renders one frame of the 3D AI Sign Man.
   * Works both for active sentence choreography AND warm idle presence before a sentence arrives.
   */
  renderStep(params: {
    translation: SignTranslationResult | null;
    stepIndex: number;
    stepPhase: number;
    previousStep?: SignStep;
    deltaSec: number;
    idleTimeSec: number;
    reducedMotion?: boolean;
  }): void {
    if (this.isDisposed) return;
    const { translation, stepIndex, stepPhase, previousStep, deltaSec, idleTimeSec, reducedMotion } = params;
    const dt = Math.min(0.08, Math.max(0.001, deltaSec));

    let activePose: SignPoseKey = 'open_explain';
    let activeStep: SignStep | undefined;
    let rig2D: SignerRigPose;
    const signSystem: SignSystem = translation?.signSystem ?? 'ASL';

    if (translation && translation.steps.length > 0) {
      activeStep = translation.steps[Math.min(stepIndex, translation.steps.length - 1)];
      activePose = activeStep.pose;
      rig2D = evaluatePoseRig(
        activeStep.pose,
        reducedMotion ? 0.5 : stepPhase,
        activeStep.fingerspellLetters,
        signSystem
      );
      if (previousStep && stepPhase < 0.22 && !reducedMotion) {
        const prevRig = evaluatePoseRig(
          previousStep.pose,
          0.98,
          previousStep.fingerspellLetters,
          signSystem
        );
        rig2D = interpolateRigs(prevRig, rig2D, stepPhase / 0.22);
      }

      // Enforce HandSpeak Non-Manual Signals (NMS): raised brows for Yes/No questions, furrowed for WH-questions
      if (activeStep.questionType === 'yes-no') {
        rig2D.browLift = Math.max(rig2D.browLift, 0.72);
        rig2D.headOffsetY = Math.max(rig2D.headOffsetY, 3);
      } else if (activeStep.questionType === 'wh') {
        rig2D.browLift = Math.min(rig2D.browLift, -0.65);
        rig2D.headOffsetY = Math.max(rig2D.headOffsetY, 3);
      }
    } else {
      // Friendly alive idle pose when waiting for another person's voice or written message
      const breath = Math.sin(idleTimeSec * 1.6);
      const blinkCycle = idleTimeSec % 4.2;
      const blinkOpen = blinkCycle > 4.02 ? 0.08 : 1;
      rig2D = {
        leftHand: { x: 132, y: 244 + breath * 3 },
        rightHand: { x: 268, y: 244 + breath * 3 },
        leftAngle: 0.1,
        rightAngle: -0.1,
        leftShape: 'open',
        rightShape: 'open',
        headOffsetX: Math.sin(idleTimeSec * 0.7) * 2.5,
        headOffsetY: breath * 1.5,
        headTilt: Math.sin(idleTimeSec * 0.55) * 0.025,
        browLift: 0.18,
        eyeOpen: blinkOpen,
        mouthOpen: 0.06,
        mouthSmile: 0.45,
        accentTone: 'teal',
      };
    }

    // Subtle organic breathing on upper torso
    this.man.upperBody.position.y = Math.sin(idleTimeSec * 1.7) * 0.007;

    // 1) Expressive 3D Head & Facial Grammar
    this.man.headGroup.rotation.y = THREE.MathUtils.damp(
      this.man.headGroup.rotation.y,
      rig2D.headOffsetX * 0.028,
      10,
      dt
    );
    this.man.headGroup.rotation.x = THREE.MathUtils.damp(
      this.man.headGroup.rotation.x,
      rig2D.headOffsetY * 0.028,
      10,
      dt
    );
    this.man.headGroup.rotation.z = THREE.MathUtils.damp(
      this.man.headGroup.rotation.z,
      -rig2D.headTilt * 1.15,
      10,
      dt
    );

    // Eyebrows (raised for Yes/No questions & warmth, furrowed for WH-questions & pain)
    const browY = 0.066 + rig2D.browLift * 0.012;
    const browAngle = rig2D.browLift < 0 ? -rig2D.browLift * 0.28 : -rig2D.browLift * 0.08;
    this.man.leftBrow.position.y = THREE.MathUtils.damp(this.man.leftBrow.position.y, browY, 14, dt);
    this.man.rightBrow.position.y = THREE.MathUtils.damp(this.man.rightBrow.position.y, browY, 14, dt);
    this.man.leftBrow.rotation.z = THREE.MathUtils.damp(this.man.leftBrow.rotation.z, Math.PI / 2 - browAngle, 14, dt);
    this.man.rightBrow.rotation.z = THREE.MathUtils.damp(this.man.rightBrow.rotation.z, Math.PI / 2 + browAngle, 14, dt);

    // Eyelids blink smoothly
    const lidScale = THREE.MathUtils.clamp(1.15 - rig2D.eyeOpen, 0.12, 1.05);
    this.man.leftEyelid.scale.y = lidScale;
    this.man.rightEyelid.scale.y = lidScale;
    this.man.leftEyelid.position.y = 0.022 - lidScale * 0.018;
    this.man.rightEyelid.position.y = 0.022 - lidScale * 0.018;

    // Animated Lip-Sync Mouth
    const openAmt = THREE.MathUtils.clamp(rig2D.mouthOpen, 0.04, 1);
    this.man.mouthInner.scale.y = 0.15 + openAmt * 0.72;
    this.man.lowerLip.position.y = -0.068 - openAmt * 0.018;
    this.man.upperLip.rotation.z = Math.PI / 2 + rig2D.mouthSmile * 0.06;

    // 2) Smooth 3D Arm & 5-Finger Hand Kinematics
    const targets3D = compute3DPoseTargets(activePose, rig2D, signSystem, rig2D.fingerspellLetter);
    const dampSpeed = translation ? 14 : 6;
    this.curLeftWrist.x = THREE.MathUtils.damp(this.curLeftWrist.x, targets3D.leftWrist[0], dampSpeed, dt);
    this.curLeftWrist.y = THREE.MathUtils.damp(this.curLeftWrist.y, targets3D.leftWrist[1], dampSpeed, dt);
    this.curLeftWrist.z = THREE.MathUtils.damp(this.curLeftWrist.z, targets3D.leftWrist[2], dampSpeed, dt);

    this.curRightWrist.x = THREE.MathUtils.damp(this.curRightWrist.x, targets3D.rightWrist[0], dampSpeed, dt);
    this.curRightWrist.y = THREE.MathUtils.damp(this.curRightWrist.y, targets3D.rightWrist[1], dampSpeed, dt);
    this.curRightWrist.z = THREE.MathUtils.damp(this.curRightWrist.z, targets3D.rightWrist[2], dampSpeed, dt);

    const isSigning = Boolean(translation && translation.steps.length > 0);
    updateArm3D(
      this.man.leftArm,
      this.curLeftWrist.x,
      this.curLeftWrist.y,
      this.curLeftWrist.z,
      targets3D.leftHandRot,
      rig2D.leftShape,
      isSigning,
      dt
    );
    updateArm3D(
      this.man.rightArm,
      this.curRightWrist.x,
      this.curRightWrist.y,
      this.curRightWrist.z,
      targets3D.rightHandRot,
      rig2D.rightShape,
      isSigning,
      dt,
      rig2D.fingerspellLetter
    );

    // 3) Floating Question & Fingerspell Badges
    this.man.questionBadge.visible = Boolean(isSigning && rig2D.questionMark);
    if (this.man.questionBadge.visible) {
      this.man.questionBadge.position.y = 1.72 + Math.sin(stepPhase * Math.PI * 2) * 0.025;
    }

    if (isSigning && rig2D.fingerspellLetter) {
      this.man.letterBadge.visible = true;
      this.man.letterBadge.position.set(
        this.curRightWrist.x + 0.14,
        this.curRightWrist.y + 0.14,
        this.curRightWrist.z + 0.12
      );
      if (this.man.lastRenderedLetter !== rig2D.fingerspellLetter) {
        this.man.lastRenderedLetter = rig2D.fingerspellLetter;
        const lCtx = this.man.letterCanvas.getContext('2d');
        if (lCtx) {
          drawBadgeCanvas(lCtx, 160, rig2D.fingerspellLetter.slice(0, 2), '#0F766E', '#5EEAD4', '#FFFFFF');
          this.man.letterTexture.needsUpdate = true;
        }
      }
    } else {
      this.man.letterBadge.visible = false;
    }

    // 4) Smooth Exponentially Damped Camera Preset & Orbit
    this.orbitYaw = THREE.MathUtils.damp(this.orbitYaw, this.targetOrbitYaw, 7, dt);
    const radius = this.cameraPreset === 'closeup' ? 1.72 : 2.38;
    const camY = this.cameraPreset === 'closeup' ? 1.48 : 1.42;
    const lookY = this.cameraPreset === 'closeup' ? 1.38 : 1.28;

    _vCamTargetPos.set(Math.sin(this.orbitYaw) * radius, camY, Math.cos(this.orbitYaw) * radius);
    _vCamTargetLook.set(0, lookY, 0.05);

    this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, _vCamTargetPos.x, 7, dt);
    this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, _vCamTargetPos.y, 7, dt);
    this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, _vCamTargetPos.z, 7, dt);

    _vCamCurrentLook.x = THREE.MathUtils.damp(_vCamCurrentLook.x, _vCamTargetLook.x, 7, dt);
    _vCamCurrentLook.y = THREE.MathUtils.damp(_vCamCurrentLook.y, _vCamTargetLook.y, 7, dt);
    _vCamCurrentLook.z = THREE.MathUtils.damp(_vCamCurrentLook.z, _vCamTargetLook.z, 7, dt);
    this.camera.lookAt(_vCamCurrentLook);

    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Software-WebGL GPU sync pacing helper (required per Three.js skill).
   */
  afterDraw(cb: () => void, scheduleIdSetter: (id: number) => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync !== 'function') {
      scheduleIdSetter(window.setTimeout(cb, 80));
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.isDisposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        scheduleIdSetter(window.setTimeout(poll, 5));
      } else {
        if (sync) gl.deleteSync(sync);
        scheduleIdSetter(window.setTimeout(cb, 80));
      }
    };
    scheduleIdSetter(window.setTimeout(poll, 5));
  }

  /**
   * Exports a real shareable 3D AI Sign Man video (.webm / .mp4) with baked sign gloss & subtitles.
   */
  async export3DSignVideo(
    translation: SignTranslationResult,
    stepDurationMs = 1550
  ): Promise<{ blob: Blob; mimeType: string; extension: string; filename: string }> {
    if (typeof MediaRecorder === 'undefined') {
      throw new Error('Video recording export is not supported in this browser.');
    }

    const outCanvas = document.createElement('canvas');
    outCanvas.width = 640;
    outCanvas.height = 480;
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) throw new Error('Unable to initialize 3D video export canvas.');

    const captureCanvas = outCanvas as HTMLCanvasElement & {
      captureStream?: (fps?: number) => MediaStream;
    };
    if (typeof captureCanvas.captureStream !== 'function') {
      throw new Error('Canvas video capture is unavailable in this browser.');
    }

    const mimeCandidates = [
      'video/mp4;codecs=avc1.42E01E',
      'video/mp4',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
    ];
    const selectedMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';

    const stream = captureCanvas.captureStream(30);
    const recorder = selectedMime
      ? new MediaRecorder(stream, { mimeType: selectedMime, videoBitsPerSecond: 2_200_000 })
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
        reject(new Error('Failed to encode 3D sign language video.'));
      };
    });

    const steps = translation.steps;
    const safeTotal = Math.max(1, steps.length);
    const totalMs = safeTotal * stepDurationMs + 450;
    const startTs = performance.now();
    let prevTs = startTs;

    recorder.start(100);

    await new Promise<void>((resolve) => {
      const renderExportTick = () => {
        if (this.isDisposed) {
          resolve();
          return;
        }
        const now = performance.now();
        const elapsed = now - startTs;
        const deltaSec = Math.max(0.016, (now - prevTs) / 1000);
        prevTs = now;

        const clamped = Math.min(elapsed, totalMs);
        const seqElapsed = Math.min(clamped, safeTotal * stepDurationMs - 1);
        const stepIdx = Math.min(safeTotal - 1, Math.floor(seqElapsed / stepDurationMs));
        const stepPhase = (seqElapsed - stepIdx * stepDurationMs) / stepDurationMs;
        const activeStep = steps[stepIdx];

        // Render live 3D WebGL frame
        this.renderStep({
          translation,
          stepIndex: stepIdx,
          stepPhase: THREE.MathUtils.clamp(stepPhase, 0, 1),
          previousStep: stepIdx > 0 ? steps[stepIdx - 1] : undefined,
          deltaSec,
          idleTimeSec: elapsed / 1000,
          reducedMotion: false,
        });

        // Composite WebGL 3D Man + crisp subtitle/gloss overlay onto export canvas
        outCtx.fillStyle = '#0B1525';
        outCtx.fillRect(0, 0, 640, 480);
        outCtx.drawImage(this.renderer.domElement, 0, 0, 640, 426);

        // Top tag
        outCtx.fillStyle = 'rgba(241, 245, 249, 0.88)';
        outCtx.font = '600 13px system-ui, -apple-system, sans-serif';
        outCtx.textAlign = 'left';
        outCtx.fillText(`${translation.signSystem} · 3D AI SIGN MAN`, 16, 26);

        outCtx.textAlign = 'right';
        outCtx.fillStyle = 'rgba(148, 163, 184, 0.95)';
        outCtx.font = '600 13px ui-monospace, SFMono-Regular, Menlo, monospace';
        outCtx.fillText(`${stepIdx + 1} / ${safeTotal}`, 624, 26);

        // Bottom caption band
        outCtx.fillStyle = '#0F172A';
        outCtx.fillRect(0, 422, 640, 58);

        outCtx.textAlign = 'left';
        outCtx.fillStyle = '#5EEAD4';
        outCtx.font = '700 18px system-ui, -apple-system, sans-serif';
        outCtx.fillText((activeStep?.gloss || 'SIGN').slice(0, 34), 16, 447);

        outCtx.fillStyle = 'rgba(226, 232, 240, 0.92)';
        outCtx.font = '500 13px system-ui, -apple-system, sans-serif';
        const caption = activeStep?.spokenWord
          ? `“${activeStep.spokenWord}” · ${translation.originalSentence}`
          : translation.originalSentence;
        outCtx.fillText(caption.length > 58 ? `${caption.slice(0, 57)}…` : caption, 16, 468);

        // Progress hairline
        outCtx.fillStyle = 'rgba(148, 163, 184, 0.25)';
        outCtx.fillRect(0, 476, 640, 4);
        outCtx.fillStyle = '#14B8A6';
        outCtx.fillRect(0, 476, 640 * Math.min(1, clamped / totalMs), 4);

        if (elapsed < totalMs) {
          requestAnimationFrame(renderExportTick);
        } else {
          resolve();
        }
      };
      requestAnimationFrame(renderExportTick);
    });

    if (recorder.state !== 'inactive') {
      recorder.stop();
    }

    const blob = await stopped;
    const finalMime = blob.type || selectedMime || 'video/webm';
    const extension = finalMime.includes('mp4') ? 'mp4' : 'webm';
    const slug =
      translation.originalSentence
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 24) || '3d-sign-video';

    return {
      blob,
      mimeType: finalMime,
      extension,
      filename: `silentvoice-3d-man-${translation.signSystem.toLowerCase()}-${slug}.${extension}`,
    };
  }

  dispose(): void {
    this.isDisposed = true;
    this.resizeObserver.disconnect();
    this.envTexture.dispose();

    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Sprite) {
        if ('geometry' in obj && obj.geometry) {
          obj.geometry.dispose();
        }
        const mat = obj.material;
        if (Array.isArray(mat)) {
          mat.forEach((m) => {
            if ('map' in m && m.map) (m.map as THREE.Texture).dispose();
            m.dispose();
          });
        } else if (mat) {
          if ('map' in mat && mat.map) (mat.map as THREE.Texture).dispose();
          mat.dispose();
        }
      }
    });

    this.renderer.dispose();
  }
}
