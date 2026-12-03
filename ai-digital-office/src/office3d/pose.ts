import * as THREE from 'three';
import { BONES, type BoneName, type HumanoidRig } from './humanoid';

/**
 * Procedural animation synthesis with layered blending.
 *
 * Every frame the character controller fills an AnimState (locomotion phase,
 * sit blend, activity weights...). synthesize() turns it into per-bone Euler
 * deltas in model axes (relative to a T-pose), applyPose() retargets them to
 * whichever rig (proxy or GLB) is loaded. All weights are smoothed by the
 * controller, so transitions (walk→stop, stand→sit, typing→talking) blend.
 *
 * No AI API is ever called for animation (cost rule #21).
 */

export type Activity = 'idle' | 'typing' | 'reading' | 'writing' | 'talking' | 'listening' | 'presenting' | 'waiting' | 'error';
export const ACTIVITIES: Activity[] = ['idle', 'typing', 'reading', 'writing', 'talking', 'listening', 'presenting', 'waiting', 'error'];

export interface AnimState {
  t: number; // seconds (for idle noise)
  walkPhase: number; // radians
  walkWeight: number; // 0..1 (smoothed by speed)
  sit: number; // 0 standing .. 1 seated (smoothed transition)
  sitTransition: number; // 0..1 bump during sit/stand transition
  act: Record<Activity, number>; // smoothed weights (sum ≈ 1)
  headYaw: number; // look-at offsets (rad)
  headPitch: number;
  nod: number; // 0..1 envelope
  talkAmp: number; // 0..1 mouth / gesture intensity
  turnLean: number; // body lean while turning
  seed: number; // per-character variation
  blink: number; // 0 open .. 1 closed
}

export function newAnimState(seed: number): AnimState {
  const act = {} as Record<Activity, number>;
  for (const a of ACTIVITIES) act[a] = a === 'idle' ? 1 : 0;
  return { t: 0, walkPhase: 0, walkWeight: 0, sit: 0, sitTransition: 0, act, headYaw: 0, headPitch: 0, nod: 0, talkAmp: 0, turnLean: 0, seed, blink: 0 };
}

type E = [number, number, number];
export interface Pose {
  e: Record<BoneName, E>;
  hipsOffset: THREE.Vector3; // model space delta for hips
  mouthOpen: number;
}

const ARM_DOWN = 1.32; // radians from T-pose to relaxed arms

function z(): Record<BoneName, E> {
  const o = {} as Record<BoneName, E>;
  for (const b of BONES) o[b] = [0, 0, 0];
  return o;
}
function add(t: E, w: number, x: number, y: number, zz: number) { t[0] += w * x; t[1] += w * y; t[2] += w * zz; }
const sn = Math.sin, cs = Math.cos;
const smooth = (x: number) => x * x * (3 - 2 * x);

