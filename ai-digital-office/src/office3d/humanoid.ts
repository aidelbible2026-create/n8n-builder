import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { Appearance } from '../../shared/agents';

/**
 * Humanoid rig abstraction.
 *
 *  - PROXY  : procedurally modelled temporary human (built here, no external asset).
 *  - GLB    : a rigged human model (Mixamo-standard bone names) dropped into
 *             public/assets/characters/<AGENT>.glb — e.g. a photoreal character
 *             exported from Character Creator / Mixamo / MetaHuman→Blender.
 *
 * Both are driven by the SAME procedural animation code (pose.ts). Bone deltas
 * are expressed in model space relative to a T-pose and retargeted per bone with
 *   q_local = R_local · W_rest⁻¹ · D · W_rest
 */

export const BONES = [
  'hips', 'spine', 'chest', 'neck', 'head',
  'lUpperArm', 'lForeArm', 'lHand', 'rUpperArm', 'rForeArm', 'rHand',
  'lThigh', 'lShin', 'lFoot', 'rThigh', 'rShin', 'rFoot',
] as const;
export type BoneName = (typeof BONES)[number];

const MIXAMO: Record<BoneName, string[]> = {
  hips: ['Hips'], spine: ['Spine'], chest: ['Spine2', 'Spine1'], neck: ['Neck'], head: ['Head'],
  lUpperArm: ['LeftArm'], lForeArm: ['LeftForeArm'], lHand: ['LeftHand'],
  rUpperArm: ['RightArm'], rForeArm: ['RightForeArm'], rHand: ['RightHand'],
  lThigh: ['LeftUpLeg'], lShin: ['LeftLeg'], lFoot: ['LeftFoot'],
  rThigh: ['RightUpLeg'], rShin: ['RightLeg'], rFoot: ['RightFoot'],
};

export interface FaceRig {
  mouth?: THREE.Object3D;
  lids?: THREE.Object3D[];
  jawMorph?: { mesh: THREE.Mesh; index: number };
  /** jaw bone of a GLB rig (rotated about the model X axis to open the mouth) */
  jawBone?: { bone: THREE.Object3D; restLocal: THREE.Quaternion; restWorld: THREE.Quaternion; restWorldInv: THREE.Quaternion };
  /** upper-eyelid bones of a GLB rig (moved down to blink) */
  lidBones?: { bone: THREE.Object3D; rest: THREE.Vector3; parent: THREE.Object3D }[];
}

export interface HumanoidRig {
  kind: 'proxy' | 'glb';
  root: THREE.Group; // positioned/rotated in the world by the controller
  bones: Record<BoneName, THREE.Object3D>;
  restLocal: Record<BoneName, THREE.Quaternion>;
  restWorld: Record<BoneName, THREE.Quaternion>; // relative to root
  restWorldInv: Record<BoneName, THREE.Quaternion>;
  hipsRestModel: THREE.Vector3; // hips position in root space
  hipsParentInv: THREE.Matrix4; // root space → hips parent local
  standingHipY: number;
  height: number;
  face: FaceRig;
  props: { doc?: THREE.Object3D; pen?: THREE.Object3D };
  pickables: THREE.Object3D[];
}

// ───────────────────────────── materials
function skinMat(color: string) {
  return new THREE.MeshPhysicalMaterial({ color, roughness: 0.52, metalness: 0, sheen: 0.25, sheenColor: new THREE.Color('#ffb59a'), sheenRoughness: 0.6, clearcoat: 0.04, clearcoatRoughness: 0.6 });
}
function fabricMat(color: string, rough = 0.82) {
  return new THREE.MeshPhysicalMaterial({ color, roughness: rough, metalness: 0, sheen: 0.6, sheenColor: new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.25), sheenRoughness: 0.8 });
}
function hairMat(color: string) {
  return new THREE.MeshPhysicalMaterial({ color, roughness: 0.42, metalness: 0.0, sheen: 1.0, sheenColor: new THREE.Color(color).lerp(new THREE.Color('#9a7b62'), 0.5), sheenRoughness: 0.35, clearcoat: 0.25, clearcoatRoughness: 0.45 });
}

