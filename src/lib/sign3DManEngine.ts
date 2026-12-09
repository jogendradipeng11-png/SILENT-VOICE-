import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { SignPoseKey, SignStep, SignTranslationResult } from '../types';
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
  };
}

/**
 * Maps 2D parametric rig positions + pose depth semantics into true 3D signing space coordinates.
 */
function compute3DPoseTargets(pose: SignPoseKey, rig2D: SignerRigPose): Pose3DTargets {
  // Convert 2D stage (x: 0..400, y: 0..300) into 3D torso-centered coordinates
  const mapX = (px: number) => (px - 200) * 0.0044;
  const mapY = (py: number) => 1.54 - (py - 118) * 0.0042;

  let lz = 0.24;
  let rz = 0.26;
  let lPitch = -0.25;
  let rPitch = -0.25;
  let lYaw = 0.2;
  let rYaw = -0.2;

  switch (pose) {
    case 'namaste':
      lz = 0.28;
      rz = 0.28;
      lYaw = 1.2;
      rYaw = -1.2;
      break;
    case 'drink_water':
    case 'eat_food':
      rz = 0.22;
      rPitch = -0.5;
      rYaw = -0.7;
      break;
    case 'thank_you':
    case 'go_away':
    case 'point_you':
      rz = 0.42;
      rPitch = 0.45;
      break;
    case 'call_phone':
      rz = 0.12;
      rYaw = -0.8;
      break;
    case 'sleep':
      rz = 0.11;
      rYaw = -0.9;
      break;
    case 'point_self':
    case 'sorry':
    case 'love_heart':
      lz = 0.22;
      rz = 0.22;
      rPitch = -0.45;
      break;
    case 'wait_palm':
    case 'question':
    case 'open_explain':
      lz = 0.34;
      rz = 0.34;
      lPitch = 0.2;
      rPitch = 0.2;
      break;
    case 'help_lift':
      lz = 0.32;
      rz = 0.33;
      lPitch = 0.9;
      break;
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

/**
 * Applies true 3D 5-finger articulation for every Sign Language HandShape.
 */
function applyHandShape3D(hand: HandRig3D, shape: HandShape, side: 'left' | 'right'): void {
  const m = side === 'left' ? -1 : 1;

  const setFinger = (f: FingerRig, baseCurl: number, tipCurl: number, spreadZ = 0) => {
    f.root.rotation.x = baseCurl;
    f.root.rotation.z = spreadZ * m;
    f.tip.rotation.x = tipCurl;
  };

  switch (shape) {
    case 'fist':
      hand.thumb.root.rotation.set(0.7, -0.3 * m, 0.25 * m);
      hand.thumb.tip.rotation.x = 0.65;
      setFinger(hand.index, 1.35, 1.3, 0);
      setFinger(hand.middle, 1.4, 1.35, 0);
      setFinger(hand.ring, 1.4, 1.35, 0);
      setFinger(hand.pinky, 1.35, 1.3, 0);
      break;

    case 'thumb':
      hand.thumb.root.rotation.set(-0.25, 0.1 * m, 0.65 * m);
      hand.thumb.tip.rotation.x = 0.05;
      setFinger(hand.index, 1.35, 1.3, 0);
      setFinger(hand.middle, 1.4, 1.35, 0);
      setFinger(hand.ring, 1.4, 1.35, 0);
      setFinger(hand.pinky, 1.35, 1.3, 0);
      break;

    case 'point':
      hand.thumb.root.rotation.set(0.65, -0.35 * m, 0.25 * m);
      hand.thumb.tip.rotation.x = 0.55;
      setFinger(hand.index, 0.04, 0.04, 0);
      setFinger(hand.middle, 1.35, 1.3, 0);
      setFinger(hand.ring, 1.38, 1.3, 0);
      setFinger(hand.pinky, 1.35, 1.25, 0);
      break;

    case 'phone':
      hand.thumb.root.rotation.set(-0.2, 0.1 * m, 0.95 * m);
      hand.thumb.tip.rotation.x = 0.05;
      setFinger(hand.index, 1.35, 1.3, 0);
      setFinger(hand.middle, 1.4, 1.35, 0);
      setFinger(hand.ring, 1.38, 1.35, 0);
      setFinger(hand.pinky, 0.08, 0.06, -0.35);
      break;

    case 'cup':
      hand.thumb.root.rotation.set(0.45, -0.2 * m, 0.55 * m);
      hand.thumb.tip.rotation.x = 0.45;
      setFinger(hand.index, 0.68, 0.72, 0);
      setFinger(hand.middle, 0.72, 0.75, 0);
      setFinger(hand.ring, 0.72, 0.75, 0);
      setFinger(hand.pinky, 0.68, 0.7, 0);
      break;

    case 'pinch':
      hand.thumb.root.rotation.set(0.85, -0.35 * m, 0.35 * m);
      hand.thumb.tip.rotation.x = 0.3;
      setFinger(hand.index, 0.9, 0.45, 0.08);
      setFinger(hand.middle, 0.95, 0.45, 0.03);
      setFinger(hand.ring, 1.0, 0.45, -0.04);
      setFinger(hand.pinky, 1.0, 0.45, -0.08);
      break;

    case 'flat':
    case 'namaste':
      hand.thumb.root.rotation.set(0.12, -0.25 * m, 0.22 * m);
      hand.thumb.tip.rotation.x = 0.05;
      setFinger(hand.index, 0.05, 0.04, 0.01);
      setFinger(hand.middle, 0.05, 0.04, 0);
      setFinger(hand.ring, 0.05, 0.04, -0.01);
      setFinger(hand.pinky, 0.06, 0.04, -0.02);
      break;

    case 'fingerspell':
      hand.thumb.root.rotation.set(0.25, -0.2 * m, 0.45 * m);
      hand.thumb.tip.rotation.x = 0.2;
      setFinger(hand.index, 0.15, 0.12, 0.14);
      setFinger(hand.middle, 0.18, 0.12, 0.04);
      setFinger(hand.ring, 0.65, 0.6, -0.04);
      setFinger(hand.pinky, 0.75, 0.65, -0.1);
      break;

    case 'open':
    default:
      hand.thumb.root.rotation.set(0.1, 0.05 * m, 0.68 * m);
      hand.thumb.tip.rotation.x = 0.08;
      setFinger(hand.index, 0.08, 0.08, 0.16);
      setFinger(hand.middle, 0.07, 0.07, 0.04);
      setFinger(hand.ring, 0.09, 0.08, -0.06);
      setFinger(hand.pinky, 0.12, 0.1, -0.18);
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
  isActiveAccent: boolean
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

  // Position & orient hand
  arm.hand.group.position.copy(_vTarget);
  arm.hand.group.rotation.set(handRot[0], handRot[1], handRot[2]);
  applyHandShape3D(arm.hand, shape, arm.side);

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
    let rig2D: SignerRigPose;

    if (translation && translation.steps.length > 0) {
      const step = translation.steps[Math.min(stepIndex, translation.steps.length - 1)];
      activePose = step.pose;
      rig2D = evaluatePoseRig(step.pose, reducedMotion ? 0.5 : stepPhase, step.fingerspellLetters);
      if (previousStep && stepPhase < 0.22 && !reducedMotion) {
        const prevRig = evaluatePoseRig(previousStep.pose, 0.98, previousStep.fingerspellLetters);
        rig2D = interpolateRigs(prevRig, rig2D, stepPhase / 0.22);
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

    // Eyebrows (raised for questions/warmth, furrowed for WH-questions & pain)
    const browY = 0.066 + rig2D.browLift * 0.012;
    const browAngle = rig2D.browLift < 0 ? -rig2D.browLift * 0.28 : -rig2D.browLift * 0.08;
    this.man.leftBrow.position.y = browY;
    this.man.rightBrow.position.y = browY;
    this.man.leftBrow.rotation.z = Math.PI / 2 - browAngle;
    this.man.rightBrow.rotation.z = Math.PI / 2 + browAngle;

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
    const targets3D = compute3DPoseTargets(activePose, rig2D);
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
      isSigning
    );
    updateArm3D(
      this.man.rightArm,
      this.curRightWrist.x,
      this.curRightWrist.y,
      this.curRightWrist.z,
      targets3D.rightHandRot,
      rig2D.rightShape,
      isSigning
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
