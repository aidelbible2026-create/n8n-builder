import type { AgentId, ApprovalKind, EventType, LocationId, OfficeEvent, PlanSubtask, ProjectPlan, TaskStatus, TokenUsage } from '../shared/types';
import { AGENTS, TOOL_LABEL_KO, systemPromptFor } from '../shared/agents';
import { budgetEnforced, config, endpointIsMock } from './config';
import { audit, db, newId, nowIso, readArtifact, saveArtifact } from './db';
import { BudgetExceededError, callClaude, describeError, type CallResult } from './llm';
import { addMemory, memoryContext } from './memory';
import { getSkill, listSkills } from './skills';
import { estimateRunUsd } from './pricing';

/**
 * LIVE MODE ORCHESTRATOR
 *
 * CEO instruction → ATLAS goal analysis & plan (structured output)
 * → assignment → (optional real agent meeting) → DAG execution with
 * parallelism and dependencies → CHECK review → bounded revisions →
 * ATLAS integration → CEO approval → completion + memory.
 *
 * Every OfficeEvent emitted here corresponds to something that actually
 * happened in this process (an API call started/finished, a file was saved,
 * a JSON was validated, an approval was requested...). Nothing is simulated.
 */

type Emit = (e: OfficeEvent) => void;

const WORK_EVENT: Record<AgentId, EventType> = {
  ATLAS: 'PLANNING_STARTED', LUMI: 'RESEARCH_STARTED', NOAH: 'DOCUMENT_WRITING', CODE: 'DEVELOPMENT_STARTED', PIXEL: 'CONTENT_GENERATION_STARTED', CHECK: 'REVIEW_STARTED',
};
const WORKERS: AgentId[] = ['LUMI', 'NOAH', 'CODE', 'PIXEL', 'ATLAS'];

const PLAN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['goal', 'problem_statement', 'subtasks', 'needs_meeting', 'meeting_agenda', 'meeting_participants'],
  properties: {
    goal: { type: 'string', description: '한 문장 목표' },
    problem_statement: { type: 'string', description: '해결해야 할 문제와 결과물 정의 (3문장 이내)' },
    subtasks: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'agent', 'title', 'instructions', 'depends_on', 'expected_output', 'skill_id'],
        properties: {
          id: { type: 'string', description: 'S1, S2 ...' },
          agent: { type: 'string', enum: WORKERS },
          title: { type: 'string' },
          instructions: { type: 'string' },
          depends_on: { type: 'array', items: { type: 'string' } },
          expected_output: { type: 'string' },
          skill_id: { type: 'string', description: '사용할 스킬 name 또는 빈 문자열' },
        },
      },
    },
    needs_meeting: { type: 'boolean' },
    meeting_agenda: { type: 'string' },
    meeting_participants: { type: 'array', items: { type: 'string', enum: ['ATLAS', 'LUMI', 'NOAH', 'CODE', 'PIXEL', 'CHECK'] } },
  },
};

const REVIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['overall_comment', 'items'],
  properties: {
    overall_comment: { type: 'string' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['subtask_id', 'verdict', 'issues', 'fix_request'],
        properties: {
          subtask_id: { type: 'string' },
          verdict: { type: 'string', enum: ['pass', 'revise'] },
          issues: { type: 'array', items: { type: 'string' } },
          fix_request: { type: 'string' },
        },
      },
    },
  },
};

const DECISION_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['decisions', 'followups'],
  properties: { decisions: { type: 'array', items: { type: 'string' } }, followups: { type: 'array', items: { type: 'string' } } },
};

export class StopError extends Error {}

export interface ApprovalDecision { approved: boolean; comment: string }

export class LiveRun {
  readonly id = newId('run');
  status: TaskStatus = 'received';
  paused = false;
  protected stopRequested = false;
  protected resumeWaiters: (() => void)[] = [];
  protected approvalWaiters = new Map<string, (d: ApprovalDecision) => void>();
  protected directives: { agent: AgentId | null; text: string; at: string }[] = [];
  protected spent = 0;
  protected inTok = 0;
  protected outTok = 0;
  protected seq = 0;
  plan: ProjectPlan | null = null;
  protected outputs = new Map<string, { artifactId: string; text: string; agent: AgentId; title: string; version: number }>();
  protected done = new Set<string>();
  protected failed = new Set<string>();
  protected reassign = new Map<string, AgentId>();
  protected meetingNotes = '';
  readonly startedAt = nowIso();