// ───────────────────────────── geometry helpers
/** Capsule-like tapered limb along -Y from origin with length L (radii r0 top, r1 bottom). */
function limbGeo(L: number, r0: number, r1: number, seg = 14) {
  const pts: THREE.Vector2[] = [];
  const n = 8;
  for (let i = 0; i <= n; i++) { const a = (Math.PI / 2) * (i / n); pts.push(new THREE.Vector2(Math.sin(a) * r0, Math.cos(a) * r0)); }
  // belly of the muscle
  pts.push(new THREE.Vector2(r0 * 1.04, -L * 0.25));
  pts.push(new THREE.Vector2((r0 + r1) * 0.52, -L * 0.6));
  for (let i = 0; i <= n; i++) { const a = (Math.PI / 2) * (i / n); pts.push(new THREE.Vector2(Math.cos(a) * r1, -L - Math.sin(a) * r1)); }
  // Lathe expects increasing y? It doesn't matter for rendering; flip to keep normals outward
  pts.reverse();
  const g = new THREE.LatheGeometry(pts, seg);
  g.computeVertexNormals();
  return g;
}

/** Elliptical torso segment lathe between y0..y1 with given (rx at y) profile. */
function torsoGeo(profile: [number, number][], depthRatio: number, seg = 24) {
  const pts = profile.map(([y, r]) => new THREE.Vector2(r, y));
  const g = new THREE.LatheGeometry(pts, seg);
  g.scale(1, 1, depthRatio);
  g.computeVertexNormals();
  return g;
}

function mesh(g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D, pos?: [number, number, number], rot?: [number, number, number], scale?: [number, number, number]) {
  const o = new THREE.Mesh(g, m);
  o.castShadow = true;
  o.receiveShadow = true;
  if (pos) o.position.set(...pos);
  if (rot) o.rotation.set(...rot);
  if (scale) o.scale.set(...scale);
  parent.add(o);
  return o;
}