export function synthesize(s: AnimState, rig: HumanoidRig): Pose {
  const e = z();
  const H = rig.height;
  const hipsOffset = new THREE.Vector3();
  const t = s.t + s.seed * 13.7;
  const A = s.act;
  const sit = smooth(Math.min(1, Math.max(0, s.sit)));
  const stand = 1 - sit;
  const ww = s.walkWeight * stand;

  // ── arms baseline: relaxed down
  e.lUpperArm[2] -= ARM_DOWN; e.rUpperArm[2] += ARM_DOWN;
  add(e.lForeArm, 1, 0, -0.18, 0); add(e.rForeArm, 1, 0, 0.18, 0);

  // ── breathing / idle micro-motion (always on)
  const br = sn(t * 1.6) * 0.012;
  add(e.chest, 1, br, 0, 0);
  add(e.neck, 1, -br * 0.5, 0, 0);
  add(e.head, 1, sn(t * 0.37) * 0.04, sn(t * 0.23) * 0.06, sn(t * 0.31) * 0.02);

  // ── standing idle: weight shift
  const idleStand = stand * (1 - s.walkWeight);
  const shift = sn(t * 0.45);
  hipsOffset.x += idleStand * shift * 0.012 * H;
  add(e.hips, idleStand, 0, 0, shift * 0.025);
  add(e.spine, idleStand, 0, 0, -shift * 0.02);
  add(e.lThigh, idleStand, 0, 0, -shift * 0.025); add(e.rThigh, idleStand, 0, 0, -shift * 0.025);
  add(e.lShin, idleStand, Math.max(0, -shift) * 0.08, 0, 0); add(e.rShin, idleStand, Math.max(0, shift) * 0.08, 0, 0);

  // ── walk cycle
  if (ww > 0.001) {
    const p = s.walkPhase;
    const sp = sn(p), cp = cs(p);
    const swingL = sp, swingR = -sp;
    add(e.lThigh, ww, -0.42 * swingL, 0, 0);
    add(e.rThigh, ww, -0.42 * swingR, 0, 0);
    // knee flex peaks during swing, small flex at loading
    const kneeL = 0.08 + 0.75 * Math.pow(Math.max(0, cs(p + 0.35)), 2) + 0.12 * Math.max(0, -sp);
    const kneeR = 0.08 + 0.75 * Math.pow(Math.max(0, cs(p + Math.PI + 0.35)), 2) + 0.12 * Math.max(0, sp);
    add(e.lShin, ww, kneeL, 0, 0); add(e.rShin, ww, kneeR, 0, 0);
    add(e.lFoot, ww, 0.42 * swingL - kneeL * 0.6 + 0.15, 0, 0);
    add(e.rFoot, ww, 0.42 * swingR - kneeR * 0.6 + 0.15, 0, 0);
    hipsOffset.y += ww * -0.022 * H * (1 - Math.abs(cp)) ;
    hipsOffset.y += ww * -0.012 * H;
    add(e.hips, ww, 0.04, sp * 0.08, cp * 0.03);
    add(e.spine, ww, 0.03, -sp * 0.06, -cp * 0.02);
    add(e.chest, ww, 0.02, -sp * 0.06, 0);
    add(e.head, ww, -0.02, sp * 0.06, 0);
    add(e.lUpperArm, ww, 0.32 * swingL, 0, 0.06);
    add(e.rUpperArm, ww, 0.32 * swingR, 0, -0.06);
    add(e.lForeArm, ww, 0, -0.25 - 0.18 * Math.max(0, -swingL), 0);
    add(e.rForeArm, ww, 0, 0.25 + 0.18 * Math.max(0, -swingR), 0);
    add(e.hips, ww, 0, 0, s.turnLean * 0.4);
  }

  // ── seated legs & hips
  if (sit > 0.001) {
    add(e.lThigh, sit, -1.52, 0, -0.06); add(e.rThigh, sit, -1.52, 0, 0.06);
    add(e.lShin, sit, 1.42, 0, 0); add(e.rShin, sit, 1.42, 0, 0);
    add(e.lFoot, sit, 0.08, 0, 0); add(e.rFoot, sit, 0.08, 0, 0);
    add(e.spine, sit, -0.04, 0, 0);
  }
  // forward lean during the stand↔sit transition
  if (s.sitTransition > 0) {
    const k = sn(Math.PI * s.sitTransition);
    add(e.spine, k, 0.38, 0, 0); add(e.chest, k, 0.18, 0, 0);
    add(e.lUpperArm, k, -0.35, 0, 0.1); add(e.rUpperArm, k, -0.35, 0, -0.1);
  }

  // ── activities (upper body)
  const w = A;
  if (w.typing > 0.001) {
    const k = w.typing;
    const tap = sn(t * 15) * 0.05, tap2 = sn(t * 13 + 1.3) * 0.05;
    add(e.spine, k, 0.07 * (0.5 + 0.5 * sit), 0, 0);
    add(e.chest, k, 0.05, 0, 0);
    add(e.head, k, 0.18, 0, 0);
    add(e.lUpperArm, k, -0.62, 0.14, ARM_DOWN - 1.15);
    add(e.rUpperArm, k, -0.62, -0.14, -(ARM_DOWN - 1.15));
    add(e.lForeArm, k, 0, -1.08 + 0.18, 0);
    add(e.rForeArm, k, 0, 1.08 - 0.18, 0);
    add(e.lHand, k, 0.15 + tap, 0, -0.1);
    add(e.rHand, k, 0.15 + tap2, 0, 0.1);
    // occasional mouse reach with the right hand
    const mouse = Math.max(0, sn(t * 0.35 + 2)) > 0.75 ? 1 : 0;
    add(e.rUpperArm, k * mouse, 0.05, -0.2, 0.15);
    add(e.head, k * mouse, 0, -0.1, 0);
  }
  if (w.reading > 0.001) {
    const k = w.reading;
    add(e.spine, k, 0.06, 0, 0);
    add(e.head, k, 0.38, 0, 0);
    add(e.lUpperArm, k, -0.45, 0.25, ARM_DOWN - 1.2);
    add(e.rUpperArm, k, -0.45, -0.25, -(ARM_DOWN - 1.2));
    add(e.lForeArm, k, 0, -1.55 + 0.18, 0);
    add(e.rForeArm, k, 0, 1.55 - 0.18, 0);
    add(e.lHand, k, -0.2, 0.3, 0.6); add(e.rHand, k, -0.2, -0.3, -0.6);
    add(e.head, k, sn(t * 0.6) * 0.05, sn(t * 0.9) * 0.08, 0); // scanning lines
  }
  if (w.writing > 0.001) {
    const k = w.writing;
    add(e.spine, k, 0.12, 0, 0);
    add(e.head, k, 0.42, 0.06, 0);
    add(e.lUpperArm, k, -0.45, 0.1, ARM_DOWN - 1.15);
    add(e.lForeArm, k, 0, -1.3 + 0.18, 0);
    add(e.rUpperArm, k, -0.55, -0.05, -(ARM_DOWN - 1.15));
    add(e.rForeArm, k, 0, 1.4 - 0.18 + sn(t * 9) * 0.05, 0);
    add(e.rHand, k, 0.3 + sn(t * 11) * 0.08, sn(t * 7) * 0.12, 0);
  }
  if (w.talking > 0.001) {
    const k = w.talking * (0.6 + 0.4 * s.talkAmp);
    const g1 = sn(t * 2.1) * 0.5 + 0.5, g2 = sn(t * 1.7 + 1) * 0.5 + 0.5;
    add(e.lUpperArm, k, -0.35 - 0.2 * g1, 0.15, 0.25);
    add(e.rUpperArm, k, -0.35 - 0.25 * g2, -0.15, -0.25);
    add(e.lForeArm, k, 0, -1.0 - 0.35 * g2 + 0.18, 0);
    add(e.rForeArm, k, 0, 1.0 + 0.35 * g1 - 0.18, 0);
    add(e.lHand, k, 0, 0.4 + 0.2 * g1, 0.5); add(e.rHand, k, 0, -0.4 - 0.2 * g2, -0.5);
    add(e.head, k, sn(t * 2.7) * 0.06, sn(t * 1.3) * 0.1, sn(t * 1.9) * 0.05);
    add(e.chest, k, 0, sn(t * 1.1) * 0.05, 0);
  }
  if (w.listening > 0.001) {
    const k = w.listening;
    // hands resting on lap / desk
    add(e.lUpperArm, k, -0.3 * (0.4 + sit), 0.05, 0.12);
    add(e.rUpperArm, k, -0.3 * (0.4 + sit), -0.05, -0.12);
    add(e.lForeArm, k, 0, -0.6 * (0.3 + sit), 0); add(e.rForeArm, k, 0, 0.6 * (0.3 + sit), 0);
    add(e.head, k, 0.05, 0, sn(t * 0.5) * 0.05);
  }
  if (w.presenting > 0.001) {
    const k = w.presenting;
    const g = sn(t * 1.6) * 0.5 + 0.5;
    add(e.rUpperArm, k, -0.9 - 0.25 * g, -0.35, -0.5);
    add(e.rForeArm, k, 0, 0.5 + 0.2 * g, 0);
    add(e.rHand, k, 0, -0.3, -0.3);
    add(e.lUpperArm, k, -0.3, 0.1, 0.15);
    add(e.lForeArm, k, 0, -0.9, 0);
    add(e.chest, k, 0, -0.15, 0);
    add(e.head, k, 0, -0.2 + sn(t * 0.7) * 0.2, 0);
  }
  if (w.waiting > 0.001) {
    const k = w.waiting;
    // hands clasped in front
    add(e.lUpperArm, k, -0.28, 0.42, 0.18);
    add(e.rUpperArm, k, -0.28, -0.42, -0.18);
    add(e.lForeArm, k, 0, -1.25, 0.0); add(e.rForeArm, k, 0, 1.25, 0.0);
    add(e.lHand, k, 0, 0, 0.3); add(e.rHand, k, 0, 0, -0.3);
    add(e.head, k, -0.03, 0, 0);
  }
  if (w.error > 0.001) {
    const k = w.error;
    add(e.head, k, 0.3, sn(t * 3) * 0.15, 0);
    add(e.spine, k, 0.1, 0, 0);
    add(e.rUpperArm, k, -1.0, -0.4, -0.6); add(e.rForeArm, k, 0, 2.0, 0);
  }

  // ── nod & look-at
  add(e.head, 1, s.nod * 0.28, 0, 0);
  add(e.neck, 1, s.headPitch * 0.35, s.headYaw * 0.4, 0);
  add(e.head, 1, s.headPitch * 0.65, s.headYaw * 0.6, 0);

  // hips height for sitting
  if (sit > 0.001) {
    // seated hip joint ~0.09 m above seat; rig.standingHipY at stand
    hipsOffset.y += sit * (0.47 + 0.07 - rig.standingHipY);
    hipsOffset.z += sit * -0.02 * H;
  }
  return { e, hipsOffset, mouthOpen: s.talkAmp };
}

