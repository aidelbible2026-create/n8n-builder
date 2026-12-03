import type { AgentId, EventType, LocationId, OfficeEvent, TaskStatus } from './types';
import { AGENTS, TOOL_LABEL_KO, withAgentNames } from './agents';
import { type Scenario, withDemoBanner } from './scenarios';

/** New DEMO documents use the names the CEO has given the employees (documents already made are never rewritten). */
const named = (text: string) => withDemoBanner(withAgentNames(text));

/**
 * DEMO MODE runner — a clearly labelled, pre-scripted simulation that runs
 * entirely in the browser (no server, no network, no API). Every event it
 * emits carries mode: 'demo'. It never claims to be real work.
 */

export interface DemoArtifact {
  id: string;
  run_id: string;
  agent_id: AgentId;
  title: string;
  content: string;
  version: number;
  created_at: string;
  mode: 'demo';
}

type Step =
  | { kind: 'event'; wait: number; ev: Partial<OfficeEvent> & { event_type: EventType; agent_id: OfficeEvent['agent_id'] }; artifact?: Omit<DemoArtifact, 'id' | 'run_id' | 'created_at' | 'mode'>; countDone?: boolean }
  | { kind: 'approval'; wait: number };

const WORK_EVENT: Record<AgentId, EventType> = {
  ATLAS: 'PLANNING_STARTED',
  LUMI: 'RESEARCH_STARTED',
  NOAH: 'DOCUMENT_WRITING',
  CODE: 'DEVELOPMENT_STARTED',
  PIXEL: 'CONTENT_GENERATION_STARTED',
  CHECK: 'REVIEW_STARTED',
};