// ───────────────────────────── PROXY human
export function createProxyHumanoid(ap: Appearance): HumanoidRig {
  const H = ap.height;
  const b = ap.build;
  const fem = ap.gender === 'female';
  const root = new THREE.Group();
  root.name = 'humanoid-proxy';

  const skin = skinMat(ap.skin);
  const top = fabricMat(ap.top, 0.7);
  const jacket = ap.jacket ? fabricMat(ap.jacket, 0.85) : null;
  const bottom = fabricMat(ap.bottom, 0.85);
  const shoe = new THREE.MeshPhysicalMaterial({ color: ap.shoes, roughness: 0.35, clearcoat: 0.6, clearcoatRoughness: 0.25 });
  const hair = hairMat(ap.hairColor);
  const tights = fabricMat(fem && ap.skirt ? '#2a2420' : ap.skin, 0.6);
  const sleeve = jacket ?? top;

  const mk = (name: BoneName, parent: THREE.Object3D, x: number, y: number, z = 0) => {
    const o = new THREE.Object3D();
    o.name = name;
    o.position.set(x, y, z);
    parent.add(o);
    return o;
  };

  const hipY = 0.53 * H;
  const hips = mk('hips', root, 0, hipY);
  const spine = mk('spine', hips, 0, 0.06 * H);
  const chest = mk('chest', spine, 0, 0.13 * H);
  const neck = mk('neck', chest, 0, 0.11 * H);
  const head = mk('head', neck, 0, 0.045 * H);
  const shX = (fem ? 0.105 : 0.117) * H * b;
  const lUpperArm = mk('lUpperArm', chest, shX, 0.093 * H);
  const lForeArm = mk('lForeArm', lUpperArm, 0.172 * H, 0);
  const lHand = mk('lHand', lForeArm, 0.152 * H, 0);
  const rUpperArm = mk('rUpperArm', chest, -shX, 0.093 * H);
  const rForeArm = mk('rForeArm', rUpperArm, -0.172 * H, 0);
  const rHand = mk('rHand', rForeArm, -0.152 * H, 0);
  const hipX = (fem ? 0.058 : 0.055) * H * b;
  const lThigh = mk('lThigh', hips, hipX, -0.02 * H);
  const lShin = mk('lShin', lThigh, 0, -0.225 * H);
  const lFoot = mk('lFoot', lShin, 0, -0.24 * H);
  const rThigh = mk('rThigh', hips, -hipX, -0.02 * H);
  const rShin = mk('rShin', rThigh, 0, -0.225 * H);
  const rFoot = mk('rFoot', rShin, 0, -0.24 * H);

  // ── torso
  const waist = (fem ? 0.072 : 0.082) * H * b;
  const chestR = (fem ? 0.088 : 0.1) * H * b;
  const hipR = (fem ? 0.098 : 0.09) * H * b;
  const torsoMat = jacket ?? top;
  // pelvis (in hips space)
  mesh(torsoGeo([[-0.075 * H, 0.001], [-0.07 * H, hipR * 0.75], [-0.04 * H, hipR], [0.0, hipR * 0.98], [0.04 * H, waist * 1.02], [0.075 * H, waist]], 0.72), ap.skirt ? bottom : bottom, hips);
  // belt
  mesh(new THREE.TorusGeometry(waist * 1.0, 0.006 * H, 6, 28), new THREE.MeshStandardMaterial({ color: '#1b1714', roughness: 0.4 }), hips, [0, 0.055 * H, 0], [Math.PI / 2, 0, 0], [1, 0.72, 1]);
  // abdomen (spine space)
  mesh(torsoGeo([[-0.03 * H, waist * 1.01], [0.04 * H, waist * 1.03], [0.1 * H, chestR * 0.93], [0.15 * H, chestR]], 0.68), torsoMat, spine);
  // chest (chest space)
  const chestProfile: [number, number][] = [[-0.03 * H, chestR * 0.98], [0.02 * H, chestR * 1.02], [0.06 * H, chestR * 1.0], [0.09 * H, chestR * 0.86], [0.105 * H, chestR * 0.55], [0.112 * H, 0.03 * H]];
  mesh(torsoGeo(chestProfile, 0.66), torsoMat, chest);
  // shoulder caps
  for (const s of [1, -1]) mesh(new THREE.SphereGeometry(0.036 * H * b, 16, 12), torsoMat, chest, [s * shX * 0.93, 0.087 * H, 0], undefined, [1.05, 0.85, 0.95]);
  if (fem) {
    for (const s of [1, -1]) mesh(new THREE.SphereGeometry(0.034 * H, 16, 12), torsoMat, chest, [s * 0.04 * H, 0.03 * H, chestR * 0.5], undefined, [1, 0.9, 0.7]);
  }
  if (jacket) {
    // shirt V / collar visible under the jacket
    const v = mesh(new THREE.PlaneGeometry(0.055 * H, 0.12 * H), top, chest, [0, 0.045 * H, chestR * 0.67 + 0.002], [-0.12, 0, 0]);
    v.castShadow = false;
    for (const s of [1, -1]) mesh(new RoundedBoxGeometry(0.06 * H, 0.012 * H, 0.012 * H, 2, 0.004), jacket, chest, [s * 0.03 * H, 0.06 * H, chestR * 0.68], [0.1, 0, s * 1.1]);
  }
  // collar
  mesh(new THREE.CylinderGeometry(0.036 * H, 0.043 * H, 0.03 * H, 20, 1, true), top, chest, [0, 0.112 * H, 0.002]);

  // ── neck & head
  mesh(new THREE.CylinderGeometry(0.03 * H, 0.034 * H, 0.07 * H, 16), skin, neck, [0, 0.02 * H, 0]);
  const hr = 0.06 * H;
  const fw = ap.faceWidth;
  const skull = mesh(new THREE.SphereGeometry(hr, 32, 24), skin, head, [0, 0.06 * H, -0.004 * H], undefined, [0.86 * fw, 1.1, 0.98]);
  // jaw / chin
  mesh(new THREE.SphereGeometry(hr * 0.72, 24, 16), skin, head, [0, 0.032 * H, 0.012 * H], undefined, [(fem ? 0.9 : 1.0) * fw, 0.75, 0.95]);
  // cheeks
  for (const s of [1, -1]) mesh(new THREE.SphereGeometry(hr * 0.32, 14, 10), skin, head, [s * hr * 0.42 * fw, 0.05 * H, hr * 0.62], undefined, [1, 0.8, 0.7]);
  // nose
  mesh(new THREE.ConeGeometry(hr * 0.13, hr * 0.38, 10), skin, head, [0, 0.058 * H, hr * 0.95], [Math.PI / 2 - 0.35, 0, 0], [1, 1, 0.9]);
  mesh(new THREE.SphereGeometry(hr * 0.11, 10, 8), skin, head, [0, 0.05 * H, hr * 1.0]);
  // ears
  for (const s of [1, -1]) mesh(new THREE.SphereGeometry(hr * 0.2, 12, 10), skin, head, [s * hr * 0.88 * fw, 0.06 * H, 0], undefined, [0.35, 1, 0.65]);
  // eyes
  const white = new THREE.MeshPhysicalMaterial({ color: '#f4f1ec', roughness: 0.15, clearcoat: 1 });
  const iris = new THREE.MeshPhysicalMaterial({ color: '#2a1a12', roughness: 0.1, clearcoat: 1 });
  const lids: THREE.Object3D[] = [];
  for (const s of [1, -1]) {
    const eye = new THREE.Group();
    eye.position.set(s * hr * 0.34 * fw, 0.068 * H, hr * 0.78);
    head.add(eye);
    mesh(new THREE.SphereGeometry(hr * 0.13, 16, 12), white, eye, [0, 0, 0], undefined, [1.15, 0.72, 0.6]);
    mesh(new THREE.SphereGeometry(hr * 0.072, 14, 10), iris, eye, [0, 0, hr * 0.06], undefined, [1, 1, 0.5]);
    const lid = mesh(new THREE.SphereGeometry(hr * 0.15, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), skin, eye, [0, 0, 0.002], [0.25, 0, 0], [1.12, 0.6, 0.7]);
    lid.scale.y = 0.15;
    lids.push(lid);
    // brow
    mesh(new RoundedBoxGeometry(hr * 0.36, hr * (fem ? 0.04 : 0.065), hr * 0.06, 2, hr * 0.015), hair, head, [s * hr * 0.36 * fw, 0.083 * H, hr * 0.86], [0, 0, s * (fem ? -0.08 : -0.03)]);
  }
  // lips / mouth
  const mouth = new THREE.Group();
  mouth.position.set(0, 0.036 * H, hr * 0.86);
  head.add(mouth);
  mesh(new THREE.CapsuleGeometry(hr * 0.035, hr * 0.22, 4, 10), new THREE.MeshPhysicalMaterial({ color: fem ? '#b5545a' : '#a86058', roughness: 0.35, clearcoat: 0.4 }), mouth, [0, 0, 0], [0, 0, Math.PI / 2]);
  const inner = mesh(new THREE.SphereGeometry(hr * 0.1, 12, 8), new THREE.MeshStandardMaterial({ color: '#3a1414', roughness: 0.9 }), mouth, [0, -hr * 0.02, -hr * 0.03], undefined, [1.3, 0.1, 0.5]);
  inner.name = 'mouthInner';

  // glasses
  if (ap.glasses) {
    const gm = new THREE.MeshStandardMaterial({ color: '#141414', roughness: 0.3, metalness: 0.6 });
    for (const s of [1, -1]) mesh(new THREE.TorusGeometry(hr * 0.17, hr * 0.016, 6, 20), gm, head, [s * hr * 0.34 * fw, 0.068 * H, hr * 0.95], undefined, [1.15, 0.85, 1]);
    mesh(new THREE.CylinderGeometry(hr * 0.012, hr * 0.012, hr * 0.22, 6), gm, head, [0, 0.07 * H, hr * 0.97], [0, 0, Math.PI / 2]);
    for (const s of [1, -1]) mesh(new THREE.CylinderGeometry(hr * 0.01, hr * 0.01, hr * 0.85, 6), gm, head, [s * hr * 0.55 * fw, 0.07 * H, hr * 0.5], [Math.PI / 2, 0, 0]);
  }

  // hair
  buildHair(ap, head, hr, H, hair);

  // ── arms
  const uaL = 0.172 * H, faL = 0.152 * H;
  const armR = (fem ? 0.024 : 0.028) * H * b;
  for (const [ua, fa, hand, s] of [[lUpperArm, lForeArm, lHand, 1], [rUpperArm, rForeArm, rHand, -1]] as const) {
    const g1 = limbGeo(uaL, armR, armR * 0.82); g1.rotateZ(s * Math.PI / 2);
    mesh(g1, sleeve, ua);
    const g2 = limbGeo(faL, armR * 0.86, armR * 0.62); g2.rotateZ(s * Math.PI / 2);
    mesh(g2, sleeve, fa);
    // cuff
    mesh(new THREE.CylinderGeometry(armR * 0.66, armR * 0.66, 0.012 * H, 12), top, fa, [s * faL * 0.97, 0, 0], [0, 0, Math.PI / 2]);
    // hand: palm + fingers + thumb
    const palm = new RoundedBoxGeometry(0.055 * H, 0.016 * H, 0.05 * H, 3, 0.007 * H);
    mesh(palm, skin, hand, [s * 0.03 * H, -0.002 * H, 0]);
    const fingers = new RoundedBoxGeometry(0.045 * H, 0.012 * H, 0.046 * H, 3, 0.006 * H);
    const f = mesh(fingers, skin, hand, [s * 0.075 * H, -0.006 * H, 0.0], [0, 0, s * -0.35]);
    f.name = 'fingers';
    mesh(new THREE.CapsuleGeometry(0.0075 * H, 0.03 * H, 4, 8), skin, hand, [s * 0.03 * H, -0.004 * H, 0.03 * H], [Math.PI / 2, s * -0.7, 0]);
  }

  // ── legs
  const thL = 0.225 * H, shL = 0.24 * H;
  const legR = (fem ? 0.05 : 0.048) * H * b;
  for (const [th, sh, ft] of [[lThigh, lShin, lFoot], [rThigh, rShin, rFoot]] as const) {
    if (ap.skirt) {
      mesh(limbGeo(thL * 0.9, legR * 1.25, legR * 1.05), bottom, th, [0, 0.01 * H, 0]);
      mesh(limbGeo(thL, legR * 0.9, legR * 0.64), tights, th);
      mesh(limbGeo(shL, legR * 0.62, legR * 0.38), tights, sh);
    } else {
      mesh(limbGeo(thL, legR * 1.02, legR * 0.7), bottom, th);
      mesh(limbGeo(shL, legR * 0.72, legR * 0.5), bottom, sh);
    }
    // shoe
    mesh(new RoundedBoxGeometry(0.058 * H, 0.045 * H, 0.15 * H, 3, 0.018 * H), shoe, ft, [0, -0.025 * H, 0.035 * H]);
    if (fem && ap.skirt) mesh(new THREE.CylinderGeometry(0.004 * H, 0.004 * H, 0.03 * H, 6), shoe, ft, [0, -0.04 * H, -0.03 * H]);
  }
  if (ap.skirt) {
    // skirt band around the hips, sits over the thigh sleeves
    mesh(torsoGeo([[-0.11 * H, hipR * 1.12], [-0.05 * H, hipR * 1.04], [0.0, hipR * 0.98], [0.05 * H, waist * 1.05]], 0.78), bottom, hips);
  }

  // props (document held when reading / writing)
  const doc = new THREE.Group();
  const paper = mesh(new THREE.PlaneGeometry(0.21, 0.297), new THREE.MeshStandardMaterial({ color: '#fbfaf6', roughness: 0.9, side: THREE.DoubleSide }), doc);
  paper.rotation.x = -Math.PI / 2;
  const lines = mesh(new THREE.PlaneGeometry(0.16, 0.2), new THREE.MeshBasicMaterial({ map: docTexture(), transparent: true, side: THREE.DoubleSide }), doc, [0, 0.001, 0], [-Math.PI / 2, 0, 0]);
  lines.castShadow = false;
  doc.visible = false;
  root.add(doc);

  const bones = { hips, spine, chest, neck, head, lUpperArm, lForeArm, lHand, rUpperArm, rForeArm, rHand, lThigh, lShin, lFoot, rThigh, rShin, rFoot } as Record<BoneName, THREE.Object3D>;
  const pickables: THREE.Object3D[] = [];
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) pickables.push(o); });
  return finalizeRig('proxy', root, bones, H, { mouth, lids }, { doc }, pickables);
}