// ───────────────────────────── retargeting
const _q = new THREE.Quaternion();
const _qe = new THREE.Quaternion();
const _eu = new THREE.Euler();
const _qb = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _m = new THREE.Matrix4();

export function applyPose(rig: HumanoidRig, pose: Pose, seatY: number) {
  for (const n of BONES) {
    const [x, y, zz] = pose.e[n];
    // Arms: compose so that the "down" roll is applied first, then pitch/yaw in parent axes
    if (n === 'lUpperArm' || n === 'rUpperArm') {
      const roll = zz;
      _qb.setFromAxisAngle(_v.set(0, 0, 1), roll);
      _eu.set(x, y, 0, 'XYZ');
      _qe.setFromEuler(_eu).multiply(_qb);
    } else {
      _eu.set(x, y, zz, 'XYZ');
      _qe.setFromEuler(_eu);
    }
    // q_local = R_local · W⁻¹ · D · W
    _q.copy(rig.restLocal[n]).multiply(rig.restWorldInv[n]).multiply(_qe).multiply(rig.restWorld[n]);
    rig.bones[n].quaternion.copy(_q);
  }
  // hips translation (model space → hips-parent space)
  const off = pose.hipsOffset.clone();
  if (seatY !== 0.47) off.y += 0; // reserved: seat height variation handled by controller
  _v.copy(rig.hipsRestModel).add(off).applyMatrix4(rig.hipsParentInv);
  rig.bones.hips.position.copy(_v);

  // face
  if (rig.face.mouth) {
    const inner = rig.face.mouth.getObjectByName('mouthInner');
    rig.face.mouth.scale.y = 1 + pose.mouthOpen * 1.6;
    if (inner) inner.scale.y = 0.1 + pose.mouthOpen * 0.9;
  }
  if (rig.face.jawMorph) {
    const { mesh, index } = rig.face.jawMorph;
    if (mesh.morphTargetInfluences) mesh.morphTargetInfluences[index] = pose.mouthOpen * 0.6;
  }
  if (rig.face.jawBone) {
    const j = rig.face.jawBone;
    _qe.setFromAxisAngle(_v.set(1, 0, 0), pose.mouthOpen * 0.22);
    j.bone.quaternion.copy(j.restLocal).multiply(j.restWorldInv).multiply(_qe).multiply(j.restWorld);
  }
}

export function applyBlink(rig: HumanoidRig, blink: number) {
  if (rig.face.lidBones) {
    // move the upper-lid bones straight down (world space) by ~9 mm of a 1.7 m person
    for (const l of rig.face.lidBones) {
      _v.set(0, -0.0052 * rig.height * blink, 0).applyMatrix4(_m.copy(l.parent.matrixWorld).invert().setPosition(0, 0, 0));
      l.bone.position.copy(l.rest).add(_v);
    }
  }
  if (!rig.face.lids) return;
  for (const l of rig.face.lids) l.scale.y = 0.15 + blink * 0.95;
}
