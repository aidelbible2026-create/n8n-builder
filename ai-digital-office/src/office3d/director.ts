import * as THREE from 'three';
import type { AgentId, OfficeEvent } from '../../shared/types';
import { AGENT_IDS } from '../../shared/types';
import { AGENTS, TOOL_LABEL_KO, withAgentNames } from '../../shared/agents';
import { dialogueFor, strollLines, type DialogueLine, type StrollKind } from '../../shared/dialogue';
import type { Activity } from './pose';
import { CEO_SEAT, CEO_VISIT, LOUNGE_SPOTS, MEETING_SEATS, type Spot, deskSeat, deskVisitSpot } from './layout';
import { drawMeetingDisplay, drawMonitor } from './office';
import type { Talker, World } from './world';
import { useStore } from '../state/store';

/**
 * DIRECTOR — "characters move BECAUSE work happens".
 *
 * Every visible action of an AI employee is a reaction to an OfficeEvent that
 * came from the backend (LIVE), from a recorded run (REPLAY) or from the
 * labelled DEMO script. The director never invents work. The only autonomous
 * behaviour is ambient and clearly not work:
 *   · idle-time rest in the lounge while an agent has no task
 *   · "대표 산책" — the 대표 avatar walks around, looks in on the team and makes small talk
 *     (fixed phrases marked "잡담"; it creates no events, never takes anyone off real work and
 *     walks straight back to the desk the moment work needs the 대표). See tickCeo().
 */

interface VisualTask {
  spot: Spot;
  activity: Activity;
  dwell: number; // seconds to stay before the next queued task may start
  lookAt?: THREE.Vector3 | (() => THREE.Vector3 | null) | null;
  onArrive?: () => void;
  tag?: string;
  /** "go back to the desk when nothing else is queued" — dropped as soon as a real task arrives */
  filler?: boolean;
}

interface AgentQ {
  queue: VisualTask[];
  current: VisualTask | null;
  arrivedAt: number | null;
  idleSince: number;
  inLounge: boolean;
  workActivity: Activity;
}

/** places where the 대표 just stands for a moment on a walk; `near` ones are close enough to use while work is running */
const LOOK_SPOTS: (Spot & { near?: boolean; act?: Activity })[] = [
  { x: 1.6, z: -7.8, face: Math.PI, near: true }, // by the windows
  { x: -1.6, z: -7.8, face: Math.PI, near: true },
  { x: 0, z: -1.2, face: Math.PI, near: true }, // looking over the team
  { x: 4.4, z: -0.8, face: Math.PI / 2, near: true, act: 'reading' }, // printer
  { x: -4.3, z: 2.1, face: -Math.PI / 2, act: 'reading' }, // bookshelf
  { x: 0, z: 5.7, face: 0 }, // reception
  { x: 7.0, z: 5.3, face: Math.PI / 2 }, // server room door
];

const WORK_ACT: Record<AgentId, Activity> = { ATLAS: 'typing', LUMI: 'typing', NOAH: 'typing', CODE: 'typing', PIXEL: 'typing', CHECK: 'reading' };

export class Director {
  private q = {} as Record<AgentId, AgentQ>;
  private t = 0;
  private visitSlots = new Map<string, number>();
  private meetingSeat = new Map<AgentId, number>();
  private speaking: AgentId | null = null;
  private monitorLines = {} as Record<AgentId, string[]>;
  mode: OfficeEvent['mode'] = 'demo';
  runActive = false;
  /** small ring buffer for debugging/tests: which event queued or started which visual task */
  private trace: string[] = [];
  private log(s: string) { this.trace.push(`${this.t.toFixed(1)} ${s}`); if (this.trace.length > 600) this.trace.splice(0, 200); }
  debugTrace(filter = '') { return this.trace.filter((l) => l.includes(filter)); }

  constructor(private world: World) {
    for (const id of AGENT_IDS) {
      this.q[id] = { queue: [], current: null, arrivedAt: 0, idleSince: 0, inLounge: false, workActivity: WORK_ACT[id] };
      this.monitorLines[id] = [];
      this.redrawMonitor(id);
    }
    this.drawMeeting({ title: '회의실 대기 중', agenda: '진행 중인 회의 없음', lines: [], mode: 'demo' });
  }

  /** speech-bubble lines waiting for their turn (director time, so they follow the playback speed) */
  private lines: { at: number; line: DialogueLine }[] = [];
  /**
   * Play the short conversation that belongs to a work event (see shared/dialogue.ts). Called only from the
   * handler of that event — usually at the moment the speaker has walked up to the listener.
   */
  private converse(e: OfficeEvent) {
    const lines = dialogueFor(e);
    // a new conversation replaces lines the same people had not got round to saying yet
    const who = new Set<Talker>(lines.map((l) => l.speaker));
    this.lines = this.lines.filter((x) => !who.has(x.line.speaker));
    for (const line of lines) this.lines.push({ at: this.t + line.at, line });
    this.playLines();
    return lines.length > 0;
  }
  private playLines() {
    if (!this.lines.length) return;
    const due = this.lines.filter((x) => x.at <= this.t);
    if (!due.length) return;
    this.lines = this.lines.filter((x) => x.at > this.t);
    for (const { line } of due) {
      this.log(`SAY ${line.speaker}${line.to ? ' → ' + line.to : ''}: ${line.text}`);
      this.world.say(line.speaker, line.text, line.seconds, line.to, line.chat ? 'chat' : 'work');
      // the listener of a request looks up; someone who answers nods
      if (line.speaker !== 'CEO' && line.to && line.at > 0) this.world.chars[line.speaker].nod();
    }
  }