let _docTex: THREE.Texture | null = null;
function docTexture() {
  if (_docTex) return _docTex;
  const c = document.createElement('canvas');
  c.width = 128; c.height = 160;
  const g = c.getContext('2d')!;
  g.fillStyle = '#334155';
  g.fillRect(8, 8, 80, 8);
  g.fillStyle = '#94a3b8';
  for (let y = 26; y < 150; y += 10) g.fillRect(8, y, 60 + ((y * 37) % 50), 4);
  _docTex = new THREE.CanvasTexture(c);
  _docTex.colorSpace = THREE.SRGBColorSpace;
  return _docTex;
}

function buildHair(ap: Appearance, head: THREE.Object3D, hr: number, H: number, mat: THREE.Material) {
  const fw = ap.faceWidth;
  const cap = (scale: [number, number, number], pos: [number, number, number], thetaLen = Math.PI * 0.55, rot?: [number, number, number]) =>
    mesh(new THREE.SphereGeometry(hr, 32, 20, 0, Math.PI * 2, 0, thetaLen), mat, head, pos, rot, scale);
  const baseY = 0.062 * H;
  switch (ap.hairStyle) {
    case 'short_side': {
      cap([0.92 * fw, 1.18, 1.05], [0, baseY, -0.006 * H], Math.PI * 0.52, [-0.25, 0, 0]);
      // side part volume on top
      mesh(new THREE.SphereGeometry(hr * 0.75, 20, 12), mat, head, [hr * 0.1, baseY + hr * 0.72, hr * 0.2], [0, 0, -0.15], [1.2, 0.45, 1.05]);
      // back & sides (short)
      mesh(new THREE.SphereGeometry(hr * 0.98, 24, 16), mat, head, [0, baseY - hr * 0.05, -hr * 0.18], undefined, [0.92 * fw, 1.02, 0.88]);
      break;
    }
    case 'short_crop': {
      cap([0.9 * fw, 1.14, 1.03], [0, baseY, -0.004 * H], Math.PI * 0.5, [-0.2, 0, 0]);
      mesh(new THREE.SphereGeometry(hr * 0.97, 24, 16), mat, head, [0, baseY - hr * 0.06, -hr * 0.2], undefined, [0.91 * fw, 1.0, 0.86]);
      break;
    }
    case 'two_block': {
      cap([0.9 * fw, 1.2, 1.04], [0, baseY + hr * 0.04, -0.004 * H], Math.PI * 0.45, [-0.3, 0, 0]);
      // fringe falling to the forehead
      mesh(new THREE.SphereGeometry(hr * 0.7, 20, 12), mat, head, [0, baseY + hr * 0.5, hr * 0.55], [0.5, 0, 0], [1.15, 0.38, 0.6]);
      mesh(new THREE.SphereGeometry(hr * 0.95, 24, 16), mat, head, [0, baseY - hr * 0.1, -hr * 0.22], undefined, [0.89 * fw, 0.95, 0.84]);
      break;
    }
    case 'long_straight': {
      cap([0.95 * fw, 1.2, 1.08], [0, baseY, -0.004 * H], Math.PI * 0.56, [-0.18, 0, 0]);
      // long fall behind and over the shoulders
      const back = new RoundedBoxGeometry(hr * 1.75 * fw, hr * 3.0, hr * 0.5, 4, hr * 0.22);
      mesh(back, mat, head, [0, baseY - hr * 1.15, -hr * 0.62], [0.08, 0, 0]);
      for (const s of [1, -1]) mesh(new RoundedBoxGeometry(hr * 0.42, hr * 2.0, hr * 0.62, 3, hr * 0.18), mat, head, [s * hr * 0.82 * fw, baseY - hr * 0.75, -hr * 0.05], [0.05, 0, s * 0.05]);
      // fringe
      mesh(new THREE.SphereGeometry(hr * 0.7, 20, 12), mat, head, [hr * 0.15, baseY + hr * 0.55, hr * 0.5], [0.6, 0, -0.2], [1.2, 0.32, 0.55]);
      break;
    }
    case 'bob': {
      cap([0.98 * fw, 1.2, 1.08], [0, baseY, -0.004 * H], Math.PI * 0.58, [-0.15, 0, 0]);
      mesh(new THREE.SphereGeometry(hr * 1.08, 28, 18, 0, Math.PI * 2, Math.PI * 0.3, Math.PI * 0.45), mat, head, [0, baseY - hr * 0.1, -hr * 0.05], undefined, [0.98 * fw, 1.15, 1.05]);
      mesh(new THREE.SphereGeometry(hr * 0.72, 20, 12), mat, head, [0, baseY + hr * 0.5, hr * 0.55], [0.55, 0, 0], [1.25, 0.3, 0.6]);
      break;
    }
    case 'ponytail':
    case 'low_bun': {
      cap([0.93 * fw, 1.16, 1.06], [0, baseY, -0.004 * H], Math.PI * 0.55, [-0.15, 0, 0]);
      mesh(new THREE.SphereGeometry(hr * 0.97, 24, 16), mat, head, [0, baseY - hr * 0.02, -hr * 0.12], undefined, [0.92 * fw, 1.03, 0.92]);
      if (ap.hairStyle === 'low_bun') mesh(new THREE.SphereGeometry(hr * 0.38, 18, 14), mat, head, [0, baseY - hr * 0.55, -hr * 1.02], undefined, [1.1, 0.95, 0.85]);
      else mesh(new THREE.CapsuleGeometry(hr * 0.2, hr * 1.4, 6, 12), mat, head, [0, baseY - hr * 0.6, -hr * 1.0], [0.25, 0, 0]);
      break;
    }
  }
}