let seq = 0;
const uid = (p: string) => `${p}_${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export class DemoRunner {
  readonly runId = uid('demo');
  private steps: Step[] = [];
  private idx = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private paused = false;
  private stopped = false;
  private waitingApproval = false;
  private done = 0;
  private total: number;
  speed = 1;

  constructor(
    private scenario: Scenario,
    private emit: (e: OfficeEvent) => void,
    private onArtifact: (a: DemoArtifact) => void,
    private onFinish?: () => void,
  ) {
    this.total = scenario.demo.subtasks.length;
    this.build();
  }

  get isPaused() { return this.paused; }
  get isWaitingApproval() { return this.waitingApproval; }
  get position() { return { index: this.idx, total: this.steps.length }; }

  start() { this.schedule(); }

  pause() {
    if (this.paused || this.stopped) return;
    this.paused = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.raw({ event_type: 'RUN_PAUSED', agent_id: 'SYSTEM', current_action: '시연 일시정지', task_status: 'paused' });
  }

  resume() {
    if (!this.paused || this.stopped) return;
    this.paused = false;
    this.raw({ event_type: 'RUN_RESUMED', agent_id: 'SYSTEM', current_action: '시연 재개', task_status: 'in_progress' });
    this.schedule();
  }

  /** Execute exactly one step (used in step-by-step lecture mode). */
  step() {
    if (this.stopped || this.waitingApproval) return;
    if (!this.paused) this.pause();
    this.execNext();
  }

  setSpeed(s: number) {
    this.speed = Math.max(0.25, Math.min(4, s));
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  approve(approved: boolean, comment = '') {
    if (!this.waitingApproval) return;
    this.waitingApproval = false;
    this.raw({
      event_type: 'APPROVAL_RESOLVED', agent_id: 'CEO', current_action: approved ? '대표 승인' : `대표 반려${comment ? ': ' + comment : ''}`,
      task_status: approved ? 'completed' : 'cancelled', data: { approved, comment },
    });
    this.raw({
      event_type: approved ? 'TASK_COMPLETED' : 'TASK_FAILED', agent_id: 'ATLAS',
      current_action: approved ? '프로젝트 완료 (모의)' : '대표 반려로 종료 (모의)', task_status: approved ? 'completed' : 'cancelled',
      target_location: 'DESK_ATLAS', error_message: approved ? null : '대표 반려',
    });
    this.idx = this.steps.length;
    this.onFinish?.();
  }

  // ───────────────────────────────────────────
  private schedule() {
    if (this.paused || this.stopped || this.waitingApproval) return;
    if (this.idx >= this.steps.length) return;
    const s = this.steps[this.idx];
    this.timer = setTimeout(() => {
      this.timer = null;
      this.execNext();
      this.schedule();
    }, (s.wait * 1000) / this.speed);
  }

  private execNext() {
    if (this.idx >= this.steps.length) return;
    const s = this.steps[this.idx++];
    if (s.kind === 'approval') {
      this.waitingApproval = true;
      return;
    }
    let ref: string | null = null;
    if (s.artifact) {
      ref = uid('art');
      this.onArtifact({ ...s.artifact, id: ref, run_id: this.runId, created_at: new Date().toISOString(), mode: 'demo' });
    }
    if (s.countDone) this.done++;
    this.raw({ ...s.ev, result_reference: ref ?? s.ev.result_reference ?? null });
  }

  private raw(p: Partial<OfficeEvent> & { event_type: EventType; agent_id: OfficeEvent['agent_id'] }) {
    const e: OfficeEvent = {
      event_id: uid('ev'),
      project_id: this.runId,
      task_id: p.task_id ?? this.runId,
      agent_id: p.agent_id,
      event_type: p.event_type,
      timestamp: new Date().toISOString(),
      task_status: (p.task_status ?? 'in_progress') as TaskStatus,
      current_action: p.current_action ?? '',
      target_location: p.target_location ?? null,
      target_agents: p.target_agents,
      tool_name: p.tool_name ?? null,
      result_reference: p.result_reference ?? null,
      token_usage: null, // DEMO: no API usage
      cost: 0,
      error_message: p.error_message ?? null,
      mode: 'demo',
      data: p.data,
      progress: { done: this.done, total: this.total },
    };
    this.emit(e);
  }

  private build() {
    const sc = this.scenario;
    const d = sc.demo;
    const S = this.steps;
    type EvStep = Extract<Step, { kind: 'event' }>;
    const ev = (wait: number, e: Omit<EvStep, 'kind' | 'wait'>) => S.push({ kind: 'event', wait, ...e });

    ev(0.5, { ev: { event_type: 'TASK_RECEIVED', agent_id: 'ATLAS', current_action: `대표 지시 수신: ${sc.title}`, target_location: 'CEO_OFFICE', task_status: 'received', data: { instruction: sc.instruction, task_title: sc.title } } });
    ev(7, { ev: { event_type: 'PLANNING_STARTED', agent_id: 'ATLAS', current_action: '목표 분석 및 업무 계획 수립', target_location: 'DESK_ATLAS', task_status: 'planning' } });
    ev(5, { ev: { event_type: 'TOOL_CALL_STARTED', agent_id: 'ATLAS', current_action: TOOL_LABEL_KO.planner, tool_name: 'planner', target_location: 'DESK_ATLAS', task_status: 'planning' } });
    ev(4, { ev: { event_type: 'TOOL_CALL_FINISHED', agent_id: 'ATLAS', current_action: '계획 수립 완료', tool_name: 'planner', target_location: 'DESK_ATLAS', task_status: 'planning' } });
    ev(1, {
      ev: {
        event_type: 'PLAN_CREATED', agent_id: 'ATLAS', current_action: `하위 업무 ${d.subtasks.length}개로 분해`, target_location: 'DESK_ATLAS', task_status: 'in_progress',
        data: { plan: { goal: d.goal, subtasks: d.subtasks.map((s) => ({ id: s.id, agent: s.agent, title: s.title, depends_on: s.depends_on })) } },
      },
    });

    // assignment walk-around
    for (const st of d.subtasks) {
      ev(st === d.subtasks[0] ? 1.5 : 6, {
        ev: { event_type: 'TASK_ASSIGNED', agent_id: 'ATLAS', task_id: st.id, current_action: `${st.agent}에게 "${st.title}" 배정`, target_location: AGENTS[st.agent].desk, target_agents: [st.agent], task_status: 'in_progress', data: { task_title: st.title } },
      });
    }

    if (d.meeting) {
      const m = d.meeting;
      ev(6, { ev: { event_type: 'MEETING_STARTED', agent_id: 'ATLAS', current_action: `회의 시작: ${m.agenda}`, target_location: 'MEETING_ROOM', target_agents: m.participants, task_status: 'in_progress', data: { agenda: m.agenda } } });
      let first = true;
      for (const l of m.lines) {
        ev(first ? 13 : 5.5, { ev: { event_type: 'AGENT_MESSAGE', agent_id: l.agent, current_action: '회의 발언', target_location: 'MEETING_ROOM', task_status: 'in_progress', data: { text: l.text, channel: 'meeting', agenda: m.agenda } } });
        first = false;
      }
      ev(4, {
        ev: { event_type: 'MEETING_ENDED', agent_id: 'ATLAS', current_action: '회의 종료 · 회의록 작성', target_location: 'MEETING_ROOM', target_agents: m.participants, task_status: 'in_progress', data: { decisions: m.decisions } },
        artifact: { agent_id: 'ATLAS', title: `회의록: ${m.agenda}`, content: named(`# 회의록\n\n## 안건\n${m.agenda}\n\n## 발언\n${m.lines.map((l) => `- **${l.agent}**: ${l.text}`).join('\n')}\n\n## 합의 사항\n${m.decisions.map((x) => `- ${x}`).join('\n')}`), version: 1 },
      });
    }

    // execution in dependency waves
    const doneSet = new Set<string>();
    const remaining = [...d.subtasks];
    let firstWave = true;
    while (remaining.length) {
      const wave = remaining.filter((s) => s.depends_on.every((x) => doneSet.has(x)));
      if (!wave.length) break;
      wave.forEach((st, i) => {
        for (const dep of st.depends_on) {
          const owner = d.subtasks.find((x) => x.id === dep)!.agent;
          if (owner !== st.agent) {
            ev(i === 0 && !firstWave ? 3 : 2, {
              ev: { event_type: 'COLLABORATION_REQUESTED', agent_id: st.agent, task_id: st.id, current_action: `${owner}의 결과물을 받아 협업`, target_location: AGENTS[owner].desk, target_agents: [owner], task_status: 'in_progress', data: { from: owner, dependency: dep, task_title: d.subtasks.find((x) => x.id === dep)?.title ?? '' } },
            });
          }
        }
        ev(i === 0 ? (firstWave ? 6 : 6) : 1.2, {
          ev: { event_type: WORK_EVENT[st.agent], agent_id: st.agent, task_id: st.id, current_action: st.title, target_location: AGENTS[st.agent].desk, task_status: 'in_progress' },
        });
      });
      wave.forEach((st, i) => {
        if (st.tool) {
          ev(i === 0 ? 4 : 1.5, {
            ev: { event_type: 'TOOL_CALL_STARTED', agent_id: st.agent, task_id: st.id, current_action: `${TOOL_LABEL_KO[st.tool] ?? st.tool}${st.toolDetail ? ': ' + st.toolDetail : ''}`, tool_name: st.tool, target_location: AGENTS[st.agent].desk, task_status: 'in_progress' },
          });
        }
      });
      wave.forEach((st, i) => {
        if (st.tool) ev(i === 0 ? 5 : 2, { ev: { event_type: 'TOOL_CALL_FINISHED', agent_id: st.agent, task_id: st.id, current_action: `${TOOL_LABEL_KO[st.tool] ?? st.tool} 완료`, tool_name: st.tool, target_location: AGENTS[st.agent].desk, task_status: 'in_progress' } });
      });
      wave.forEach((st, i) => {
        ev(i === 0 ? 5 : 2.5, {
          ev: { event_type: 'SUBTASK_COMPLETED', agent_id: st.agent, task_id: st.id, current_action: `완료: ${st.title}`, target_location: AGENTS[st.agent].desk, task_status: 'completed', tool_name: 'artifact_store', data: { task_title: st.title } },
          artifact: { agent_id: st.agent, title: st.title, content: named(st.output), version: 1 },
          countDone: true,
        });
        doneSet.add(st.id);
      });
      for (const w of wave) remaining.splice(remaining.indexOf(w), 1);
      firstWave = false;
    }

    // review
    ev(4, { ev: { event_type: 'REVIEW_STARTED', agent_id: 'CHECK', current_action: `결과물 ${d.subtasks.length}건 품질 검증`, target_location: 'DESK_CHECK', target_agents: [...new Set(d.subtasks.map((s) => s.agent))], task_status: 'review' } });
    ev(6, { ev: { event_type: 'TOOL_CALL_STARTED', agent_id: 'CHECK', current_action: '사실관계·형식 검증', tool_name: 'json_validator', target_location: 'DESK_CHECK', task_status: 'review' } });
    ev(4, { ev: { event_type: 'TOOL_CALL_FINISHED', agent_id: 'CHECK', current_action: '검증 완료', tool_name: 'json_validator', target_location: 'DESK_CHECK', task_status: 'review' } });
    for (const st of d.subtasks.filter((s) => s.revision)) {
      ev(2, { ev: { event_type: 'REVISION_REQUESTED', agent_id: 'CHECK', task_id: st.id, current_action: `${st.agent}에게 수정 요청: ${st.revision!.issue}`, target_location: AGENTS[st.agent].desk, target_agents: [st.agent], task_status: 'revision', data: { issue: st.revision!.issue } } });
      ev(7, { ev: { event_type: WORK_EVENT[st.agent], agent_id: st.agent, task_id: st.id, current_action: `수정 반영: ${st.title}`, target_location: AGENTS[st.agent].desk, task_status: 'revision' } });
      ev(8, {
        ev: { event_type: 'SUBTASK_COMPLETED', agent_id: st.agent, task_id: st.id, current_action: `수정 완료: ${st.title} (v2)`, target_location: AGENTS[st.agent].desk, task_status: 'completed', tool_name: 'artifact_store', data: { task_title: st.title } },
        artifact: { agent_id: st.agent, title: `${st.title} (v2 수정본)`, content: named(st.output + st.revision!.fixed), version: 2 },
      });
    }
    ev(3, {
      ev: { event_type: 'REVIEW_COMPLETED', agent_id: 'CHECK', current_action: '품질 검증 보고서 작성 완료', target_location: 'DESK_CHECK', task_status: 'completed', tool_name: 'artifact_store' },
      artifact: { agent_id: 'CHECK', title: '품질 검증 보고서', content: named(d.review), version: 1 },
    });

    // integration & approval
    ev(3, { ev: { event_type: 'INTEGRATION_STARTED', agent_id: 'ATLAS', current_action: '결과물 통합 및 최종 보고서 작성', target_location: 'DESK_ATLAS', task_status: 'in_progress' } });
    ev(7, {
      ev: { event_type: 'APPROVAL_REQUIRED', agent_id: 'ATLAS', current_action: '대표실에서 최종 승인 요청', target_location: 'CEO_OFFICE', task_status: 'awaiting_approval', data: { title: '최종 보고서 승인', kind: 'final_report' } },
      artifact: { agent_id: 'ATLAS', title: `최종 보고서: ${sc.title}`, content: named(d.final), version: 1 },
    });
    S.push({ kind: 'approval', wait: 0 });
  }
}