  private ceoHead = () => this.world.ceo.headWorldPosition(new THREE.Vector3());
  /**
   * The CEO avatar is the user. It only reacts to things the user really did or that really reached them
   * (an instruction given, a report / approval request arriving, an approval decided) — it never starts work.
   */
  private ceoReact(activity: 'idle' | 'talking' | 'listening' | 'reading', lookAt: AgentId | null, seconds = 0) {
    const ceo = this.world.ceo;
    this.ceoHome(true); // out on a walk → back to the desk first (walking)
    this.ceoDutyUntil = Math.max(this.ceoDutyUntil, this.t + (seconds || 4) + 5);
    ceo.command({ spot: CEO_SEAT, activity, lookAt: lookAt ? this.head(lookAt) : null });
    if (activity === 'talking' && seconds) ceo.talk(seconds);
    this.ceoIdleAt = seconds ? this.t + seconds : Infinity;
  }
  private ceoIdleAt = Infinity;
  private head(id: AgentId) { return () => this.world.chars[id].headWorldPosition(new THREE.Vector3()); }

  private push(id: AgentId, task: VisualTask, replace = false) {
    const Q = this.q[id];
    Q.inLounge = false;
    this.log(`${id} +${task.tag ?? task.activity}${task.filler ? '(filler)' : ''}${replace ? ' replace' : ''} cur=${Q.current?.tag ?? Q.current?.activity ?? '-'}${Q.arrivedAt === null ? '(walking)' : ''} q=${Q.queue.length}`);
    if (replace) { Q.queue = []; }
    // compress very long queues (keep latest intent, never fake extra work)
    if (Q.queue.length > 10) Q.queue.splice(0, Q.queue.length - 9);
    // a queued "return to desk" is only a filler: no need to walk back and sit down just to stand up again;
    // two desk tasks in a row are one visit to the desk (keep the newest activity)
    const lastQ = Q.queue[Q.queue.length - 1];
    if (lastQ && (lastQ.filler || (lastQ.tag === 'desk' && task.tag === 'desk' && lastQ.dwell === 0))) Q.queue.pop();
    Q.queue.push(task);
    if (Q.current?.filler && Q.arrivedAt === null && !task.filler) { this.next(id); return; }
    // resting in the lounge is ambient behaviour, never work: any real task interrupts it at once
    const resting = !!Q.current?.tag?.startsWith('lounge') && !task.tag?.startsWith('lounge');
    if (resting) { this.next(id); return; }
    if (replace && Q.current && Q.arrivedAt !== null && this.t - Q.arrivedAt >= Q.current.dwell) this.next(id);
    if (!Q.current) this.next(id);
  }

  /** Is this agent actually sitting at the meeting table right now? */
  private atMeeting(id: AgentId) {
    const Q = this.q[id];
    return Q.current?.tag === 'meeting' && Q.arrivedAt !== null && this.world.chars[id].isSeated;
  }

  private toDesk(id: AgentId, activity: Activity, dwell = 0, filler = false) {
    this.push(id, { spot: deskSeat(id), activity, dwell, tag: 'desk', filler });
  }

  private next(id: AgentId) {
    const Q = this.q[id];
    const task = Q.queue.shift();
    Q.current = task ?? null;
    Q.arrivedAt = null;
    const c0 = this.world.chars[id];
    this.log(`${id} → ${task ? `${task.tag ?? task.activity}@${task.spot.x.toFixed(1)},${task.spot.z.toFixed(1)}` : 'nothing'} from ${c0.pos.x.toFixed(1)},${c0.pos.z.toFixed(1)} q=${Q.queue.length}`);
    if (!task) return;
    this.world.chars[id].command({
      spot: task.spot, activity: task.activity, lookAt: task.lookAt ?? null,
      onArrive: () => { Q.arrivedAt = this.t; this.log(`${id} arrived ${task.tag ?? task.activity}`); task.onArrive?.(); },
    });
  }

  /** Called every frame from the render loop owner. */
  tick(dt: number) {
    this.t += dt;
    this.playLines();
    if (this.t >= this.ceoIdleAt) { this.ceoIdleAt = Infinity; if (this.stroll.state === 'seat') this.world.ceo.command({ spot: CEO_SEAT, activity: 'idle', lookAt: null }); }
    this.tickCeo(dt);
    for (const id of AGENT_IDS) {
      const Q = this.q[id];
      // running behind the real work events → keep conversations short and walk briskly (never skip or teleport)
      const behind = Q.queue.filter((x) => !x.filler).length;
      this.world.chars[id].hurry = behind >= 1 || (Q.current?.tag === 'meeting' && Q.arrivedAt === null);
      const dwell = Q.current ? (behind >= 2 ? Math.min(Q.current.dwell, 2.2) : Q.current.dwell) : 0;
      if (Q.current && Q.arrivedAt !== null && Q.queue.length && this.t - Q.arrivedAt >= dwell) this.next(id);
      // idle rest behaviour (only when the agent truly has nothing to do)
      // …and never while the run is paused: the scene stays as it is so the lecturer can talk about it (nobody wanders off mid-conversation)
      const S = useStore.getState();
      const st = S.agents[id].status;
      const idle = !S.paused && (st === 'idle' || st === 'done') && !Q.queue.length && !this.world.chars[id].isMoving;
      if (!idle) { Q.idleSince = this.t; continue; }
      const idleFor = this.t - Q.idleSince;
      if (!Q.inLounge && idleFor > 35 + (AGENT_IDS.indexOf(id) * 9)) {
        const taken = this.loungeTaken();
        const idx = LOUNGE_SPOTS.findIndex((_, i) => !taken.has(`lounge${i}`));
        if (idx >= 0) {
          Q.queue = [];
          this.push(id, { spot: LOUNGE_SPOTS[idx], activity: idx >= 3 ? 'talking' : 'idle', dwell: 30, tag: `lounge${idx}` });
          Q.inLounge = true;
          Q.idleSince = this.t;
        }
      } else if (Q.inLounge && idleFor > 50) {
        Q.inLounge = false;
        this.toDesk(id, 'idle');
        Q.idleSince = this.t;
      }
    }
  }