  constructor(public instruction: string, public title: string, public scenarioId: string | null, protected emitFn: Emit) {
    db.prepare('INSERT INTO runs (id, title, instruction, mode, status, scenario_id, started_at, endpoint_is_mock, models) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(this.id, title, instruction, 'live', 'received', scenarioId, this.startedAt, endpointIsMock() ? 1 : 0, JSON.stringify(config.models));
    audit('CEO', 'run.start', this.id, instruction.slice(0, 500));
  }

  // ───────────────────────────── control (called from HTTP routes)
  pause() { if (!this.paused && !this.isFinished) { this.paused = true; this.emit({ event_type: 'RUN_PAUSED', agent_id: 'SYSTEM', current_action: '일시정지 요청 — 현재 진행 중인 API 호출이 끝난 뒤 다음 작업 경계에서 멈춥니다.', task_status: 'paused' }); } }
  resume() { if (this.paused) { this.paused = false; this.emit({ event_type: 'RUN_RESUMED', agent_id: 'SYSTEM', current_action: '재개', task_status: 'in_progress' }); this.resumeWaiters.splice(0).forEach((f) => f()); } }
  stop() { this.stopRequested = true; this.resume(); for (const [, w] of this.approvalWaiters) w({ approved: false, comment: '실행 중단' }); }
  addDirective(agent: AgentId | null, text: string) {
    this.directives.push({ agent, text: text.slice(0, 800), at: nowIso() });
    addMemory({ scope: 'project', project_id: this.id, kind: 'directive', content: `대표 추가 지시${agent ? `(${agent})` : ''}: ${text.slice(0, 300)}`, source: this.id });
    this.emit({ event_type: 'CEO_DIRECTIVE', agent_id: 'CEO', current_action: `대표 추가 지시${agent ? ` → ${agent}` : ''}: ${text.slice(0, 120)}`, target_agents: agent ? [agent] : undefined, data: { text } });
  }
  reassignSubtask(subtaskId: string, agent: AgentId) {
    if (this.done.has(subtaskId) || !this.plan?.subtasks.find((s) => s.id === subtaskId)) return false;
    this.reassign.set(subtaskId, agent);
    this.emit({ event_type: 'CEO_DIRECTIVE', agent_id: 'CEO', task_id: subtaskId, current_action: `담당 직원 변경: ${subtaskId} → ${agent}`, target_agents: [agent] });
    return true;
  }
  resolveApproval(id: string, d: ApprovalDecision) {
    const w = this.approvalWaiters.get(id);
    if (!w) return false;
    this.approvalWaiters.delete(id);
    w(d);
    return true;
  }
  get isFinished() { return ['completed', 'failed', 'cancelled'].includes(this.status); }

  // ───────────────────────────── helpers
  protected emit(p: Partial<OfficeEvent> & { event_type: EventType; agent_id: OfficeEvent['agent_id'] }) {
    const total = this.plan?.subtasks.length ?? 0;
    const e: OfficeEvent = {
      event_id: newId('ev'), project_id: this.id, task_id: p.task_id ?? this.id, agent_id: p.agent_id, event_type: p.event_type,
      timestamp: nowIso(), task_status: p.task_status ?? 'in_progress', current_action: p.current_action ?? '', target_location: p.target_location ?? null,
      target_agents: p.target_agents, tool_name: p.tool_name ?? null, result_reference: p.result_reference ?? null, token_usage: p.token_usage ?? null,
      cost: p.cost ?? null, error_message: p.error_message ?? null, mode: 'live', data: p.data,
      progress: total ? { done: [...this.done].filter((x) => this.plan!.subtasks.some((s) => s.id === x)).length, total } : null,
    };
    db.prepare('INSERT INTO events (event_id, run_id, seq, ts, json) VALUES (?,?,?,?,?)').run(e.event_id, this.id, this.seq++, e.timestamp, JSON.stringify(e));
    this.emitFn(e);
    return e;
  }

  protected async gate() {
    if (this.stopRequested) throw new StopError('대표가 실행을 중단했습니다.');
    if (this.paused) await new Promise<void>((r) => this.resumeWaiters.push(r));
    if (this.stopRequested) throw new StopError('대표가 실행을 중단했습니다.');
  }

  /** 화면 속도(0.5×~4×): the 대표's speed setting. It only shortens the presentation gaps below — the real AI work takes as long as it takes. */
  speed = 1;
  setSpeed(v: number) { this.speed = Math.max(0.5, Math.min(4, v)); return this.speed; }

  /** `fixed`: a real waiting time (e.g. polling an outside service) that the speed setting must not shorten. */
  protected pace(ms: number, fixed = false) { return new Promise((r) => setTimeout(r, (Number(process.env.PACING_MS_SCALE ?? 1) * ms) / (fixed ? 1 : this.speed))); }
  /**
   * Presentation pacing only: make a phase last at least `ms` since `since`, so the 3D employee has time to walk
   * there before the next event. A real (slow) API call already takes longer, so this then adds no delay at all.
   */
  protected paceSince(since: number, ms: number) { return this.pace(Math.max(0, ms - ((Date.now() - since) * this.speed) / Math.max(0.001, Number(process.env.PACING_MS_SCALE ?? 1)))); }

  protected directivesFor(agent: AgentId) {
    const ds = this.directives.filter((d) => !d.agent || d.agent === agent);
    return ds.length ? `\n\n[대표 추가 지시]\n${ds.map((d) => `- ${d.text}`).join('\n')}` : '';
  }

  /** One real Claude call, wrapped in TOOL_CALL events with real usage & cost. */
  protected async llm(agent: AgentId, tier: 'heavy' | 'standard', action: string, system: string, user: string, opts: { schema?: Record<string, unknown>; webSearch?: boolean; taskId?: string; effort?: 'low' | 'medium' | 'high'; maxTokens?: number } = {}): Promise<CallResult> {
    await this.gate();
    const model = tier === 'heavy' ? config.models.heavy : config.models.standard;
    this.emit({ event_type: 'TOOL_CALL_STARTED', agent_id: agent, task_id: opts.taskId, tool_name: 'claude', current_action: `Claude API 호출 (${model}) · ${action}`, target_location: AGENTS[agent].desk, data: { model, webSearch: !!opts.webSearch } });
    let r: CallResult;
    try {
      r = await callClaude({ runId: this.id, agent, tier, system, user, schema: opts.schema, webSearch: opts.webSearch, effort: opts.effort, maxTokens: opts.maxTokens, runSpent: () => this.spent });
    } catch (err) {
      if (err instanceof BudgetExceededError) {
        // ask the CEO before overspending
        const d = await this.requestApproval('budget', `예산 초과 예상 — 계속 진행할까요?`, `${err.message}\n작업: ${agent} · ${action}`, 'ATLAS');
        if (!d.approved) throw new StopError('예산 초과로 대표가 중단을 선택했습니다.');
        r = await callClaude({ runId: this.id, agent, tier, system, user, schema: opts.schema, webSearch: opts.webSearch, effort: opts.effort, maxTokens: opts.maxTokens, runSpent: () => this.spent, allowOverBudget: true });
      } else {
        this.emit({ event_type: 'TOOL_CALL_FINISHED', agent_id: agent, task_id: opts.taskId, tool_name: 'claude', current_action: `Claude API 호출 실패: ${describeError(err)}`, error_message: describeError(err), task_status: 'failed' });
        throw err;
      }
    }
    this.spent += r.cost;
    this.inTok += r.usage.input_tokens + r.usage.cache_read_input_tokens + r.usage.cache_creation_input_tokens;
    this.outTok += r.usage.output_tokens;
    for (const t of r.toolUses) {
      if (t.name === 'web_search') {
        // server-side tool: executed by Anthropic within this call; we report what the API returned
        this.emit({ event_type: 'TOOL_CALL_STARTED', agent_id: agent, task_id: opts.taskId, tool_name: 'web_search', current_action: `웹 검색: ${String(t.input.query ?? '')}`, data: { query: t.input.query, recordedAfterCall: true } });
        this.emit({ event_type: 'TOOL_CALL_FINISHED', agent_id: agent, task_id: opts.taskId, tool_name: 'web_search', current_action: t.error ? `웹 검색 오류: ${t.error}` : `웹 검색 결과 ${t.resultCount ?? 0}건`, error_message: t.error ?? null });
      }
    }
    const usage: TokenUsage = { ...r.usage, model: r.model, cached_result: r.cached };
    this.emit({
      event_type: 'TOOL_CALL_FINISHED', agent_id: agent, task_id: opts.taskId, tool_name: 'claude',
      current_action: r.cached ? `캐시된 결과 재사용 (API 미호출, 비용 0)` : `응답 수신 · 입력 ${usage.input_tokens} / 출력 ${usage.output_tokens} 토큰`,
      token_usage: usage, cost: r.cost, data: { costKnown: r.costKnown, webSearches: r.webSearches, endpointIsMock: endpointIsMock() },
    });
    db.prepare('UPDATE runs SET total_cost = ?, input_tokens = ?, output_tokens = ? WHERE id = ?').run(this.spent, this.inTok, this.outTok, this.id);
    return r;
  }

  protected async requestApproval(kind: ApprovalKind, title: string, detail: string, agent: AgentId, reference: string | null = null, payload: unknown = null, extra: Record<string, unknown> = {}): Promise<ApprovalDecision> {
    const id = newId('apr');
    db.prepare('INSERT INTO approvals (id, run_id, kind, title, detail, status, created_at, payload) VALUES (?,?,?,?,?,?,?,?)').run(id, this.id, kind, title, detail, 'pending', nowIso(), payload ? JSON.stringify(payload) : null);
    const prev = this.status;
    this.status = 'awaiting_approval';
    this.setRunStatus('awaiting_approval');
    this.emit({ event_type: 'APPROVAL_REQUIRED', agent_id: agent, current_action: title, target_location: 'CEO_OFFICE', task_status: 'awaiting_approval', result_reference: reference, data: { ...extra, approval_id: id, kind, title, detail } });
    const d = await new Promise<ApprovalDecision>((res) => this.approvalWaiters.set(id, res));
    db.prepare('UPDATE approvals SET status = ?, resolved_at = ?, comment = ? WHERE id = ?').run(d.approved ? 'approved' : 'rejected', nowIso(), d.comment, id);
    audit('CEO', `approval.${d.approved ? 'approve' : 'reject'}`, id, `${kind}: ${title} ${d.comment}`);
    this.emit({ event_type: 'APPROVAL_RESOLVED', agent_id: 'CEO', current_action: d.approved ? `대표 승인: ${title}` : `대표 반려: ${d.comment || title}`, task_status: d.approved ? 'in_progress' : 'cancelled', data: { approval_id: id, approved: d.approved, comment: d.comment } });
    this.status = prev === 'awaiting_approval' ? 'in_progress' : prev;
    this.setRunStatus('in_progress');
    return d;
  }

  protected setRunStatus(s: TaskStatus) {
    db.prepare('UPDATE runs SET status = ? WHERE id = ?').run(s, this.id);
  }

  protected saveTool(agent: AgentId, taskId: string | null, title: string, content: string, kind = 'markdown') {
    this.emit({ event_type: 'TOOL_CALL_STARTED', agent_id: agent, task_id: taskId ?? undefined, tool_name: 'artifact_store', current_action: `${TOOL_LABEL_KO.artifact_store}: ${title}` });
    const a = saveArtifact({ run_id: this.id, agent_id: agent, subtask_id: taskId, title, kind, content, mode: 'live' });
    this.emit({ event_type: 'TOOL_CALL_FINISHED', agent_id: agent, task_id: taskId ?? undefined, tool_name: 'artifact_store', current_action: `저장 완료 (v${a.version})`, result_reference: a.id });
    return a;
  }

  // ───────────────────────────── main flow
  async run() {
    try {
      await this.main();
    } catch (err) {
      const msg = err instanceof StopError ? err.message : describeError(err);
      this.status = err instanceof StopError ? 'cancelled' : 'failed';
      this.setRunStatus(this.status);
      db.prepare('UPDATE runs SET finished_at = ? WHERE id = ?').run(nowIso(), this.id);
      this.emit({ event_type: 'TASK_FAILED', agent_id: 'ATLAS', current_action: err instanceof StopError ? '실행 중단' : '프로젝트 실패 — 원인과 해결 방안 보고', task_status: this.status, error_message: msg, data: { remedy: remedyFor(msg) } });
      audit('SYSTEM', 'run.failed', this.id, msg);
    }
  }

  /** The pipeline itself. Subclasses (server/studio.ts) replace it; `run()` keeps the common failure handling. */
  protected async main() {
    {
      this.emit({ event_type: 'TASK_RECEIVED', agent_id: 'ATLAS', current_action: `대표 지시 수신: ${this.title}`, target_location: 'CEO_OFFICE', task_status: 'received', data: { instruction: this.instruction, task_title: this.title } });
      await this.pace(14000); // ATLAS walks to the CEO's desk and listens
      await this.planPhase();
      await this.assignPhase();
      await this.meetingPhase();
      await this.executePhase();
      await this.reviewPhase();
      const final = await this.integratePhase();
      await this.approvalPhase(final);
    }
  }

  protected async planPhase() {
    this.status = 'planning';
    this.emit({ event_type: 'PLANNING_STARTED', agent_id: 'ATLAS', current_action: '목표 분석 · 문제 구조화 · 업무 계획 수립', target_location: 'DESK_ATLAS', task_status: 'planning' });
    const planT0 = Date.now();
    const skills = listSkills().map((s) => `- ${s.name}: ${s.title} (${s.permissions.join('/')})`).join('\n');
    const user = `[대표 업무 지시]\n${this.instruction}\n\n[사용 가능한 스킬]\n${skills}\n\n[메모리]\n${memoryContext('ATLAS', null)}\n\n[제약]\n- 하위 업무는 최대 ${config.maxSubtasks}개, 담당자는 LUMI/NOAH/CODE/PIXEL/ATLAS 중에서만 지정(CHECK 검증은 시스템이 자동 수행).\n- 업무에 필요한 직원만 배정. 선행 결과가 필요한 경우 depends_on에 id를 넣는다.\n- 여러 직원의 의견 조율이 꼭 필요할 때만 needs_meeting=true (참석자 2~4명).\n- 지시 자체가 모호하면 합리적 가정을 problem_statement에 적는다.`;
    const r = await this.llm('ATLAS', 'heavy', '업무 계획 수립 (STRUCTURE·DESIGN)', systemPromptFor('ATLAS'), user, { schema: PLAN_SCHEMA });
    const plan = sanitizePlan(r.json as ProjectPlan);
    this.plan = plan;
    db.prepare('UPDATE runs SET plan_json = ? WHERE id = ?').run(JSON.stringify(plan), this.id);
    const md = `# 업무 계획서\n\n## 목표\n${plan.goal}\n\n## 문제 정의\n${plan.problem_statement}\n\n## 하위 업무\n| ID | 담당 | 업무 | 선행 | 기대 결과물 |\n|---|---|---|---|---|\n${plan.subtasks.map((s) => `| ${s.id} | ${s.agent} | ${s.title} | ${s.depends_on.join(', ') || '-'} | ${s.expected_output} |`).join('\n')}\n\n## 회의\n${plan.needs_meeting ? `안건: ${plan.meeting_agenda} / 참석: ${plan.meeting_participants.join(', ')}` : '불필요'}`;
    const a = this.saveTool('ATLAS', null, '업무 계획서', md);
    await this.paceSince(planT0, 18000); // ATLAS walks back to his desk and writes the plan there
    this.emit({ event_type: 'PLAN_CREATED', agent_id: 'ATLAS', current_action: `하위 업무 ${plan.subtasks.length}개로 분해`, target_location: 'DESK_ATLAS', result_reference: a.id, data: { plan: { goal: plan.goal, subtasks: plan.subtasks.map((s) => ({ id: s.id, agent: s.agent, title: s.title, depends_on: s.depends_on })) } } });
    // budget pre-check
    const est = estimateRunUsd(config.models.heavy, config.models.standard, plan.subtasks.length);
    if (budgetEnforced() && est > config.budgets.perRunUsd) {
      const d = await this.requestApproval('budget', `예상 비용 $${est.toFixed(2)}가 프로젝트 예산 $${config.budgets.perRunUsd}을 초과합니다`, '추정치입니다(실제 비용은 토큰 사용량으로 계산).', 'ATLAS');
      if (!d.approved) throw new StopError('예산 초과 예상으로 대표가 중단했습니다.');
    }
  }

  protected async assignPhase() {
    this.status = 'in_progress';
    this.setRunStatus('in_progress');
    for (const s of this.plan!.subtasks) {
      await this.gate();
      this.emit({ event_type: 'TASK_ASSIGNED', agent_id: 'ATLAS', task_id: s.id, current_action: `${s.agent}에게 "${s.title}" 배정`, target_location: AGENTS[s.agent].desk, target_agents: [s.agent], data: { task_title: s.title } });
      await this.pace(s.agent === 'ATLAS' ? 300 : 6000); // ATLAS walks to that desk and hands the task over
    }
  }

  protected async meetingPhase() {
    const p = this.plan!;
    const participants = [...new Set(p.meeting_participants)].filter((x) => AGENTS[x as AgentId]).slice(0, 4) as AgentId[];
    if (!p.needs_meeting || participants.length < 2 || config.maxMeetingsPerRun < 1) return;
    if (!participants.includes('ATLAS')) participants.unshift('ATLAS');
    this.emit({ event_type: 'MEETING_STARTED', agent_id: 'ATLAS', current_action: `회의 시작: ${p.meeting_agenda}`, target_location: 'MEETING_ROOM', target_agents: participants, data: { agenda: p.meeting_agenda } });
    await this.pace(16000); // time for participants to walk to the meeting room and sit down
    const transcript: { agent: AgentId; text: string }[] = [];
    for (let round = 0; round < config.maxMeetingRounds; round++) {
      for (const a of participants) {
        const user = `[회의 안건]\n${p.meeting_agenda}\n\n[프로젝트 목표]\n${p.goal}\n\n[지금까지의 발언]\n${transcript.map((t) => `${t.agent}: ${t.text}`).join('\n') || '(첫 발언)'}${this.directivesFor(a)}\n\n당신(${a}, ${AGENTS[a].titleKo})의 전문 관점에서 의견을 2~3문장(200자 이내)으로 말하라. 앞 발언과 다른 새로운 근거나 대안을 제시하고, 동의/반대를 분명히 하라. 인사말 없이 본론만.`;
        const r = await this.llm(a, 'standard', '회의 발언', systemPromptFor(a), user, { effort: 'low', maxTokens: 2000 });
        const text = r.text.trim().slice(0, 400);
        transcript.push({ agent: a, text });
        this.emit({ event_type: 'AGENT_MESSAGE', agent_id: a, current_action: '회의 발언', target_location: 'MEETING_ROOM', data: { text, channel: 'meeting', agenda: p.meeting_agenda } });
        await this.pace(2500);
      }
    }
    const r = await this.llm('ATLAS', 'standard', '회의 합의 사항 정리', systemPromptFor('ATLAS'), `[안건] ${p.meeting_agenda}\n[발언]\n${transcript.map((t) => `${t.agent}: ${t.text}`).join('\n')}\n\n합의 사항(decisions)과 후속 업무(followups)를 각각 3개 이내 짧은 문장으로 정리하라.`, { schema: DECISION_SCHEMA, effort: 'low', maxTokens: 2000 });
    const dec = r.json as { decisions: string[]; followups: string[] };
    this.meetingNotes = `[회의 합의 사항]\n${dec.decisions.map((d) => `- ${d}`).join('\n')}\n[후속 업무]\n${dec.followups.map((d) => `- ${d}`).join('\n')}`;
    const minutes = `# 회의록\n\n- 일시: ${nowIso()}\n- 참석: ${participants.join(', ')}\n- 안건: ${p.meeting_agenda}\n\n## 발언 (실제 에이전트 메시지)\n${transcript.map((t) => `- **${t.agent}**: ${t.text}`).join('\n')}\n\n## 합의 사항\n${dec.decisions.map((d) => `- ${d}`).join('\n')}\n\n## 후속 업무\n${dec.followups.map((d) => `- ${d}`).join('\n')}`;
    const a = this.saveTool('ATLAS', null, `회의록: ${p.meeting_agenda}`, minutes);
    addMemory({ scope: 'project', project_id: this.id, kind: 'meeting', content: `회의 합의: ${dec.decisions.join(' / ')}`.slice(0, 600), source: this.id });
    this.emit({ event_type: 'MEETING_ENDED', agent_id: 'ATLAS', current_action: '회의 종료 · 회의록 저장', target_location: 'MEETING_ROOM', target_agents: participants, result_reference: a.id, data: { decisions: dec.decisions } });
    await this.pace(6000); // participants walk back to their desks
  }

  protected async executePhase() {
    const subs = this.plan!.subtasks;
    const running = new Set<string>();
    const pending = new Set(subs.map((s) => s.id));
    await new Promise<void>((resolve, reject) => {
      const tick = () => {
        if (this.stopRequested) { reject(new StopError('대표가 실행을 중단했습니다.')); return; }
        // skip subtasks whose dependencies failed
        for (const id of [...pending]) {
          const s = subs.find((x) => x.id === id)!;
          if (s.depends_on.some((d) => this.failed.has(d))) {
            pending.delete(id); this.failed.add(id);
            this.emit({ event_type: 'TASK_FAILED', agent_id: s.agent, task_id: s.id, current_action: `선행 업무 실패로 건너뜀: ${s.title}`, task_status: 'failed', error_message: '선행 업무 실패' });
          }
        }
        const ready = subs.filter((s) => pending.has(s.id) && s.depends_on.every((d) => this.done.has(d)));
        // one agent works on one subtask at a time; global parallel limit
        const busyAgents = new Set([...running].map((id) => this.agentFor(subs.find((s) => s.id === id)!)));
        for (const s of ready) {
          if (running.size >= config.maxParallel) break;
          const ag = this.agentFor(s);
          if (busyAgents.has(ag)) continue;
          busyAgents.add(ag);
          pending.delete(s.id);
          running.add(s.id);
          this.runSubtask(s).then(() => { this.done.add(s.id); }).catch((err) => {
            if (err instanceof StopError) { reject(err); return; }
            this.failed.add(s.id);
            this.emit({ event_type: 'TASK_FAILED', agent_id: ag, task_id: s.id, current_action: `업무 실패: ${s.title}`, task_status: 'failed', error_message: describeError(err), data: { remedy: remedyFor(describeError(err)) } });
          }).finally(() => { running.delete(s.id); tick(); });
        }
        if (!pending.size && !running.size) {
          if (this.done.size === 0) reject(new Error('모든 하위 업무가 실패했습니다.'));
          else resolve();
        }
      };
      tick();
    });
  }

  protected agentFor(s: PlanSubtask): AgentId { return this.reassign.get(s.id) ?? s.agent; }

  protected async runSubtask(s: PlanSubtask, feedback?: string) {
    const agent = this.agentFor(s);
    const revising = !!feedback;
    // collaboration: real hand-over of dependency outputs from other agents
    const depTexts: string[] = [];
    for (const d of s.depends_on) {
      const o = this.outputs.get(d);
      if (!o) continue;
      if (o.agent !== agent && !revising) {
        await this.gate();
        this.emit({ event_type: 'COLLABORATION_REQUESTED', agent_id: agent, task_id: s.id, current_action: `${o.agent}의 "${o.title}" 결과물을 받아 협업`, target_location: AGENTS[o.agent].desk, target_agents: [o.agent], result_reference: o.artifactId, data: { from: o.agent, dependency: d, task_title: o.title } });
        await this.pace(5000);
      }
      depTexts.push(`### [${d}] ${o.title} (작성: ${o.agent})\n${o.text.slice(0, config.messageCharLimit)}`);
    }
    await this.gate();
    this.emit({ event_type: WORK_EVENT[agent], agent_id: agent, task_id: s.id, current_action: revising ? `수정 반영: ${s.title}` : s.title, target_location: AGENTS[agent].desk, task_status: revising ? 'revision' : 'in_progress' });
    const skill = s.skill_id ? getSkill(s.skill_id) : null;
    const skillText = skill ? `\n\n[적용 스킬: ${skill.title} v${skill.version}]\n절차: ${skill.procedure.join(' → ')}\n출력 형식: ${skill.output_format}\n품질 기준: ${skill.quality_criteria.join(', ')}` : '';
    const user = `[프로젝트 목표]\n${this.plan!.goal}\n\n[대표 원 지시]\n${this.instruction}\n\n[당신의 업무: ${s.id} ${s.title}]\n${s.instructions}\n기대 결과물: ${s.expected_output}${skillText}\n\n${this.meetingNotes ? this.meetingNotes + '\n\n' : ''}${depTexts.length ? `[선행 업무 결과물 — 다른 직원이 전달]\n${depTexts.join('\n\n')}\n\n` : ''}[메모리]\n${memoryContext(agent, this.id)}${this.directivesFor(agent)}${revising ? `\n\n[CHECK의 수정 요청]\n${feedback}\n\n[이전 버전]\n${this.outputs.get(s.id)?.text.slice(0, config.messageCharLimit * 2) ?? ''}\n\n수정 요청을 반영한 전체 수정본을 작성하라.` : ''}\n\n결과물 본문만 Markdown으로 작성하라.`;
    const r = await this.llm(agent, 'standard', revising ? `수정본 작성: ${s.title}` : s.title, systemPromptFor(agent), user, { taskId: s.id, webSearch: agent === 'LUMI' && config.enableWebSearch });
    let text = r.text.trim();
    // real local tool: JSON validation of n8n workflow designs
    if (agent === 'CODE') {
      const m = text.match(/```json\s*([\s\S]*?)```/);
      if (m) {
        this.emit({ event_type: 'TOOL_CALL_STARTED', agent_id: agent, task_id: s.id, tool_name: 'json_validator', current_action: 'n8n 워크플로 JSON 형식 검증' });
        let ok = false, msg = '';
        try { const j = JSON.parse(m[1]); ok = Array.isArray(j.nodes) && typeof j.connections === 'object'; msg = ok ? `유효함 · 노드 ${j.nodes.length}개` : 'JSON은 유효하나 nodes/connections 구조가 없음'; } catch (e) { msg = `JSON 파싱 오류: ${(e as Error).message.slice(0, 100)}`; }
        this.emit({ event_type: 'TOOL_CALL_FINISHED', agent_id: agent, task_id: s.id, tool_name: 'json_validator', current_action: `검증 결과: ${msg}`, error_message: ok ? null : msg, data: { valid: ok } });
        text += `\n\n---\n> 🔧 json_validator 자동 검증 결과: ${msg}`;
      }
    }
    const a = this.saveTool(agent, s.id, revising ? `${s.title} (수정본)` : s.title, text);
    this.outputs.set(s.id, { artifactId: a.id, text, agent, title: s.title, version: a.version });
    if (!revising) this.done.add(s.id); // before the event, so its progress already counts this subtask
    this.emit({ event_type: 'SUBTASK_COMPLETED', agent_id: agent, task_id: s.id, current_action: `${revising ? '수정 완료' : '완료'}: ${s.title} (v${a.version})`, target_location: AGENTS[agent].desk, task_status: 'completed', result_reference: a.id, data: { task_title: s.title } });
  }

  protected async reviewPhase() {
    const subs = this.plan!.subtasks.filter((s) => this.outputs.has(s.id));
    if (!subs.length) return;
    this.status = 'review';
    const reviewed = [...new Set(subs.map((s) => this.outputs.get(s.id)!.agent))];
    this.emit({ event_type: 'REVIEW_STARTED', agent_id: 'CHECK', current_action: `결과물 ${subs.length}건 품질 검증`, target_location: 'DESK_CHECK', task_status: 'review', target_agents: reviewed });
    const body = subs.map((s) => { const o = this.outputs.get(s.id)!; return `## [${s.id}] ${s.title} (담당 ${o.agent})\n기대 결과물: ${s.expected_output}\n\n${o.text.slice(0, config.messageCharLimit)}`; }).join('\n\n---\n\n');
    const r = await this.llm('CHECK', 'heavy', '품질 검증 (사실·출처·논리·형식)', systemPromptFor('CHECK'), `[대표 원 지시]\n${this.instruction}\n\n[검증 대상 결과물]\n${body}\n\n[메모리]\n${memoryContext('CHECK', this.id)}\n\n각 결과물(subtask_id)에 대해 pass 또는 revise를 판정하라. revise는 심각한 문제에만 사용하고 fix_request를 구체적으로 써라.`, { schema: REVIEW_SCHEMA });
    const rev = r.json as { overall_comment: string; items: { subtask_id: string; verdict: 'pass' | 'revise'; issues: string[]; fix_request: string }[] };
    const revs: string[] = [];
    let budget = config.maxRevisionsPerRun;
    for (const it of rev.items) {
      if (it.verdict !== 'revise' || budget <= 0) continue;
      const s = subs.find((x) => x.id === it.subtask_id);
      if (!s) continue;
      budget--;
      const owner = this.outputs.get(s.id)!.agent;
      await this.gate();
      this.emit({ event_type: 'REVISION_REQUESTED', agent_id: 'CHECK', task_id: s.id, current_action: `${owner}에게 수정 요청: ${it.fix_request.slice(0, 80)}`, target_location: AGENTS[owner].desk, target_agents: [owner], task_status: 'revision', data: { issue: it.fix_request, issues: it.issues } });
      addMemory({ scope: 'agent', agent_id: owner, kind: 'lesson', content: `품질 지적(${s.title}): ${it.issues.join('; ')}`.slice(0, 400), source: this.id });
      await this.pace(5000);
      try { await this.runSubtask(s, `${it.fix_request}\n문제점: ${it.issues.join('; ')}`); revs.push(`- ${s.id}: 수정 완료 (${it.fix_request})`); }
      catch (err) { if (err instanceof StopError) throw err; revs.push(`- ${s.id}: 수정 실패 (${describeError(err)})`); }
    }
    const reportMd = `# 품질 검증 보고서\n\n## 총평\n${rev.overall_comment}\n\n| 결과물 | 판정 | 문제점 | 수정 요청 |\n|---|---|---|---|\n${rev.items.map((i) => `| ${i.subtask_id} | ${i.verdict === 'pass' ? '통과' : '수정 요청'} | ${i.issues.join('<br>') || '-'} | ${i.fix_request || '-'} |`).join('\n')}\n\n## 수정 이력\n${revs.join('\n') || '- 수정 없음'}\n\n> 수정 횟수 상한: 프로젝트당 ${config.maxRevisionsPerRun}회 (무한 반복 방지)`;
    const a = this.saveTool('CHECK', 'REVIEW', '품질 검증 보고서', reportMd);
    this.emit({ event_type: 'REVIEW_COMPLETED', agent_id: 'CHECK', current_action: '품질 검증 보고서 작성 완료', target_location: 'DESK_CHECK', task_status: 'completed', result_reference: a.id });
    this.outputs.set('REVIEW', { artifactId: a.id, text: reportMd, agent: 'CHECK', title: '품질 검증 보고서', version: a.version });
  }

  protected async integratePhase(ceoFeedback?: string) {
    this.emit({ event_type: 'INTEGRATION_STARTED', agent_id: 'ATLAS', current_action: ceoFeedback ? '대표 피드백 반영 · 최종 보고서 재작성' : '결과물 통합 · 최종 보고서 작성', target_location: 'DESK_ATLAS' });
    const list = [...this.outputs.entries()].map(([id, o]) => `## [${id}] ${o.title} — ${o.agent} (artifact ${o.artifactId}, v${o.version})\n${o.text.slice(0, 1800)}`).join('\n\n');
    const r = await this.llm('ATLAS', 'heavy', '최종 보고서 통합 (INTEGRATE)', systemPromptFor('ATLAS'), `[대표 원 지시]\n${this.instruction}\n\n[목표]\n${this.plan!.goal}\n\n[직원 결과물 요약 입력]\n${list}\n${ceoFeedback ? `\n[대표 반려 의견 — 반드시 반영]\n${ceoFeedback}\n` : ''}\n대표에게 올릴 최종 보고서를 작성하라: # 제목 / ## 요약(5줄) / ## 결과물 목록(담당·핵심 내용) / ## 품질 검증 결과 / ## 대표 결정이 필요한 사항 / ## 다음 단계. 외부 발송·게시·결제 등은 "승인 필요 작업"으로만 제안한다.`);
    const a = this.saveTool('ATLAS', 'FINAL', '최종 보고서', r.text.trim());
    this.outputs.set('FINAL', { artifactId: a.id, text: r.text, agent: 'ATLAS', title: '최종 보고서', version: a.version });
    return a.id;
  }

  /** Extra sentence shown in the final approval (what else the approval sets in motion). */
  protected finalApprovalNote() { return ''; }
  /** Runs after the CEO approved the final report and before the run is marked completed. */
  protected async afterFinalApproval() { /* nothing in a plain LIVE run */ }

  protected async approvalPhase(finalId: string) {
    let d = await this.requestApproval('final_report', '최종 보고서 승인 요청', `프로젝트 "${this.title}"의 결과물을 검토하고 승인해 주세요.${this.finalApprovalNote()}`, 'ATLAS', finalId);
    if (!d.approved && d.comment && !this.stopRequested) {
      addMemory({ scope: 'ceo_pref', kind: 'feedback', content: `대표 반려 의견: ${d.comment}`.slice(0, 400), source: this.id });
      const id2 = await this.integratePhase(d.comment);
      d = await this.requestApproval('final_report', '수정된 최종 보고서 승인 요청', '대표 의견을 반영해 재작성했습니다.', 'ATLAS', id2);
    }
    if (!d.approved) throw new StopError(`대표 반려${d.comment ? `: ${d.comment}` : ''}`);
    await this.afterFinalApproval();
    this.status = 'completed';
    this.setRunStatus('completed');
    db.prepare('UPDATE runs SET finished_at = ? WHERE id = ?').run(nowIso(), this.id);
    const final = readArtifact(this.outputs.get('FINAL')!.artifactId) as { content: string } | null;
    addMemory({ scope: 'project', project_id: this.id, kind: 'result', content: `완료 프로젝트 "${this.title}": ${(final?.content ?? '').replace(/\s+/g, ' ').slice(0, 300)}`, source: this.id });
    addMemory({ scope: 'company', kind: 'success_case', content: `성공 사례: "${this.title}" — 하위업무 ${this.plan!.subtasks.length}개, 비용 $${this.spent.toFixed(3)}`, source: this.id });
    if (d.comment) addMemory({ scope: 'ceo_pref', kind: 'feedback', content: `대표 승인 코멘트: ${d.comment}`.slice(0, 400), source: this.id });
    this.emit({ event_type: 'TASK_COMPLETED', agent_id: 'ATLAS', current_action: '프로젝트 완료 · 결과물 보관함 저장', target_location: 'DESK_ATLAS', task_status: 'completed', result_reference: this.outputs.get('FINAL')!.artifactId, cost: this.spent, data: { total_cost: this.spent, input_tokens: this.inTok, output_tokens: this.outTok } });
    audit('CEO', 'run.completed', this.id, `cost=${this.spent.toFixed(4)}`);
  }
}

/** Defensive normalisation of the model's plan (never trust blindly). */
export function sanitizePlan(p: ProjectPlan): ProjectPlan {
  const valid: AgentId[] = ['LUMI', 'NOAH', 'CODE', 'PIXEL', 'ATLAS'];
  const seen = new Set<string>();
  let subs = (p.subtasks ?? []).filter((s) => valid.includes(s.agent)).slice(0, config.maxSubtasks).map((s, i) => {
    let id = String(s.id || `S${i + 1}`).replace(/[^A-Za-z0-9_-]/g, '') || `S${i + 1}`;
    while (seen.has(id)) id = `${id}_${i}`;
    seen.add(id);
    return { ...s, id, skill_id: s.skill_id || null, depends_on: Array.isArray(s.depends_on) ? s.depends_on : [] };
  });
  const ids = new Set(subs.map((s) => s.id));
  subs = subs.map((s) => ({ ...s, depends_on: s.depends_on.filter((d) => ids.has(d) && d !== s.id) }));
  // cycle check (Kahn); on cycle drop all deps of involved nodes
  const indeg = new Map(subs.map((s) => [s.id, s.depends_on.length]));
  const q = subs.filter((s) => !s.depends_on.length).map((s) => s.id);
  const order: string[] = [];
  while (q.length) { const id = q.shift()!; order.push(id); for (const s of subs) if (s.depends_on.includes(id)) { indeg.set(s.id, indeg.get(s.id)! - 1); if (indeg.get(s.id) === 0) q.push(s.id); } }
  if (order.length !== subs.length) subs = subs.map((s) => (order.includes(s.id) ? s : { ...s, depends_on: [] }));
  if (!subs.length) throw new Error('계획에 실행 가능한 하위 업무가 없습니다.');
  return { ...p, subtasks: subs, meeting_participants: (p.meeting_participants ?? []) as AgentId[] };
}

export function remedyFor(msg: string) {
  if (/연결 허브|HUB_/.test(msg)) return '도구 연동 탭에서 연결 허브 상태를 확인하세요. n8n의 "AI DIGITAL OFFICE 연결 허브" 워크플로가 켜져 있는지, 서버 환경변수 HUB_URL·HUB_SECRET이 맞는지 확인합니다.';
  if (/n8n/.test(msg)) return '서버 환경변수 N8N_BASE_URL·N8N_API_KEY를 확인하세요. n8n 화면에서 직접 워크플로를 열어 오류 노드를 확인할 수 있습니다.';
  if (/인증|API_KEY|401/.test(msg)) return '.env의 ANTHROPIC_API_KEY를 확인하고 서버를 재시작하세요. 강의 중이라면 DEMO 모드로 전환하세요.';
  if (/연결|network|ECONN|fetch failed/i.test(msg)) return '인터넷 연결을 확인하세요. 강의 중이라면 DEMO 모드 또는 REPLAY 모드로 전환하세요.';
  if (/429|한도/.test(msg)) return '잠시 후 다시 시도하거나 MAX_PARALLEL_AGENTS를 낮추세요.';
  if (/예산/.test(msg)) return '환경설정의 예산 한도를 조정하거나 하위 업무 수를 줄이세요.';
  if (/JSON/.test(msg)) return '같은 지시로 다시 실행하거나 지시를 더 구체적으로 작성하세요.';
  return '오류 메시지를 확인하고 다시 실행하세요. 문제가 반복되면 TEST_REPORT.md의 문제 해결 절을 참고하세요.';
}

export type { LocationId };
