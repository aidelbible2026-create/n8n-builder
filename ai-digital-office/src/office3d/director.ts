import * as THREE from 'three';
import type { AgentId, OfficeEvent } from '../../shared/types';
import { AGENT_IDS } from '../../shared/types';
import { AGENTS, TOOL_LABEL_KO, withAgentNames } from '../../shared/agents';
import { dialogueFor, type DialogueLine } from '../../shared/dialogue';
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
 * labelled DEMO script. The director never invents work; the only autonomous
 * behaviour is idle-time rest in the lounge while an agent has no task.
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
      this.world.say(line.speaker, line.text, line.seconds, line.to);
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
    if (this.t >= this.ceoIdleAt) { this.ceoIdleAt = Infinity; this.world.ceo.command({ spot: CEO_SEAT, activity: 'idle', lookAt: null }); }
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
        const taken = new Set(AGENT_IDS.filter((a) => this.q[a].inLounge).map((a) => (this.q[a].current?.tag ?? '')));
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
        this.push('ATLAS', { spot: CEO_VISIT[0], activity: 'listening', dwell: 5.5, lookAt: this.ceoHead, onArrive: () => { this.ceoReact('talking', 'ATLAS', 3); this.converse(e); } }, true);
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
        this.push(who, { spot: CEO_VISIT[0], activity: 'waiting', dwell: 1, lookAt: this.ceoHead, onArrive: () => { this.converse(e); this.ceoReact('listening', who); } });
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
          this.push('ATLAS', { spot: CEO_VISIT[0], activity: 'talking', dwell: 4, lookAt: this.ceoHead, onArrive: () => { this.world.say('ATLAS', `오류 보고: ${e.error_message ?? e.current_action}`, 7, 'CEO'); this.ceoReact('listening', 'ATLAS', 7); } });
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