// ───────────────────────────── rest-pose bookkeeping
function finalizeRig(kind: HumanoidRig['kind'], root: THREE.Group, bones: Record<BoneName, THREE.Object3D>, height: number, face: FaceRig, props: HumanoidRig['props'], pickables: THREE.Object3D[]): HumanoidRig {
  root.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const restLocal = {} as Record<BoneName, THREE.Quaternion>;
  const restWorld = {} as Record<BoneName, THREE.Quaternion>;
  const restWorldInv = {} as Record<BoneName, THREE.Quaternion>;
  const tmp = new THREE.Matrix4(), p = new THREE.Vector3(), s = new THREE.Vector3(), q = new THREE.Quaternion();
  for (const n of BONES) {
    const bone = bones[n];
    restLocal[n] = bone.quaternion.clone();
    tmp.multiplyMatrices(rootInv, bone.matrixWorld).decompose(p, q, s);
    restWorld[n] = q.clone();
    restWorldInv[n] = q.clone().invert();
  }
  const hipsRestModel = new THREE.Vector3();
  tmp.multiplyMatrices(rootInv, bones.hips.matrixWorld).decompose(hipsRestModel, q, s);
  const hipsParentInv = new THREE.Matrix4().multiplyMatrices(rootInv, bones.hips.parent!.matrixWorld).invert();
  return { kind, root, bones, restLocal, restWorld, restWorldInv, hipsRestModel, hipsParentInv, standingHipY: hipsRestModel.y, height, face, props, pickables };
}