  // ───────────────────────── 대표 산책 (ambient — never work)
  /**
   * The 대표 avatar does not only sit: when nothing needs them at the desk they walk around the office,
   * look in on the team and make small talk, sometimes take an idle employee for a coffee in the lounge.
   *
   * Rules (CLAUDE.md §1/§2/§6):
   *  · display only — no OfficeEvent is created, nothing is stored, no API is called;
   *  · every bubble is a fixed phrase from shared/dialogue.ts (STROLL_CHAT) and is marked "잡담";
   *  · nobody is taken off real work: a two-way chat / coffee only with an employee who has no task,
   *    an employee who is working just gets a word of thanks and keeps working;
   *  · the moment work needs the 대표 (instruction, report, approval, directive) the walk ends and the
   *    대표 walks — never jumps — back to the desk;
   *  · can be switched off ("🚶 대표 산책"), and rests while the run is paused or in the 대표 시점 camera.
   */
  private stroll = {
    state: 'seat' as 'seat' | 'walking' | 'at' | 'returning',
    nextAt: 10, leaveAt: 0, startedAt: 0, stops: 0, plan: 3, seq: 0, pick: 0, last: '',
    kind: null as StrollKind | 'look' | null,
    guest: null as AgentId | null, guestSpot: null as Spot | null,
    then: null as 'lounge' | null, waitGuest: false,
    /** the sofa seat the 대표 is using (so that no employee is sent to the same seat) */
    loungeIdx: null as number | null,
  };
  /** lounge places that are in use: resting employees and the 대표's sofa seat */
  private loungeTaken() {
    const taken = new Set(AGENT_IDS.filter((a) => this.q[a].inLounge).map((a) => this.q[a].current?.tag ?? ''));
    if (this.stroll.loungeIdx !== null) taken.add(`lounge${this.stroll.loungeIdx}`);
    return taken;
  }
  private ceoDutyUntil = 0;
  private ceoWaiters: { fn: () => void; deadline: number }[] = [];
  private seed = 20261203;
  private rand() { this.seed = (this.seed * 1664525 + 1013904223) >>> 0; return this.seed / 4294967296; }

  /** Run `fn` once the 대표 is back in the chair (or after `maxWait` seconds — work never waits long for the walk). */
  private whenCeoHome(fn: () => void, maxWait: number) {
    if (this.world.ceo.isSeated && this.stroll.state === 'seat') fn();
    else this.ceoWaiters.push({ fn, deadline: this.t + maxWait });
  }

  /** Is the 대표 needed at the desk right now? */
  private ceoDuty() {
    const S = useStore.getState();
    if (this.t < this.ceoDutyUntil) return true;
    if (S.cameraMode === 'ceo_fp') return true;
    if (S.approvals.some((a) => a.status === 'pending')) return true;
    return AGENT_IDS.some((id) => this.q[id].current?.tag === 'ceo' || this.q[id].queue.some((x) => x.tag === 'ceo'));
  }

  /** Work needs the 대표: end the walk and go back to the desk (walking). */
  private ceoHome(hurry: boolean) {
    const st = this.stroll;
    if (st.state === 'seat') return;
    this.endCeoChat();
    st.state = 'seat';
    st.stops = 0;
    st.nextAt = Math.max(st.nextAt, this.t + 12);
    this.world.ceo.hurry = hurry;
    this.world.ceo.command({ spot: CEO_SEAT, activity: 'idle', lookAt: null });
    this.log('CEO stroll → desk (needed)');
  }

  private ceoReturn() {
    this.stroll.state = 'returning';
    this.world.ceo.hurry = false;
    this.world.ceo.command({ spot: CEO_SEAT, activity: 'idle', lookAt: null });
    this.log('CEO stroll → desk');
  }

  private sayLines(lines: DialogueLine[], delay = 0) {
    for (const line of lines) this.lines.push({ at: this.t + delay + line.at, line });
    this.playLines();
  }

  /** The chat is over: forget unsaid small talk and give the employee back exactly as they were. */
  private endCeoChat() {
    const st = this.stroll;
    this.lines = this.lines.filter((x) => !x.line.chat);
    const id = st.guest;
    if (id && st.guestSpot) {
      const Q = this.q[id], c = this.world.chars[id];
      // …unless real work has already moved them on
      if (!Q.queue.length && !c.isMoving && Math.hypot(c.pos.x - st.guestSpot.x, c.pos.z - st.guestSpot.z) < 0.25) {
        const lounge = !!Q.current?.tag?.startsWith('lounge');
        c.command({ spot: st.guestSpot, activity: lounge ? Q.current!.activity : this.isFree(id) ? 'idle' : Q.workActivity, lookAt: null });
      }
    }
    st.guest = null; st.guestSpot = null; st.then = null; st.kind = null; st.waitGuest = false; st.loungeIdx = null;
    if (!this.world.ceo.isMoving) this.world.ceo.setActivity('idle');
  }

