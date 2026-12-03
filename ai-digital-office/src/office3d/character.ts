import * as THREE from 'three';
import type { AgentId } from '../../shared/types';
import { AGENTS, type Appearance } from '../../shared/agents';
import { createProxyHumanoid, loadGlbHumanoid, type HumanoidRig } from './humanoid';
import { ACTIVITIES, type Activity, type AnimState, applyBlink, applyPose, newAnimState, synthesize } from './pose';
import type { Spot } from './layout';
import { NavGrid } from './nav';

/**
 * One office worker. The Director (driven by real work events) gives it
 * commands: go to a spot, sit/stand, do an activity, look at someone, talk.
 * This class only performs them — it never decides on work by itself.
 */

type Phase = 'standing' | 'walking' | 'turning' | 'sitting_down' | 'seated' | 'standing_up';

export interface MoveCommand {
  spot: Spot;
  activity: Activity;
  lookAt?: THREE.Vector3 | (() => THREE.Vector3 | null) | null;
  onArrive?: () => void;
  label?: string; // where (for UI)
}

const WALK_SPEED = 1.25; // m/s
const TURN_RATE = 4.0; // rad/s
const SIT_TIME = 1.1;

export class Character {
  readonly id: AgentId | 'CEO';
  readonly appearance: Appearance;
  readonly root = new THREE.Group();
  rig: HumanoidRig;
  rigKind: 'proxy' | 'glb' = 'proxy';
  pos = new THREE.Vector3();
  yaw = 0;
  phase: Phase = 'standing';
  speed = 0;
  /** brisk walk (set by the director when the agent is running behind real work events) */
  hurry = false;
  path: { x: number; z: number }[] = [];
  private cmd: MoveCommand | null = null;
  private pending: MoveCommand | null = null;
  private anim: AnimState;
  private actTarget: Activity = 'idle';
  private transT = 0;
  private transFrom = new THREE.Vector3();
  private transTo = new THREE.Vector3();
  private approach = new THREE.Vector3();
  private seatSpot: Spot | null = null;
  private blocked = 0;
  private blockedTotal = 0;
  private stuckT = 0;
  private squeezeT = 0;
  private stuckCount = 0;
  private ghostT = 0;
  private others: Character[] = [];
  private nextBlink = 2;
  private blinkT = -1;
  private nodT = -1;
  private talkUntil = 0;
  private lookTarget: MoveCommand['lookAt'] = null;
  private distWalked = 0;
  selectionRing: THREE.Mesh;
  statusRing: THREE.Mesh;
  activityNow: Activity = 'idle';