// ───────────────────────────── GLB loader (Mixamo-standard or 3ds Max Biped rigs)
/** 3ds Max "Biped" names (Microsoft Rocketbox avatars). GLTFLoader turns spaces into underscores. */
const BIPED: Record<BoneName, string[]> = {
  hips: ['Bip01_Pelvis'], spine: ['Bip01_Spine'], chest: ['Bip01_Spine2', 'Bip01_Spine1'], neck: ['Bip01_Neck'], head: ['Bip01_Head'],
  lUpperArm: ['Bip01_L_UpperArm'], lForeArm: ['Bip01_L_Forearm'], lHand: ['Bip01_L_Hand'],
  rUpperArm: ['Bip01_R_UpperArm'], rForeArm: ['Bip01_R_Forearm'], rHand: ['Bip01_R_Hand'],
  lThigh: ['Bip01_L_Thigh'], lShin: ['Bip01_L_Calf'], lFoot: ['Bip01_L_Foot'],
  rThigh: ['Bip01_R_Thigh'], rShin: ['Bip01_R_Calf'], rFoot: ['Bip01_R_Foot'],
};

const loader = new GLTFLoader();
const glbCache = new Map<string, Promise<THREE.Group | null>>();

function rootSpacePos(o: THREE.Object3D, rootInv: THREE.Matrix4, out = new THREE.Vector3()) {
  return out.setFromMatrixPosition(o.matrixWorld).applyMatrix4(rootInv);
}