  private isFree(id: AgentId) { const s = useStore.getState().agents[id].status; return s === 'idle' || s === 'done'; }
  /** sitting at their own desk with nothing queued */
  private atOwnDesk(id: AgentId) {
    const c = this.world.chars[id], s = deskSeat(id), Q = this.q[id];
    return c.isSeated && !Q.queue.length && (Q.current === null || Q.arrivedAt !== null) && Math.hypot(c.pos.x - s.x, c.pos.z - s.z) < 0.2;
  }

  /** a free place beside someone's desk that no employee is using or heading for */
  private ceoDeskSpot(id: AgentId): Spot | null {
    const near = (p: { x: number; z: number }, s: Spot) => Math.hypot(p.x - s.x, p.z - s.z) < 0.9;
    for (const slot of [0, 1]) {
      const s = deskVisitSpot(id, slot);
      if (!this.world.nav.isFreeWorld(s.x, s.z)) continue;
      const wanted = AGENT_IDS.some((a) => (a !== id && near(this.world.chars[a].pos, s)) || (!!this.q[a].current && this.q[a].arrivedAt === null && near(this.q[a].current!.spot, s)) || this.q[a].queue.some((x) => near(x.spot, s)));
      if (!wanted) return s;
    }
    return null;
  }

  /**
   * Where the 대표 can be to chat with someone at lounge place `idx`:
   * the sofa is narrow, so there the 대표 sits down on the next free seat; at the coffee counter they stand facing each other.
   */
  private ceoLoungeSpot(idx: number, guest: AgentId): { spot: Spot; seat: number | null } | null {
    const t = LOUNGE_SPOTS[idx], nav = this.world.nav;
    const taken = this.loungeTaken();
    if (t.sit) {
      const seat = [1, 0, 1][idx];
      return seat === undefined || taken.has(`lounge${seat}`) ? null : { spot: LOUNGE_SPOTS[seat], seat };
    }
    const clear = (x: number, z: number) => nav.isFreeWorld(x, z)
      && !AGENT_IDS.some((id) => id !== guest && Math.hypot(this.world.chars[id].pos.x - x, this.world.chars[id].pos.z - z) < 0.9)
      && !LOUNGE_SPOTS.some((s, i) => i !== idx && taken.has(`lounge${i}`) && Math.hypot(s.x - x, s.z - z) < 0.9);
    for (const [dx, dz] of [[1.35, 0.15], [1.25, -0.6], [1.25, 0.7], [0.3, 1.35], [0.3, -1.35], [1.7, 0]]) {
      const x = t.x + dx, z = t.z + dz;
      if (clear(x, z)) return { spot: { x, z, face: Math.atan2(t.x - x, t.z - z) }, seat: null };
    }
    return null;
  }

  private ceoGo(spot: Spot, lookAt: VisualTask['lookAt'], onArrive: () => void) {
    const st = this.stroll;
    st.state = 'walking';
    st.startedAt = this.t;
    const seq = ++st.seq;
    this.world.ceo.hurry = false;
    this.world.ceo.command({ spot, activity: 'idle', lookAt: lookAt ?? null, onArrive: () => { if (st.seq === seq && st.state === 'walking') { st.state = 'at'; onArrive(); } } });
  }

  private ceoNextStop() {
    const st = this.stroll, S = useStore.getState();
    const opts: { key: string; w: number; go: () => void }[] = [];
    for (const id of AGENT_IDS) {
      if (this.atOwnDesk(id)) {
        const status = S.agents[id].status;
        if (this.isFree(id)) {
          opts.push({ key: `chat:${id}`, w: 3, go: () => this.ceoVisitDesk(id, this.rand() < 0.3 ? 'play' : 'idle') });
          if (!this.runActive) opts.push({ key: `coffee:${id}`, w: 2, go: () => this.ceoVisitDesk(id, 'coffee') });
        } else if (status === 'working' || status === 'reviewing') opts.push({ key: `cheer:${id}`, w: 2, go: () => this.ceoVisitDesk(id, 'working') });
      }
      const Q = this.q[id];
      if (Q.inLounge && Q.arrivedAt !== null && Q.current?.tag?.startsWith('lounge') && this.isFree(id) && this.ceoLoungeSpot(Number(Q.current.tag.slice(6)), id)) opts.push({ key: `lounge:${id}`, w: 3, go: () => this.ceoToLounge(id) });
    }
    LOOK_SPOTS.forEach((s, i) => { if ((s.near || !this.runActive) && this.world.nav.isFreeWorld(s.x, s.z)) opts.push({ key: `look:${i}`, w: 1, go: () => this.ceoLook(s) }); });
    // not the same person / place twice in a row
    const lastWho = st.last.split(':')[1];
    const pool = opts.filter((o) => o.key.split(':')[1] !== lastWho);
    const list = pool.length ? pool : opts;
    if (!list.length) { this.ceoReturn(); return; }
    let r = this.rand() * list.reduce((n, o) => n + o.w, 0);
    const choice = list.find((o) => (r -= o.w) < 0) ?? list[list.length - 1];
    st.last = choice.key;
    this.log(`CEO stroll: ${choice.key}`);
    choice.go();
  }