  constructor(id: AgentId | 'CEO', private nav: NavGrid, seed: number, appearance?: Appearance) {
    this.id = id;
    this.appearance = appearance ?? AGENTS[id as AgentId].appearance;
    this.anim = newAnimState(seed);
    this.rig = createProxyHumanoid(this.appearance);
    this.root.add(this.rig.root);
    this.root.name = `agent-${id}`;
    if (id !== 'CEO') this.root.userData.agentId = id;
    // floor rings
    const accent = this.appearance.accent;
    this.selectionRing = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.5, 48), new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.9, depthWrite: false }));
    this.selectionRing.rotation.x = -Math.PI / 2;
    this.selectionRing.position.y = 0.012;
    this.selectionRing.visible = false;
    this.statusRing = new THREE.Mesh(new THREE.CircleGeometry(0.36, 40), new THREE.MeshBasicMaterial({ color: '#64748b', transparent: true, opacity: 0.35, depthWrite: false }));
    this.statusRing.rotation.x = -Math.PI / 2;
    this.statusRing.position.y = 0.01;
    this.root.add(this.selectionRing, this.statusRing);
    this.tagPickables();
  }

  /** Try to swap the proxy for a realistic GLB model (public/assets/characters/<ID>.glb). */
  async tryLoadRealisticModel(baseUrl = '/assets/characters') {
    const rig = await loadGlbHumanoid(`${baseUrl}/${this.id}.glb`, this.appearance);
    if (!rig) return false;
    this.root.remove(this.rig.root);
    this.rig = rig;
    this.rigKind = 'glb';
    this.root.add(rig.root);
    this.tagPickables();
    return true;
  }

  private tagPickables() {
    if (this.id === 'CEO') return; // the CEO is the user, not a selectable AI agent
    for (const p of this.rig.pickables) p.userData.agentId = this.id;
  }

  placeAt(spot: Spot) {
    this.pos.set(spot.x, 0, spot.z);
    this.yaw = spot.face;
    if (spot.sit) { this.phase = 'seated'; this.anim.sit = 1; this.seatSpot = spot; this.approach.copy(this.approachFor(spot)); }
    else this.phase = 'standing';
    this.sync();
  }

  get isSeated() { return this.phase === 'seated'; }
  get isMoving() { return this.phase === 'walking' || this.phase === 'turning' || this.phase === 'standing_up' || this.phase === 'sitting_down'; }
  get target(): Spot | null { return this.cmd?.spot ?? null; }

  /** Give a new command. If seated elsewhere, the character stands up first. */
  command(c: MoveCommand) {
    const sp = c.spot;
    const near = (s: Spot | null | undefined) => !!s && Math.hypot(s.x - sp.x, s.z - sp.z) < 0.05 && !!s.sit === !!sp.sit;
    // already seated in exactly this seat (e.g. placed at the desk at start-up) → just change activity
    const same = near(this.cmd?.spot) || (this.phase === 'seated' && near(this.seatSpot)) || (this.phase === 'standing' && !sp.sit && Math.hypot(this.pos.x - sp.x, this.pos.z - sp.z) < 0.08);
    this.lookTarget = c.lookAt ?? null;
    if (same && (this.phase === 'seated' || this.phase === 'standing' || this.phase === 'walking' || this.phase === 'sitting_down')) {
      this.cmd = c;
      this.actTarget = c.activity;
      if (this.phase === 'seated' || this.phase === 'standing') { c.onArrive?.(); }
      return;
    }
    if (this.phase === 'seated' || this.phase === 'sitting_down') {
      this.pending = c;
      this.beginStandUp();
      return;
    }
    if (this.phase === 'standing_up') { this.pending = c; return; }
    this.cmd = c;
    this.actTarget = 'idle';
    this.planTo(sp);
  }

  setActivity(a: Activity) {
    this.actTarget = a;
    if (this.cmd) this.cmd.activity = a;
  }
  /** Turn on the spot to face a direction (only while standing still; walking and sitting are not interrupted). */
  turnTo(yaw: number) {
    if (this.phase !== 'standing' || !this.cmd) return;
    this.cmd = { ...this.cmd, spot: { ...this.cmd.spot, face: yaw }, onArrive: undefined };
    this.phase = 'turning';
  }
  nod() { this.nodT = 0; }
  talk(seconds: number) { this.talkUntil = this.anim.t + seconds; }
  get isTalking() { return this.anim.t < this.talkUntil; }

  private approachFor(spot: Spot) {
    // pick a free cell next to the seat (behind, in front, or beside)
    const fx = Math.sin(spot.face), fz = Math.cos(spot.face);
    // prefer stepping in from the front (sofas), else from the side (desk / table chairs), else from behind
    const cands = [[fx * 0.6, fz * 0.6], [fz * 0.62, -fx * 0.62], [-fz * 0.62, fx * 0.62], [-fx * 0.65, -fz * 0.65], [-fx * 0.9, -fz * 0.9]];
    for (const [dx, dz] of cands) if (this.nav.isFreeWorld(spot.x + dx, spot.z + dz)) return new THREE.Vector3(spot.x + dx, 0, spot.z + dz);
    const n = this.nav.nearestFree(spot.x, spot.z);
    return new THREE.Vector3(n.x, 0, n.z);
  }

  private planTo(sp: Spot, avoid?: (i: number, j: number) => boolean) {
    const goal = sp.sit ? this.approachFor(sp) : new THREE.Vector3(sp.x, 0, sp.z);
    this.approach.copy(goal);
    // stationary colleagues (seated / standing) are obstacles to walk around
    const still = this.others.filter((o) => o !== this && o.phase !== 'walking' && o.phase !== 'turning');
    const own = this.nav.toCell(this.pos.x, this.pos.z), gc = this.nav.toCell(goal.x, goal.z);
    const occ = still.map((o) => this.nav.toCell(o.pos.x, o.pos.z));
    const people = (i: number, j: number) => {
      if (Math.abs(i - own.i) <= 2 && Math.abs(j - own.j) <= 2) return false; // never trap ourselves
      if (Math.abs(i - gc.i) <= 1 && Math.abs(j - gc.j) <= 1) return false;
      return occ.some((c) => Math.abs(c.i - i) <= 2 && Math.abs(c.j - j) <= 2) || (!!avoid && avoid(i, j));
    };
    let p = this.nav.findPath(this.pos.x, this.pos.z, goal.x, goal.z, people);
    if (!p) p = this.nav.findPath(this.pos.x, this.pos.z, goal.x, goal.z, avoid);
    if (!p) p = this.nav.findPath(this.pos.x, this.pos.z, goal.x, goal.z);
    if (!p || p.length < 2) {
      // already there (or unreachable) → just turn
      this.path = [];
      this.phase = 'turning';
      return;
    }
    if (!sp.sit) p[p.length - 1] = { x: sp.x, z: sp.z }; // stand exactly on the spot (visit spots are free)
    this.path = p.slice(1);
    this.phase = 'walking';
    this.blocked = 0;
  }

  private beginStandUp() {
    this.phase = 'standing_up';
    this.transT = 0;
    this.transFrom.copy(this.pos);
    this.transTo.copy(this.seatSpot ? this.approachFor(this.seatSpot) : this.pos);
  }

  private beginSitDown(spot: Spot) {
    this.phase = 'sitting_down';
    this.transT = 0;
    this.transFrom.copy(this.pos);
    this.transTo.set(spot.x, 0, spot.z);
    this.seatSpot = spot;
  }

  update(dt: number, others: Character[], camera?: THREE.Camera) {
    this.others = others;
    const a = this.anim;
    a.t += dt;
    let desiredYaw = this.yaw;
    let targetSpeed = 0;

    switch (this.phase) {
      case 'walking': {
        const wp = this.path[0];
        if (!wp) { this.phase = 'turning'; break; }
        const dx = wp.x - this.pos.x, dz = wp.z - this.pos.z;
        const d = Math.hypot(dx, dz);
        const last = this.path.length === 1;
        if (d < (last ? 0.06 : 0.25)) {
          this.path.shift();
          if (!this.path.length) { this.phase = 'turning'; }
          break;
        }
        desiredYaw = Math.atan2(dx, dz);
        const remaining = this.remainingDistance();
        targetSpeed = Math.min(WALK_SPEED * (this.hurry ? 1.3 : 1), 0.35 + remaining * 1.2);
        // slow down for sharp turns
        const dy = angDiff(desiredYaw, this.yaw);
        targetSpeed *= Math.max(0.25, 1 - Math.abs(dy) / 1.6);
        // ── character avoidance
        const fwdX = Math.sin(this.yaw), fwdZ = Math.cos(this.yaw);
        let sideX = 0, sideZ = 0, stop = false;
        for (const o of others) {
          if (o === this) continue;
          const ox = o.pos.x - this.pos.x, oz = o.pos.z - this.pos.z;
          const od = Math.hypot(ox, oz);
          if (od > 1.1 || od < 1e-4) continue;
          const ahead = (ox * fwdX + oz * fwdZ) / od;
          if (ahead > 0.35) {
            const still = o.phase === 'seated' || o.phase === 'sitting_down' || o.phase === 'standing_up';
            if (od < (still ? 0.42 : 0.62) && this.squeezeT <= 0) stop = true;
            const side = (ox * fwdZ - oz * fwdX) > 0 ? -1 : 1; // steer away laterally
            const k = (1.1 - od) * ahead;
            sideX += side * fwdZ * k; sideZ += side * -fwdX * k;
            // yield: the one with lower priority waits
            if (o.phase === 'walking' && od < 0.9 && this.id > o.id) targetSpeed *= 0.35;
          }
        }
        if (sideX || sideZ) {
          const nx = this.pos.x + (fwdX + sideX) * 0.3, nz = this.pos.z + (fwdZ + sideZ) * 0.3;
          if (this.nav.isFreeWorld(nx, nz)) desiredYaw = Math.atan2(Math.sin(desiredYaw) + sideX * 0.9, Math.cos(desiredYaw) + sideZ * 0.9);
        }
        if (stop) {
          targetSpeed = 0;
          this.blocked += dt;
          this.blockedTotal += dt;
          // last resort after 5 s of waiting: squeeze past for a few seconds (guarantees progress)
          if (this.blockedTotal >= 5) { this.squeezeT = 3; this.blockedTotal = 0; }
          if (this.blocked > 1.2 && this.cmd) {
            // re-plan around everyone who is in the way right now
            const occ = others.filter((o) => o !== this).map((o) => this.nav.toCell(o.pos.x, o.pos.z));
            const keep = this.blockedTotal;
            this.planTo(this.cmd.spot, (i, j) => occ.some((c) => Math.abs(c.i - i) <= 2 && Math.abs(c.j - j) <= 2));
            this.blockedTotal = keep;
          }
        } else {
          this.blocked = 0;
          this.blockedTotal = Math.max(0, this.blockedTotal - dt * 0.25);
        }
        this.squeezeT = Math.max(0, this.squeezeT - dt);
        break;
      }
      case 'turning': {
        const sp = this.cmd?.spot;
        if (!sp) { this.phase = 'standing'; break; }
        if (sp.sit) {
          // face away from the seat direction first, then sit
          desiredYaw = sp.face;
          if (Math.abs(angDiff(desiredYaw, this.yaw)) < 0.12) this.beginSitDown(sp);
        } else {
          desiredYaw = sp.face;
          if (Math.abs(angDiff(desiredYaw, this.yaw)) < 0.08) { this.phase = 'standing'; this.arrive(); }
        }
        break;
      }
      case 'sitting_down': {
        this.transT += dt / SIT_TIME;
        const k = Math.min(1, this.transT);
        const e = k * k * (3 - 2 * k);
        this.pos.lerpVectors(this.transFrom, this.transTo, Math.min(1, e * 1.3));
        a.sit = e;
        a.sitTransition = k;
        desiredYaw = this.seatSpot?.face ?? this.yaw;
        if (k >= 1) { this.phase = 'seated'; a.sitTransition = 0; this.arrive(); }
        break;
      }
      case 'standing_up': {
        this.transT += dt / SIT_TIME;
        const k = Math.min(1, this.transT);
        const e = k * k * (3 - 2 * k);
        a.sit = 1 - e;
        a.sitTransition = k;
        this.pos.lerpVectors(this.transFrom, this.transTo, Math.max(0, (e - 0.3) / 0.7));
        if (k >= 1) {
          a.sitTransition = 0; a.sit = 0;
          this.phase = 'standing';
          const p = this.pending; this.pending = null;
          if (p) { this.cmd = p; this.lookTarget = p.lookAt ?? null; this.actTarget = 'idle'; this.planTo(p.spot); }
        }
        break;
      }
      default: break;
    }

    // yaw & speed integration
    const dy = angDiff(desiredYaw, this.yaw);
    const maxTurn = TURN_RATE * dt * (this.phase === 'walking' ? 1 : 0.8);
    const turn = Math.max(-maxTurn, Math.min(maxTurn, dy));
    this.yaw += turn;
    a.turnLean += ((this.phase === 'walking' ? -turn / Math.max(dt, 1e-3) * 0.08 : 0) - a.turnLean) * Math.min(1, dt * 5);
    this.speed += (targetSpeed - this.speed) * Math.min(1, dt * (targetSpeed > this.speed ? 3.0 : 6.0));
    if (this.phase !== 'walking' && this.speed < 0.02) this.speed = 0;
    if (this.phase === 'walking' && this.speed > 0) {
      const step = this.speed * dt;
      const nx = this.pos.x + Math.sin(this.yaw) * step, nz = this.pos.z + Math.cos(this.yaw) * step;
      let moved = true;
      let bump = false;
      if (this.squeezeT <= 0) {
        for (const o of this.others) {
          if (o === this || o.phase === 'seated') continue;
          const d0 = Math.hypot(o.pos.x - this.pos.x, o.pos.z - this.pos.z), d1 = Math.hypot(o.pos.x - nx, o.pos.z - nz);
          if (d1 < 0.4 && d1 < d0) { bump = true; break; }
        }
      }
      if (bump) { this.speed = 0; this.blocked += dt; this.blockedTotal += dt; if (this.blockedTotal >= 5) { this.squeezeT = 3; this.blockedTotal = 0; } }
      else if (this.nav.isFreeWorld(nx, nz) || ((this.ghostT > 0 || !this.nav.isFreeWorld(this.pos.x, this.pos.z)) && !this.nav.isSolidWorld(nx, nz))) { this.pos.x = nx; this.pos.z = nz; }
      // slide along the obstacle (only if that axis actually makes progress)
      else if (Math.abs(nx - this.pos.x) > step * 0.25 && this.nav.isFreeWorld(nx, this.pos.z)) this.pos.x = nx;
      else if (Math.abs(nz - this.pos.z) > step * 0.25 && this.nav.isFreeWorld(this.pos.x, nz)) this.pos.z = nz;
      else moved = false;
      this.ghostT = Math.max(0, this.ghostT - dt);
      if (bump) { /* waiting for a colleague to pass */ }
      else if (moved) { this.distWalked += step; this.stuckT = 0; }
      else {
        // clipped an inflated corner (turn radius / avoidance pushed us off the path) → re-plan from here
        this.stuckT += dt;
        if (this.stuckT > 0.4 && this.cmd) {
          this.stuckT = 0;
          this.stuckCount++;
          this.planTo(this.cmd.spot);
          // the planned path is in free space; if we still cannot follow it, step through the corner
          if (this.stuckCount >= 2) { this.ghostT = 0.8; this.stuckCount = 0; }
        }
      }
    }
    // walk phase is driven by distance travelled → feet don't slide
    const stride = 1.38 * (this.rig.height / 1.75);
    a.walkPhase = (this.distWalked / stride) * Math.PI * 2;
    const ww = Math.min(1, this.speed / 0.6);
    a.walkWeight += (ww - a.walkWeight) * Math.min(1, dt * 8);
    // in-place turning steps
    if (this.phase === 'turning' && Math.abs(dy) > 0.1) { this.distWalked += dt * 0.35; a.walkWeight = Math.max(a.walkWeight, 0.35); }

    // activity weights (only when stationary)
    const stationary = this.phase === 'seated' || this.phase === 'standing';
    const act: Activity = stationary ? this.actTarget : 'idle';
    this.activityNow = act;
    for (const k of ACTIVITIES) {
      const tgt = k === act ? 1 : 0;
      a.act[k] += (tgt - a.act[k]) * Math.min(1, dt * 3.2);
    }
    // talking
    const talking = this.isTalking || (act === 'talking' && stationary) || (act === 'presenting' && stationary);
    const talkTarget = talking ? 0.35 + 0.65 * Math.abs(Math.sin(a.t * 9.3) * Math.sin(a.t * 3.1 + 1)) : 0;
    a.talkAmp += (talkTarget - a.talkAmp) * Math.min(1, dt * 14);
    // nod envelope
    if (this.nodT >= 0) { this.nodT += dt; a.nod = Math.sin(Math.min(1, this.nodT / 0.9) * Math.PI * 2) * 0.6 * (1 - this.nodT / 0.9); if (this.nodT > 0.9) { this.nodT = -1; a.nod = 0; } }
    else if (act === 'listening' && Math.random() < dt * 0.25) this.nod();
    // blink
    this.nextBlink -= dt;
    if (this.nextBlink <= 0) { this.blinkT = 0; this.nextBlink = 2 + Math.random() * 4; }
    if (this.blinkT >= 0) { this.blinkT += dt; a.blink = Math.sin(Math.min(1, this.blinkT / 0.16) * Math.PI); if (this.blinkT > 0.16) { this.blinkT = -1; a.blink = 0; } }
    // look-at
    let lt: THREE.Vector3 | null = null;
    if (typeof this.lookTarget === 'function') lt = this.lookTarget();
    else if (this.lookTarget) lt = this.lookTarget;
    let yawT = 0, pitchT = 0;
    if (lt && stationary) {
      const hx = this.pos.x, hz = this.pos.z, hy = this.isSeated ? 1.2 : 1.6;
      const rel = Math.atan2(lt.x - hx, lt.z - hz);
      yawT = Math.max(-1.1, Math.min(1.1, angDiff(rel, this.yaw)));
      pitchT = Math.max(-0.4, Math.min(0.4, -Math.atan2(lt.y - hy, Math.hypot(lt.x - hx, lt.z - hz)) * 0.8));
    }
    a.headYaw += (yawT - a.headYaw) * Math.min(1, dt * 4);
    a.headPitch += (pitchT - a.headPitch) * Math.min(1, dt * 4);

    const pose = synthesize(a, this.rig);
    applyPose(this.rig, pose, this.seatSpot?.seatY ?? 0.47);
    applyBlink(this.rig, a.blink);
    this.updateProps(act, a);
    this.sync();
    void camera;
  }

  private updateProps(act: Activity, a: AnimState) {
    const doc = this.rig.props.doc;
    if (!doc) return;
    const show = a.act.reading > 0.5 || a.act.writing > 0.5;
    doc.visible = show;
    if (show) {
      const sit = this.isSeated;
      if (a.act.reading >= a.act.writing) {
        doc.position.set(0, sit ? 0.93 : 1.15, sit ? 0.34 : 0.32);
        doc.rotation.set(-1.0, 0, 0);
      } else {
        doc.position.set(0.05, 0.77, 0.45);
        doc.rotation.set(0, 0.2, 0);
      }
    }
    void act;
  }

  private arrive() {
    this.blockedTotal = 0; this.stuckCount = 0;
    const c = this.cmd;
    if (!c) return;
    this.actTarget = c.activity;
    c.onArrive?.();
  }

  private remainingDistance() {
    let d = 0, px = this.pos.x, pz = this.pos.z;
    for (const w of this.path) { d += Math.hypot(w.x - px, w.z - pz); px = w.x; pz = w.z; }
    return d;
  }

  private sync() {
    this.root.position.copy(this.pos);
    this.rig.root.rotation.y = this.yaw;
    this.selectionRing.rotation.z = 0;
  }

  headWorldPosition(out = new THREE.Vector3()) {
    this.rig.bones.head.getWorldPosition(out);
    return out;
  }
}

export function angDiff(a: number, b: number) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