/** Rotate `bone` (about its own origin) so that the direction bone→child points along `target` (root space). */
function aimBone(root: THREE.Object3D, bone: THREE.Object3D, child: THREE.Object3D, target: THREE.Vector3) {
  root.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const dir = rootSpacePos(child, rootInv).sub(rootSpacePos(bone, rootInv));
  if (dir.lengthSq() < 1e-8) return;
  const qAlign = new THREE.Quaternion().setFromUnitVectors(dir.normalize(), target);
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), s = new THREE.Vector3();
  const qBone = new THREE.Quaternion(), qParent = new THREE.Quaternion();
  m.multiplyMatrices(rootInv, bone.matrixWorld).decompose(p, qBone, s);
  m.multiplyMatrices(rootInv, bone.parent!.matrixWorld).decompose(p, qParent, s);
  bone.quaternion.copy(qParent.invert().multiply(qAlign).multiply(qBone));
}

export function loadGlbHumanoid(url: string, ap: Appearance): Promise<HumanoidRig | null> {
  if (!glbCache.has(url)) {
    glbCache.set(url, new Promise((res) => {
      fetch(url, { method: 'HEAD' }).then((r) => {
        if (!r.ok || (r.headers.get('content-type') || '').includes('text/html')) return res(null);
        loader.load(url, (gltf) => res(gltf.scene as THREE.Group), undefined, () => res(null));
      }).catch(() => res(null));
    }));
  }
  return glbCache.get(url)!.then((scene) => {
    if (!scene) return null;
    const model = SkeletonUtils.clone(scene) as THREE.Group;
    const found = {} as Record<BoneName, THREE.Object3D>;
    const all: THREE.Object3D[] = [];
    model.traverse((o) => all.push(o));
    const byName = (nm: string) => all.find((x) => x.name === nm);
    const biped = !!byName('Bip01_Pelvis');
    for (const n of BONES) {
      for (const cand of (biped ? BIPED : MIXAMO)[n]) {
        const o = biped ? byName(cand) : all.find((x) => x.name.replace(/^mixamorig[:_]?/i, '') === cand);
        if (o) { found[n] = o; break; }
      }
      if (!found[n]) { console.warn(`[humanoid] ${url}: bone ${n} not found, falling back to proxy`); return null; }
    }
    const root = new THREE.Group();
    root.name = 'humanoid-glb';
    root.add(model);
    root.updateMatrixWorld(true);

    // Biped quirk: thighs hang off the spine and clavicles off the neck. Re-parent (keeping world
    // transforms, so the skin bind pose stays valid) to the usual humanoid hierarchy.
    if (biped) {
      found.hips.attach(found.lThigh); found.hips.attach(found.rThigh);
      for (const side of ['L', 'R']) { const c = byName(`Bip01_${side}_Clavicle`); if (c) found.chest.attach(c); }
    }
    // The animation code assumes: facing +Z, left arm on +X.
    const rootInv0 = new THREE.Matrix4().copy(root.matrixWorld).invert();
    if (rootSpacePos(found.lUpperArm, rootInv0).x < rootSpacePos(found.rUpperArm, rootInv0).x) model.rotation.y += Math.PI;
    // Normalise an A-pose (or anything else) to the T-pose the pose code is written against.
    const X = new THREE.Vector3(1, 0, 0), NX = new THREE.Vector3(-1, 0, 0), DOWN = new THREE.Vector3(0, -1, 0);
    aimBone(root, found.lUpperArm, found.lForeArm, X); aimBone(root, found.lForeArm, found.lHand, X);
    aimBone(root, found.rUpperArm, found.rForeArm, NX); aimBone(root, found.rForeArm, found.rHand, NX);
    aimBone(root, found.lThigh, found.lShin, DOWN); aimBone(root, found.lShin, found.lFoot, DOWN);
    aimBone(root, found.rThigh, found.rShin, DOWN); aimBone(root, found.rShin, found.rFoot, DOWN);
    for (const [hand, side, t] of [[found.lHand, 'L', X], [found.rHand, 'R', NX]] as [THREE.Object3D, string, THREE.Vector3][]) {
      const mid = byName(`Bip01_${side}_Finger2`) ?? all.find((x) => new RegExp(`^(mixamorig[:_]?)?${side === 'L' ? 'Left' : 'Right'}HandMiddle1$`, 'i').test(x.name));
      if (mid) aimBone(root, hand, mid, t);
    }
    root.updateMatrixWorld(true);

    // height: measured on the skeleton (head top ≈ head bone + 11 % of the head height above the floor)
    const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    const footY = Math.min(rootSpacePos(found.lFoot, rootInv).y, rootSpacePos(found.rFoot, rootInv).y);
    const box = new THREE.Box3().setFromObject(model);
    const h = (box.max.y - box.min.y) || (rootSpacePos(found.head, rootInv).y - footY) * 1.16 || 1;
    const sc = ap.height / h;
    model.scale.multiplyScalar(sc);
    model.position.y -= box.min.y * sc;
    root.updateMatrixWorld(true);

    const pickables: THREE.Object3D[] = [];
    let jawMorph: FaceRig['jawMorph'];
    model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false;
        pickables.push(m);
        for (const mat of (Array.isArray(m.material) ? m.material : [m.material]) as THREE.MeshStandardMaterial[]) {
          mat.envMapIntensity = 0.7;
          if (mat.alphaTest > 0) { mat.alphaToCoverage = true; mat.side = THREE.DoubleSide; }
          if (mat.normalScale) mat.normalScale.set(0.8, 0.8);
        }
        const dict = m.morphTargetDictionary;
        if (dict && !jawMorph) {
          const k = Object.keys(dict).find((x) => /jawOpen|mouthOpen|viseme_aa/i.test(x));
          if (k) jawMorph = { mesh: m, index: dict[k] };
        }
      }
    });
    // jaw / eyelid bones (Rocketbox): talking and blinking without morph targets
    const face: FaceRig = { jawMorph };
    const jaw = byName('Bip01_MJaw');
    if (jaw) {
      const q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
      new THREE.Matrix4().multiplyMatrices(new THREE.Matrix4().copy(root.matrixWorld).invert(), jaw.matrixWorld).decompose(p, q, s);
      face.jawBone = { bone: jaw, restLocal: jaw.quaternion.clone(), restWorld: q.clone(), restWorldInv: q.clone().invert() };
    }
    const lids = ['L', 'R'].map((sd) => byName(`Bip01_${sd}EyeBlinkTop`)).filter(Boolean) as THREE.Object3D[];
    if (lids.length === 2) face.lidBones = lids.map((b) => ({ bone: b, rest: b.position.clone(), parent: b.parent! }));
    const rig = finalizeRig('glb', root, found, ap.height, face, {}, pickables);
    return rig;
  });
}