  private ceoLook(s: Spot & { act?: Activity }) {
    const st = this.stroll;
    st.kind = 'look';
    this.ceoGo({ x: s.x, z: s.z, face: s.face }, null, () => { this.world.ceo.setActivity(s.act ?? 'idle'); st.leaveAt = this.t + 5 + this.rand() * 4; });
  }

  private ceoVisitDesk(id: AgentId, kind: StrollKind) {
    const st = this.stroll;
    const spot = this.ceoDeskSpot(id);
    if (!spot) { st.stops++; this.ceoReturn(); return; }
    st.kind = kind;
    this.ceoGo(spot, this.head(id), () => {
      // look again on arrival: the employee may have been given real work (or left) in the meantime
      if (!this.atOwnDesk(id)) { st.leaveAt = this.t + 1.5; return; }
      let k: StrollKind = this.isFree(id) ? kind : 'working';
      if (k === 'coffee' && this.runActive) k = 'idle';
      st.kind = k;
      this.sayLines(strollLines(k, id, st.pick++));
      this.world.ceo.setActivity(k === 'play' ? 'presenting' : 'talking');
      if (k === 'working') { this.world.chars[id].nod(); st.leaveAt = this.t + 4.5; return; }
      st.guest = id;
      st.guestSpot = deskSeat(id);
      this.world.chars[id].command({ spot: st.guestSpot, activity: 'listening', lookAt: this.ceoHead });
      st.then = k === 'coffee' ? 'lounge' : null;
      st.leaveAt = this.t + (k === 'coffee' ? 6.4 : 8);
    });
  }

  /** Coffee break: join an employee who is resting in the lounge, or walk there together after an invitation. */
  private ceoToLounge(id: AgentId) {
    const st = this.stroll, Q = this.q[id];
    const giveUp = () => { this.endCeoChat(); st.stops++; this.ceoReturn(); };
    let idx: number;
    let place: ReturnType<Director['ceoLoungeSpot']>;
    let guestSpot: Spot;
    if (Q.inLounge && Q.current?.tag?.startsWith('lounge')) {
      idx = Number(Q.current.tag.slice(6));
      place = this.ceoLoungeSpot(idx, id);
      if (!place) { giveUp(); return; }
      guestSpot = Q.current.spot;
    } else {
      this.endCeoChat();
      // invitation accepted — only someone with no task, and never while a run is active
      if (this.runActive || !this.isFree(id) || !this.atOwnDesk(id)) { giveUp(); return; }
      const taken = this.loungeTaken();
      // the coffee counter first (standing, facing each other), else the sofa
      const pick = [3, 4, 0, 1].find((i) => !taken.has(`lounge${i}`) && !!this.ceoLoungeSpot(i, id));
      if (pick === undefined) { giveUp(); return; }
      idx = pick;
      place = this.ceoLoungeSpot(idx, id)!;
      const base = LOUNGE_SPOTS[idx];
      const spot: Spot = base.sit ? base : { ...base, face: Math.atan2(place.spot.x - base.x, place.spot.z - base.z) };
      // the same ambient rest the idle behaviour uses: any real task interrupts it at once
      Q.queue = [];
      this.push(id, { spot, activity: 'listening', dwell: 40, tag: `lounge${idx}`, lookAt: this.ceoHead });
      Q.inLounge = true;
      guestSpot = spot;
    }
    Q.idleSince = this.t; // stays until the 대표 has walked over
    st.kind = 'lounge'; st.guest = id; st.guestSpot = guestSpot; st.then = null;
    st.loungeIdx = place.seat;
    this.log(`CEO to lounge with ${id} (place ${idx}${place.seat !== null ? `, sits on ${place.seat}` : ''})`);
    this.ceoGo(place.spot, this.head(id), () => { st.waitGuest = true; st.leaveAt = this.t + 30; });
  }

  private tickCeo(dt: number) {
    const S = useStore.getState();
    const st = this.stroll, ceo = this.world.ceo;
    if (this.ceoWaiters.length) {
      const home = ceo.isSeated && st.state === 'seat';
      this.ceoWaiters = this.ceoWaiters.filter((w) => { if (home || this.t >= w.deadline) { w.fn(); return false; } return true; });
    }
    if (!S.ceoStroll || this.ceoDuty()) {
      if (st.state !== 'seat') this.ceoHome(S.ceoStroll);
      st.nextAt = Math.max(st.nextAt, this.t + 8);
      return;
    }
    // paused: the scene stays as it is so the lecturer can talk about it
    if (S.paused) { st.nextAt += dt; st.leaveAt += dt; st.startedAt += dt; return; }
    switch (st.state) {
      case 'seat':
        if (this.t >= st.nextAt && !ceo.isMoving) { st.stops = 0; st.plan = 2 + Math.floor(this.rand() * 3); this.ceoNextStop(); }
        break;
      case 'walking':
        if (this.t - st.startedAt > 70) { this.endCeoChat(); this.ceoReturn(); } // could not get there → go back
        else if (st.kind === 'lounge' && st.guest && !this.q[st.guest].inLounge) {
          // real work called the employee away while the 대표 was walking over → no need to go on
          this.log(`CEO lounge: ${st.guest} was called away`);
          this.endCeoChat(); st.stops++;
          if (st.stops >= st.plan) this.ceoReturn(); else this.ceoNextStop();
        }
        break;
      case 'at': {
        if (st.waitGuest && st.guest) {
          // lounge: start chatting when the employee has sat down; give up if real work took them away
          const Q = this.q[st.guest], c = this.world.chars[st.guest];
          if (!Q.inLounge) { st.leaveAt = this.t; st.waitGuest = false; }
          else if (Q.current?.tag?.startsWith('lounge') && Q.arrivedAt !== null && !c.isMoving) {
            st.waitGuest = false;
            const id = st.guest;
            Q.idleSince = this.t; // stays for the chat

            this.sayLines(strollLines('lounge', id, st.pick++));
            this.sayLines(strollLines(this.rand() < 0.5 ? 'play' : 'lounge', id, st.pick++), 7.8);
            ceo.setActivity('talking');
            c.command({ spot: st.guestSpot!, activity: 'listening', lookAt: this.ceoHead });
            if (!c.isSeated) c.turnTo(Math.atan2(ceo.pos.x - c.pos.x, ceo.pos.z - c.pos.z));
            st.leaveAt = this.t + 16;
          }
        }
        // an employee needs this very spot for real work → the 대표 steps aside
        const needed = AGENT_IDS.some((id) => id !== st.guest && !!this.q[id].current && !this.q[id].current!.tag?.startsWith('lounge') && this.q[id].arrivedAt === null && Math.hypot(this.q[id].current!.spot.x - ceo.pos.x, this.q[id].current!.spot.z - ceo.pos.z) < 0.9);
        if (!needed && this.t < st.leaveAt) break;
        if (!needed && st.then === 'lounge' && st.guest) { this.ceoToLounge(st.guest); break; }
        this.log(`CEO leaves ${st.kind ?? '-'}${st.guest ? ' ' + st.guest : ''}${needed ? ' (spot needed for work)' : ''}`);
        this.endCeoChat();
        st.stops++;
        if (st.stops >= st.plan) this.ceoReturn(); else this.ceoNextStop();
        break;
      }
      case 'returning':
        if (ceo.isSeated) { st.state = 'seat'; st.nextAt = this.t + 12 + this.rand() * 10; }
        break;
    }
  }

  /** tests and debugging: what the 대표's walk is doing */
  debugStroll() {
    const st = this.stroll, c = this.world.ceo;
    return { state: st.state, kind: st.kind, guest: st.guest, last: st.last, stops: st.stops, plan: st.plan, nextIn: +(st.nextAt - this.t).toFixed(1), duty: this.ceoDuty(), pos: [+c.pos.x.toFixed(2), +c.pos.z.toFixed(2)], phase: c.phase, act: c.activityNow };
  }

  private visitSpot(target: AgentId) {
    const n = this.visitSlots.get(target) ?? 0;
    this.visitSlots.set(target, n + 1);
    return deskVisitSpot(target, n % 2);
  }

  private lastMeeting: Parameters<typeof drawMeetingDisplay>[1] | null = null;
  private drawMeeting(state: Parameters<typeof drawMeetingDisplay>[1]) {
    this.lastMeeting = state;
    drawMeetingDisplay(this.world.office.meetingDisplay, state);
  }

  /** The CEO renamed someone: redraw every screen that shows a name. Purely visual — no work event is created. */
  refreshNames() {
    for (const id of AGENT_IDS) this.redrawMonitor(id);
    if (this.lastMeeting) this.drawMeeting(this.lastMeeting);
  }

  private redrawMonitor(id: AgentId) {
    const a = useStore.getState().agents[id];
    const statusKo = { idle: '대기', working: '업무 중', moving: '이동 중', collaborating: '협업 중', meeting: '회의 중', reviewing: '검토 중', awaiting_approval: '승인 대기', done: '완료', error: '오류' }[a.status];
    drawMonitor(this.world.office.monitors[id], id, { status: statusKo, task: a.task, tool: a.tool, mode: this.mode, lines: this.monitorLines[id] });
  }

  handle(e: OfficeEvent) {
    this.mode = e.mode;
    const S = useStore.getState();
    const actor = AGENT_IDS.includes(e.agent_id as AgentId) ? (e.agent_id as AgentId) : null;
    const auto = S.autoCamera;
    this.log(`EV ${e.event_type} ${e.agent_id}${e.target_agents?.length ? ' → ' + e.target_agents.join(',') : ''}`);
    const focus = (id: AgentId, kind: 'meeting' | 'ceo' | 'agent' = 'agent') => { if (auto) this.world.focusEvent(id, kind); };
    if (actor) {
      const time = e.timestamp.slice(11, 19);
      this.monitorLines[actor] = [...this.monitorLines[actor], `${time} ${e.event_type}`].slice(-8);
    }

    switch (e.event_type) {
      case 'TASK_RECEIVED': {
        this.runActive = true;
        this.visitSlots.clear();
        this.ceoHome(true);
        this.push('ATLAS', { spot: CEO_VISIT[0], activity: 'listening', dwell: 5.5, tag: 'ceo', lookAt: this.ceoHead, onArrive: () => this.whenCeoHome(() => { this.ceoReact('talking', 'ATLAS', 3); this.converse(e); }, 4) }, true);
        focus('ATLAS', 'ceo');
        break;
      }
      case 'PLANNING_STARTED':
      case 'INTEGRATION_STARTED': {
        this.toDesk('ATLAS', 'typing');
        focus('ATLAS');
        break;
      }
      case 'PLAN_CREATED': {
        if (actor) this.toDesk(actor, 'writing');
        break;
      }
      case 'TASK_ASSIGNED': {
        const target = e.target_agents?.[0];
        if (!target || !actor) break;
        if (target === actor) { this.toDesk(actor, 'typing'); break; }
        // the assignee is called back from the lounge: a task has really been assigned to them
        if (this.q[target].current?.tag?.startsWith('lounge')) this.toDesk(target, 'listening');
        this.push(actor, {
          spot: this.visitSpot(target), activity: 'talking', dwell: 5, lookAt: this.head(target),
          onArrive: () => {
            if (!this.converse(e)) this.world.say(actor, e.current_action, 4, target);
            const tq = this.q[target];
            if (!tq.queue.length && this.world.chars[target].isSeated) this.world.chars[target].setActivity('listening');
          },
        });
        // after the last assignment ATLAS goes back to his desk (queued, not instant)
        this.toDesk(actor, 'typing', 0, true);
        break;
      }
      case 'RESEARCH_STARTED':
      case 'DOCUMENT_WRITING':
      case 'DEVELOPMENT_STARTED':
      case 'CONTENT_GENERATION_STARTED': {
        if (!actor) break;
        this.q[actor].workActivity = WORK_ACT[actor];
        // stay visibly at work for a few seconds even if the real call returned faster than the walk to the desk
        this.toDesk(actor, WORK_ACT[actor], 5);
        focus(actor);
        break;
      }
      case 'TOOL_CALL_STARTED': {
        if (!actor) break;
        const tool = e.tool_name ?? '';
        const act: Activity = tool === 'planner' ? 'writing' : tool === 'web_search' ? 'typing' : tool === 'json_validator' ? 'reading' : 'typing';
        const Q = this.q[actor];
        // only change activity if the agent is (or will be) at the desk
        const last = Q.queue[Q.queue.length - 1] ?? Q.current;
        // a call made for a meeting statement happens AT the meeting table — do not walk back to the desk for it
        if (last?.tag === 'meeting') break;
        if (last?.tag === 'desk') { if (Q.queue.length) last.activity = act; else this.world.chars[actor].setActivity(act); }
        else this.toDesk(actor, act);
        break;
      }
      case 'TOOL_CALL_FINISHED': {
        if (!actor) break;
        const Q = this.q[actor];
        if (!Q.queue.length && Q.current?.tag === 'desk') this.world.chars[actor].setActivity(Q.workActivity);
        break;
      }
      case 'COLLABORATION_REQUESTED': {
        const target = e.target_agents?.[0];
        if (!actor || !target) break;
        this.push(actor, {
          spot: this.visitSpot(target), activity: 'talking', dwell: 5, lookAt: this.head(target),
          onArrive: () => { this.converse(e); },
        });
        this.toDesk(actor, WORK_ACT[actor], 0, true);
        focus(actor);
        break;
      }
      case 'MEETING_STARTED': {
        const ps = e.target_agents ?? [];
        this.meetingSeat.clear();
        let seat = 1;
        for (const p of ps) {
          const idx = p === 'ATLAS' ? 0 : seat++;
          this.meetingSeat.set(p, idx);
          this.push(p, { spot: MEETING_SEATS[idx % MEETING_SEATS.length], activity: 'listening', dwell: 2, tag: 'meeting', lookAt: () => (this.speaking ? this.world.chars[this.speaking].headWorldPosition(new THREE.Vector3()) : new THREE.Vector3(-13.8, 1.6, -5.5)) });
        }
        this.drawMeeting({ title: '회의', agenda: String(e.data?.agenda ?? e.current_action), lines: [], mode: e.mode });
        focus(ps[0] ?? 'ATLAS', 'meeting');
        break;
      }
      case 'AGENT_MESSAGE': {
        if (!actor) break;
        const text = String(e.data?.text ?? '');
        this.world.say(actor, text, Math.min(10, 3 + text.length * 0.05));
        if (e.data?.channel === 'meeting') {
          this.speaking = actor;
          const ch = this.world.chars[actor];
          if (this.atMeeting(actor)) ch.setActivity('talking');
          for (const p of AGENT_IDS) if (p !== actor && this.meetingSeat.has(p) && this.atMeeting(p)) this.world.chars[p].setActivity('listening');
          const st = useStore.getState();
          this.drawMeeting({ title: '회의', agenda: st.meeting.agenda, lines: st.meeting.lines, mode: e.mode });
          if (st.voice) speak(actor, withAgentNames(text), () => this.world.chars[actor].talk(Math.min(12, 2 + text.length * 0.07)));
        }
        break;
      }
      case 'MEETING_ENDED': {
        const st = useStore.getState();
        this.drawMeeting({ title: '회의 종료', agenda: st.meeting.agenda, lines: st.meeting.lines, mode: e.mode, decisions: (e.data?.decisions as string[]) ?? [] });
        for (const p of e.target_agents ?? []) {
          const Q = this.q[p];
          Q.queue = Q.queue.filter((t) => t.tag !== 'meeting'); // not started yet → the meeting is over, skip it
          if (this.atMeeting(p)) this.world.chars[p].setActivity('idle');
          const late = Q.current?.tag === 'meeting' && Q.arrivedAt === null; // still on the way
          this.toDesk(p, 'idle', 0);
          if (late) this.next(p);
        }
        this.speaking = null;
        this.meetingSeat.clear();
        break;
      }
      case 'SUBTASK_COMPLETED': {
        if (!actor) break;
        const Q = this.q[actor];
        // finished — but if the employee is still on the way to the desk (or has only just sat down), let the work be seen first
        const shown = Q.current?.tag === 'desk' && Q.arrivedAt !== null && this.t - Q.arrivedAt >= Q.current.dwell;
        if (!Q.queue.length && shown) { this.world.chars[actor].setActivity('idle'); this.world.chars[actor].nod(); }
        else this.toDesk(actor, 'idle');
        this.converse(e);
        break;
      }
      case 'REVIEW_STARTED': {
        this.q.CHECK.workActivity = 'reading';
        this.toDesk('CHECK', 'reading');
        focus('CHECK');
        break;
      }
      case 'REVISION_REQUESTED': {
        const target = e.target_agents?.[0];
        if (!target) break;
        this.push('CHECK', {
          spot: this.visitSpot(target), activity: 'talking', dwell: 4, lookAt: this.head(target),
          onArrive: () => { this.converse(e); },
        });
        this.toDesk('CHECK', 'reading');
        focus('CHECK');
        break;
      }
      case 'REVIEW_COMPLETED': {
        this.toDesk('CHECK', 'idle');
        break;
      }
      case 'APPROVAL_REQUIRED': {
        const who = actor ?? 'ATLAS';
        this.ceoHome(true);
        this.push(who, { spot: CEO_VISIT[0], activity: 'waiting', dwell: 1, tag: 'ceo', lookAt: this.ceoHead, onArrive: () => this.whenCeoHome(() => { this.converse(e); this.ceoReact('listening', who); }, 6) });
        focus(who, 'ceo');
        break;
      }
      case 'APPROVAL_RESOLVED': {
        const ch = this.world.chars.ATLAS;
        ch.nod();
        this.ceoReact('talking', 'ATLAS', 2.5);
        if (e.data?.approved) this.world.ceo.nod();
        this.converse(e);
        break;
      }
      case 'TASK_COMPLETED': {
        this.runActive = false;
        this.ceoIdleAt = this.t;
        this.toDesk('ATLAS', 'idle', 0);
        for (const id of AGENT_IDS) this.q[id].idleSince = this.t;
        break;
      }
      case 'TASK_FAILED': {
        if (actor && e.task_id !== e.project_id) {
          this.toDesk(actor, 'error');
        } else {
          this.runActive = false;
          this.ceoHome(true);
          this.push('ATLAS', { spot: CEO_VISIT[0], activity: 'talking', dwell: 4, tag: 'ceo', lookAt: this.ceoHead, onArrive: () => { this.world.say('ATLAS', `오류 보고: ${e.error_message ?? e.current_action}`, 7, 'CEO'); this.ceoReact('listening', 'ATLAS', 7); } });
          this.toDesk('ATLAS', 'idle');
          focus('ATLAS', 'ceo');
        }
        break;
      }
      case 'CEO_DIRECTIVE': {
        const target = e.target_agents?.[0];
        this.converse(e);
        this.ceoReact('talking', null, 2.5);
        break;
      }
      case 'AGENT_IDLE': {
        if (actor) this.toDesk(actor, 'idle');
        break;
      }
      default: break;
    }
    // refresh monitors touched by this event (after store reducer ran)
    queueMicrotask(() => {
      const ids = new Set<AgentId>();
      if (actor) ids.add(actor);
      for (const t of e.target_agents ?? []) ids.add(t);
      for (const id of ids) this.redrawMonitor(id);
    });
  }

  /** Put everyone back to their desks (used when switching modes / reset). */
  resetPositions() {
    this.runActive = false;
    this.lines = [];
    this.world.clearBubbles();
    // the 대표 was out on a walk: the chat is over, walk back to the desk (the next walk starts later)
    this.ceoWaiters = [];
    if (this.stroll.state !== 'seat') { this.endCeoChat(); this.ceoReturn(); }
    for (const id of AGENT_IDS) {
      this.q[id].queue = [];
      this.q[id].inLounge = false;
      this.toDesk(id, 'idle');
      this.monitorLines[id] = [];
      this.redrawMonitor(id);
    }
  }

  debugQueues() {
    return Object.fromEntries(AGENT_IDS.map((id) => { const c = this.world.chars[id]; const Q = this.q[id]; return [id, { q: Q.queue.length, cur: Q.current?.tag, arrived: Q.arrivedAt, curSpot: Q.current ? [+Q.current.spot.x.toFixed(2), +Q.current.spot.z.toFixed(2)] : null, pos: [+c.pos.x.toFixed(2), +c.pos.z.toFixed(2)], act: c.activityNow, phase: c.phase }]; }));
  }
}

// ── optional speech synthesis (browser built-in, no API cost)
let voices: SpeechSynthesisVoice[] = [];
if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  const load = () => { voices = window.speechSynthesis.getVoices(); };
  load();
  window.speechSynthesis.onvoiceschanged = load;
}
export function speak(id: AgentId, text: string, onStart?: () => void) {
  if (!('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(text.slice(0, 200));
  u.lang = 'ko-KR';
  const ko = voices.filter((v) => v.lang?.startsWith('ko'));
  if (ko.length) u.voice = ko[AGENT_IDS.indexOf(id) % ko.length];
  u.pitch = AGENTS[id].voice.pitch;
  u.rate = AGENTS[id].voice.rate;
  u.onstart = () => onStart?.();
  window.speechSynthesis.speak(u);
}
export { TOOL_LABEL_KO };
