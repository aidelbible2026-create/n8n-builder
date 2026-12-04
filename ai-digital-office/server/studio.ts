import type { AgentId, EventType, ProjectPlan } from '../shared/types';
import { AGENTS, TOOL_LABEL_KO, systemPromptFor } from '../shared/agents';
import { STUDIO_INFO, parseSunoLinks, studioNeeds, type StudioJob } from '../shared/studio';
import { config, endpointIsMock } from './config';
import { audit, db, nowIso, readArtifact } from './db';
import { LiveRun, StopError } from './engine';
import { HubError, hubCall, hubConfigured } from './hub';
import { checkWorkflow, extractWorkflowJson, n8nApi, n8nConfigured, runWorkflowTest, toApiBody, type TestRun, type WfCheck, type Workflow } from './n8nFlow';
import { estimateRunUsd, priceFor } from './pricing';

/**
 * 실무 스튜디오 — the AI employees do REAL work with outside services.
 *
 *   영상 제작      PIXEL: Claude 기획·프롬프트 → Higgsfield 영상 → 노션·시트
 *   실제 사례 업무  ATLAS와 직원들: 일반 LIVE 파이프라인 → 노션·시트
 *   n8n 워크플로   CODE: Claude가 JSON 설계(또는 붙여넣기) → 정적 점검 → n8n 저장 → 시험 실행·오류 확인
 *   음원 제작      PIXEL: ChatGPT 가사 초안 → Claude 검수·Suno 프롬프트 → (대표가 Suno에서 제작) → 노션·지메일 초안
 *
 * Guarantees (each one is covered by a test in tests/run-all.ts):
 *   - Nothing runs before the 1차 승인: no AI call, no hub call, no n8n call.
 *   - Every paid or outside-facing step waits for its own 2차 승인 that names the cost and the destination.
 *   - A paid step is never repeated automatically (no retry of a video, at most one AI revision per job).
 *   - Every event is something that really happened here; optional steps that were skipped or failed are reported as such.
 */

const VIDEO_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['title', 'concept', 'prompt_en', 'caption_ko', 'hashtags'],
  properties: {
    title: { type: 'string', description: '영상 제목 (한국어, 30자 이내)' },
    concept: { type: 'string', description: '기획 의도와 장면 흐름 (한국어, 3문장 이내)' },
    prompt_en: { type: 'string', description: 'Video generation prompt in English, at most 600 characters: subject, setting, action, camera movement, lighting, mood. No real people, no brand names, no on-screen text.' },
    caption_ko: { type: 'string', description: '게시용 문구 (한국어, 2문장 이내)' },
    hashtags: { type: 'array', items: { type: 'string' } },
  },
};
const MUSIC_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['title', 'style', 'exclude', 'lyrics', 'notes'],
  properties: {
    title: { type: 'string', description: '곡 제목 (40자 이내)' },
    style: { type: 'string', description: 'Suno "Styles" 칸에 넣을 영어 문장 (200자 이내): 장르, 템포(BPM), 악기, 보컬, 분위기. 실제 가수·곡 이름 금지.' },
    exclude: { type: 'string', description: 'Suno "Exclude styles" 칸에 넣을 영어 단어들 (쉼표로 구분, 80자 이내)' },
    lyrics: { type: 'string', description: 'Suno "Lyrics" 칸에 넣을 가사. [Intro] [Verse 1] [Chorus] [Verse 2] [Bridge] [Outro] 같은 구조 태그를 줄 머리에 쓴다.' },
    notes: { type: 'string', description: '초안에서 고친 점과 이유 (한국어, 3줄 이내)' },
  },
};

const WF_RULES = `[n8n 워크플로 작성 규칙]
- 답은 "## 설계 설명"(5줄 이내)과 \`\`\`json 블록 하나(가져오기 가능한 n8n 워크플로 전체: name, nodes, connections)로만 쓴다.
- 첫 노드는 Webhook 트리거(type "n8n-nodes-base.webhook", typeVersion 2, parameters: httpMethod "POST", path, responseMode "onReceived")로 한다. 입력값은 {{ $json.body.항목 }} 으로 읽는다.
- 노드마다 서로 다른 name, 그리고 type, typeVersion, position [x, y], parameters를 넣는다. connections는 노드 name으로 잇는다.
- 자격증명(credentials)·API 키·토큰·비밀번호를 JSON에 넣지 않는다(대표가 n8n 화면에서 직접 연결한다).
- executeCommand, ssh, readWriteFile, n8n, git, executeWorkflow 노드는 쓰지 않는다.
- 메일은 발송 대신 초안 작성으로 설계한다. 노드는 12개 이내로 한다.`;

const PERSONAL = [/01[016789][-\s.]?\d{3,4}[-\s.]?\d{4}/, /\b\d{6}[-\s]?[1-4]\d{6}\b/, /[\w.+-]+@[\w-]+\.[\w.-]{2,}/];
const personalHits = (t: string) => ['전화번호', '주민등록번호', '이메일 주소'].filter((_, i) => PERSONAL[i].test(t));
const md = (s: string) => String(s ?? '').replace(/\r/g, '').trim();
const quote = (s: string, max = 700) => md(s).slice(0, max).split('\n').map((l) => `> ${l}`).join('\n') + (md(s).length > max ? '\n> …' : '');
const esc = (s: string) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

type Step = [id: string, agent: AgentId, title: string];
const WORK: Partial<Record<AgentId, EventType>> = { PIXEL: 'CONTENT_GENERATION_STARTED', CODE: 'DEVELOPMENT_STARTED', NOAH: 'DOCUMENT_WRITING', CHECK: 'REVIEW_STARTED', ATLAS: 'INTEGRATION_STARTED', LUMI: 'RESEARCH_STARTED' };

export function studioConnections() {
  return { claude: config.hasAnthropicKey, hub: hubConfigured(), n8n: n8nConfigured() };
}

export class StudioRun extends LiveRun {
  private links: { label: string; url: string }[] = [];
  /** optional steps that were skipped or failed — always shown in the final report */
  private notes: string[] = [];
  private readonly received = nowIso();

  constructor(public job: StudioJob, emitFn: ConstructorParameters<typeof LiveRun>[3]) {
    super(job.brief || `(붙여 넣은 n8n 워크플로) ${job.title}`, job.title, `studio_${job.type}`, emitFn);
    audit('CEO', 'studio.request', this.id, `${job.type}: ${job.title}`);
  }

  // ───────────────────────────── common pieces
  private get hub() { return hubConfigured(); }
  private get wantsRecord() { const r = this.job.record; return this.hub && (r.notion || r.sheet || r.gmail); }
  private recordTargets() { const r = this.job.record; return [r.notion && '노션 콘텐츠 캘린더', r.sheet && '구글시트 작업대장', r.gmail && '지메일 초안(발송 안 함)'].filter(Boolean) as string[]; }

  private setPlan(goal: string, steps: Step[]) {
    const plan: ProjectPlan = { goal, problem_statement: STUDIO_INFO[this.job.type].summary, subtasks: steps.map(([id, agent, title]) => ({ id, agent, title, instructions: title, depends_on: [], expected_output: title, skill_id: null })), needs_meeting: false, meeting_agenda: '', meeting_participants: [] };
    this.plan = plan;
    db.prepare('UPDATE runs SET plan_json = ? WHERE id = ?').run(JSON.stringify(plan), this.id);
    this.emit({ event_type: 'PLAN_CREATED', agent_id: 'ATLAS', current_action: `승인된 절차 ${steps.length}단계로 진행`, target_location: 'DESK_ATLAS', data: { plan: { goal, subtasks: plan.subtasks.map((s) => ({ id: s.id, agent: s.agent, title: s.title, depends_on: [] })) } } });
  }
  private async assign(agent: AgentId, id: string, title: string) {
    await this.gate();
    this.emit({ event_type: 'TASK_ASSIGNED', agent_id: 'ATLAS', task_id: id, current_action: `${agent}에게 "${title}" 배정`, target_location: AGENTS[agent].desk, target_agents: [agent], data: { task_title: title } });
    await this.pace(6000);
  }
  private begin(agent: AgentId, id: string, title: string, others?: AgentId[]) {
    this.emit({ event_type: WORK[agent] ?? 'DOCUMENT_WRITING', agent_id: agent, task_id: id, current_action: title, target_location: AGENTS[agent].desk, target_agents: others, task_status: agent === 'CHECK' ? 'review' : 'in_progress' });
  }
  private finish(agent: AgentId, id: string, text: string, artifactId: string | null = null) {
    this.done.add(id);
    this.emit({ event_type: agent === 'CHECK' ? 'REVIEW_COMPLETED' : 'SUBTASK_COMPLETED', agent_id: agent, task_id: id, current_action: text, target_location: AGENTS[agent].desk, task_status: 'completed', result_reference: artifactId, data: { task_title: text } });
  }

  /** One real call to an outside tool, wrapped in TOOL_CALL events. The employee must hold that tool. */
  private async tool<T>(agent: AgentId, taskId: string, tool: string, startText: string, fn: () => Promise<T>, doneText: (r: T) => string): Promise<T> {
    if (!AGENTS[agent].tools.includes(tool)) throw new Error(`${agent}에게는 ${TOOL_LABEL_KO[tool] ?? tool} 도구 권한이 없습니다.`);
    await this.gate();
    this.emit({ event_type: 'TOOL_CALL_STARTED', agent_id: agent, task_id: taskId, tool_name: tool, current_action: `${TOOL_LABEL_KO[tool] ?? tool}: ${startText}`, target_location: AGENTS[agent].desk });
    try {
      const r = await fn();
      this.emit({ event_type: 'TOOL_CALL_FINISHED', agent_id: agent, task_id: taskId, tool_name: tool, current_action: doneText(r) });
      return r;
    } catch (e) {
      const msg = e instanceof Error ? e.message.slice(0, 300) : String(e);
      this.emit({ event_type: 'TOOL_CALL_FINISHED', agent_id: agent, task_id: taskId, tool_name: tool, current_action: `${TOOL_LABEL_KO[tool] ?? tool} 실패: ${msg}`, error_message: msg, task_status: 'failed' });
      throw e;
    }
  }

  /** A step that must not sink the whole job (writing the result to Notion, a sheet row…). A failure is reported, not hidden. */
  private async optional(label: string, fn: () => Promise<void>) {
    try { await fn(); } catch (e) { if (e instanceof StopError) throw e; this.notes.push(`${label} 실패 — ${(e as Error).message.slice(0, 200)}`); }
  }

  /** Rule check by CHECK — a local tool, no tokens. Refuses personal data in anything that leaves for an outside service. */
  private ruleCheck(id: string, title: string, parts: { name: string; text: string; max?: number }[], extra: string[] = []) {
    this.begin('CHECK', id, title, [this.job.type === 'workflow' ? 'CODE' : 'PIXEL']);
    this.emit({ event_type: 'TOOL_CALL_STARTED', agent_id: 'CHECK', task_id: id, tool_name: 'rule_check', current_action: `${TOOL_LABEL_KO.rule_check}: 개인정보·길이·형식 (토큰 0)` });
    const problems = [...extra];
    for (const p of parts) {
      const hits = personalHits(p.text);
      if (hits.length) problems.push(`${p.name}에 ${hits.join('·')}(으)로 보이는 글자가 있습니다 — 개인정보는 외부 서비스로 보내지 않습니다.`);
      if (p.max && p.text.length > p.max) problems.push(`${p.name}이(가) ${p.text.length}자로 상한 ${p.max}자를 넘습니다.`);
      if (!p.text.trim()) problems.push(`${p.name}이(가) 비어 있습니다.`);
    }
    this.emit({ event_type: 'TOOL_CALL_FINISHED', agent_id: 'CHECK', task_id: id, tool_name: 'rule_check', current_action: problems.length ? `규칙 점검 불합격 ${problems.length}건` : '규칙 점검 통과', error_message: problems.length ? problems.join(' / ') : null, data: { valid: !problems.length } });
    if (problems.length) throw new Error(`규칙 점검에서 걸려 진행하지 않습니다: ${problems.join(' / ')}`);
    this.finish('CHECK', id, `${title} 통과`);
  }

  private usdPerCall(tier: 'heavy' | 'standard') { const p = priceFor(tier === 'heavy' ? config.models.heavy : config.models.standard); return p ? (3000 * p.input + 3000 * p.output) / 1e6 : null; }

  /** What the 대표 reads before anything happens. */
  private startDetail() {
    const j = this.job, info = STUDIO_INFO[j.type];
    const needs = studioNeeds(j, studioConnections());
    const std = this.usdPerCall('standard');
    const usd = (n: number) => (std === null ? '단가 정보 없음' : `약 $${(n * std).toFixed(2)} (추정)`);
    const cost: string[] = [];
    if (j.type === 'video') cost.push(`Claude 호출 1회 (수정 요청 시 +1회) · ${usd(1)}`, `Higgsfield 크레딧: **지금은 0** — 견적(무료)을 본 뒤 2차 승인에서 결정합니다. 1회 한도 ${config.studio.maxVideoCredits} 크레딧`);
    if (j.type === 'case') cost.push(`Claude 호출 약 10~16회 (계획·직원 실무·검증·통합) · 약 $${estimateRunUsd(config.models.heavy, config.models.standard, config.maxSubtasks).toFixed(2)} (추정) · 실행당 예산 상한 $${config.budgets.perRunUsd}`);
    if (j.type === 'workflow') cost.push(j.workflow.source === 'paste' ? 'Claude 호출 0회 — 붙여 넣은 JSON을 그대로 점검합니다 (토큰 0)' : `Claude 호출 1회 (오류가 있으면 수정 1회까지) · ${usd(2)} 이내`, (j.workflow.save || j.workflow.test !== 'none') ? `n8n ${[j.workflow.save && '저장', j.workflow.test !== 'none' && '시험 실행'].filter(Boolean).join(' · ')}: **지금은 실행 안 함** — 점검 결과를 본 뒤 2차 승인에서 결정합니다` : 'n8n에는 아무것도 저장·실행하지 않습니다 (점검만)');
    if (j.type === 'music') cost.push(`${this.hub ? 'ChatGPT 호출 1회 + ' : ''}Claude 호출 1회 · Claude ${usd(1)}`, 'Suno: 대표가 직접 제작합니다(공개 API 없음). 이 앱은 Suno 크레딧을 쓰지 않습니다');
    const leak = personalHits(`${j.brief}\n${j.workflow.testInput}`);
    return [
      `**작업** ${info.label} · **제목** ${j.title}`,
      j.brief ? `**요청 내용**\n${quote(j.brief)}` : '**요청 내용** 붙여 넣은 n8n 워크플로 JSON',
      `**승인하면 하는 일**\n${info.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`,
      `**예상 비용**\n${cost.map((c) => `- ${c}`).join('\n')}`,
      this.wantsRecord ? `**끝나면 기록할 곳** ${this.recordTargets().join(' · ')}` : '**끝나면 기록할 곳** 없음 (결과는 이 앱의 결과물 보관함에만 저장)',
      needs.skipped.length ? `**건너뛰는 단계 (미연결)**\n${needs.skipped.map((s) => `- ${s}`).join('\n')}` : '',
      leak.length ? `**⚠ 개인정보 주의** 요청 내용에 ${leak.join('·')}(으)로 보이는 글자가 있습니다. 승인하면 이 내용이 AI 서비스로 전송됩니다. 가명으로 바꾸려면 취소한 뒤 다시 입력하세요.` : '',
      endpointIsMock() ? '**참고** 지금 서버는 모의 엔드포인트에 연결되어 있어 AI 응답은 실제 Claude가 아닙니다.' : '',
      '**취소하면** 아무것도 실행하지 않습니다 (AI 토큰 0 · 크레딧 0 · 외부 작업 0).',
    ].filter(Boolean).join('\n\n');
  }

  /** Write the result where the 대표 asked (already named in an approval). */
  private async record(id: string, r: { kind: string; title: string; summary: string; body: string; link: string; status: string; row?: Record<string, unknown> }) {
    if (!this.wantsRecord) return;
    const j = this.job;
    this.begin('NOAH', id, `결과 기록: ${this.recordTargets().join(' · ')}`);
    let notionUrl = '';
    if (j.record.notion) await this.optional('노션 기록', async () => {
      const res = await this.tool('NOAH', id, 'notion', `"[${r.kind}] ${r.title}" 페이지 만들기`, () => hubCall<{ url?: string }>('notion_page', { title: `[${r.kind}] ${r.title}`.slice(0, 100), kind: r.kind, summary: r.summary.slice(0, 1800), body: r.body.slice(0, 1800), link: r.link }, { actor: 'NOAH', approvedBy: 'CEO' }), (x) => (x.url ? '노션 페이지 생성 완료' : '노션 페이지 생성 완료 (링크 미확인)'));
      notionUrl = String(res.url ?? '');
      if (notionUrl) this.links.push({ label: '노션 페이지', url: notionUrl });
    });
    if (j.record.gmail) await this.optional('지메일 초안', async () => {
      const html = `<p><b>${esc(r.title)}</b></p><p>${esc(r.summary).replace(/\n/g, '<br>')}</p>${r.link ? `<p>링크: <a href="${esc(r.link)}">${esc(r.link)}</a></p>` : ''}<pre style="white-space:pre-wrap;font-family:inherit">${esc(r.body.slice(0, 6000))}</pre><p style="color:#888">AI DIGITAL OFFICE 실무 스튜디오가 만든 초안입니다. 받는 사람을 넣고 직접 보내세요.</p>`;
      await this.tool('NOAH', id, 'gmail', '초안 만들기 (발송하지 않음)', () => hubCall('gmail_draft', { subject: `[${r.kind}] ${r.title}`.slice(0, 120), html }, { actor: 'NOAH', approvedBy: 'CEO' }), () => '지메일 초안 저장 완료 — 발송은 대표가 직접');
    });
    if (j.record.sheet) await this.optional('구글시트 기록', async () => {
      const row = { 요청ID: this.id, 접수시각: this.received, 작업유형: STUDIO_INFO[j.type].label, 제목: r.title, 요청내용: j.brief.slice(0, 1500), 상태: r.status, '1차승인': '승인', 노션링크: notionUrl, 결과요약: r.summary.slice(0, 1500), 결과링크: r.link, 비고: 'AI DIGITAL OFFICE 앱', ...(r.row ?? {}) };
      await this.tool('NOAH', id, 'gsheets', '작업대장에 한 줄 추가', () => hubCall('sheets_append', { row }, { actor: 'NOAH', approvedBy: 'CEO' }), () => '구글시트 기록 완료');
    });
    this.finish('NOAH', id, '결과 기록 완료');
  }

  private complete(title: string, body: string) {
    const report = [`# ${title}`, body.trim(), this.links.length ? `## 바로 가기\n${this.links.map((l) => `- [${l.label}](${l.url})`).join('\n')}` : '', this.notes.length ? `## 실행되지 않았거나 실패한 단계\n${this.notes.map((n) => `- ${n}`).join('\n')}` : '', `## 사용량\n- Claude: 입력 ${this.inTok} / 출력 ${this.outTok} 토큰 · $${this.spent.toFixed(4)} (공개 단가로 계산한 추정)${endpointIsMock() ? ' · 모의 엔드포인트(실제 AI 아님)' : ''}`].filter(Boolean).join('\n\n');
    const a = this.saveTool('ATLAS', 'FINAL', '최종 보고', report);
    this.status = 'completed';
    this.setRunStatus('completed');
    db.prepare('UPDATE runs SET finished_at = ? WHERE id = ?').run(nowIso(), this.id);
    this.emit({ event_type: 'TASK_COMPLETED', agent_id: 'ATLAS', current_action: `${STUDIO_INFO[this.job.type].label} 완료 · 결과물 보관함 저장`, target_location: 'DESK_ATLAS', task_status: 'completed', result_reference: a.id, cost: this.spent, data: { total_cost: this.spent, input_tokens: this.inTok, output_tokens: this.outTok, links: this.links, notes: this.notes } });
    audit('CEO', 'run.completed', this.id, `studio ${this.job.type} cost=${this.spent.toFixed(4)}`);
  }

  // ───────────────────────────── entry
  protected override async main() {
    const j = this.job, info = STUDIO_INFO[j.type];
    this.emit({ event_type: 'TASK_RECEIVED', agent_id: 'ATLAS', current_action: `실무 스튜디오 · ${info.label} 접수: ${this.title}`, target_location: 'CEO_OFFICE', task_status: 'received', data: { instruction: this.instruction, task_title: this.title, studio: j.type } });
    await this.pace(9000); // ATLAS walks to the 대표's desk
    const d = await this.requestApproval('studio_start', `1차 승인 — ${info.label} 작업을 시작할까요?`, this.startDetail(), 'ATLAS', null, null, { studio: j.type });
    if (!d.approved) throw new StopError('1차 승인에서 취소했습니다 — AI 호출과 외부 작업은 한 번도 실행되지 않았습니다.');
    if (j.type === 'video') return this.videoFlow();
    if (j.type === 'workflow') return this.workflowFlow();
    if (j.type === 'music') return this.musicFlow();
    return this.caseFlow();
  }

  // ───────────────────────────── 실제 사례 업무 — the regular LIVE pipeline, then the record
  private async caseFlow() {
    await this.planPhase();
    await this.assignPhase();
    await this.meetingPhase();
    await this.executePhase();
    await this.reviewPhase();
    const final = await this.integratePhase();
    await this.approvalPhase(final);
  }
  protected override finalApprovalNote() { return this.wantsRecord ? ` 승인하면 최종 보고서를 ${this.recordTargets().join(' · ')}에 기록합니다.` : ''; }
  protected override async afterFinalApproval() {
    if (!this.wantsRecord) return;
    const final = readArtifact(this.outputs.get('FINAL')!.artifactId) as { content: string } | null;
    const text = md(final?.content ?? '');
    await this.record('RECORD', { kind: '업무', title: this.title, summary: text.replace(/\s+/g, ' ').slice(0, 600), body: text, link: '', status: '완료' });
    const a = this.saveTool('NOAH', 'RECORD', '외부 기록 결과', [`# 외부 기록 결과`, this.links.length ? this.links.map((l) => `- [${l.label}](${l.url})`).join('\n') : '- 링크가 돌아온 기록 없음', this.notes.length ? `## 실패한 기록\n${this.notes.map((n) => `- ${n}`).join('\n')}` : ''].filter(Boolean).join('\n\n'));
    this.outputs.set('RECORD', { artifactId: a.id, text: '', agent: 'NOAH', title: '외부 기록 결과', version: a.version });
  }

  // ───────────────────────────── 영상 제작
  private async videoFlow() {
    const j = this.job, S = config.studio;
    const steps: Step[] = [['V1', 'PIXEL', '영상 기획 · 프롬프트 작성'], ['V2', 'CHECK', '프롬프트 규칙 점검'], ['V3', 'PIXEL', 'Higgsfield 영상 생성']];
    if (this.wantsRecord) steps.push(['V4', 'NOAH', '결과 기록']);
    this.setPlan(`"${j.title}" 영상을 실제로 제작한다`, steps);
    await this.assign('PIXEL', 'V1', steps[0][2]);

    type Plan = { title: string; concept: string; prompt_en: string; caption_ko: string; hashtags: string[] };
    let planArt = '';
    const writePlan = async (feedback?: string, prev?: Plan): Promise<Plan> => {
      this.begin('PIXEL', 'V1', feedback ? '대표 의견 반영 · 프롬프트 수정' : steps[0][2]);
      const user = `[대표 요청 — 실제 제작할 영상]\n${j.brief}\n\n[조건]\n- 길이 ${j.video.seconds}초 · 화면비 ${j.video.aspect} · 모델 ${S.videoModel}\n- ${j.video.seconds}초 안에 한 장면(또는 이어지는 두 장면)으로 끝나게 한다. 화면 속 글자, 실제 인물, 상표는 넣지 않는다.\n- prompt_en은 영어 600자 이내로 쓴다.${feedback ? `\n\n[이전 프롬프트]\n${prev?.prompt_en}\n\n[대표 수정 요청 — 반드시 반영]\n${feedback}` : ''}`;
      const r = await this.llm('PIXEL', 'standard', feedback ? '영상 프롬프트 수정' : '영상 기획 · 프롬프트 작성', systemPromptFor('PIXEL'), user, { schema: VIDEO_SCHEMA, taskId: 'V1', effort: 'low', maxTokens: 3000 });
      const p = r.json as Plan;
      const a = this.saveTool('PIXEL', 'V1', feedback ? '영상 기획안 (수정본)' : '영상 기획안', `# 영상 기획안: ${p.title}\n\n## 기획 의도\n${p.concept}\n\n## Higgsfield 프롬프트 (${S.videoModel} · ${j.video.seconds}초 · ${j.video.aspect})\n\`\`\`\n${p.prompt_en}\n\`\`\`\n\n## 게시 문구\n${p.caption_ko}\n\n${(p.hashtags ?? []).join(' ')}`);
      planArt = a.id;
      this.finish('PIXEL', 'V1', feedback ? '프롬프트 수정 완료' : '영상 기획 · 프롬프트 완료', a.id);
      return { ...p, prompt_en: md(p.prompt_en), hashtags: p.hashtags ?? [] };
    };
    let plan = await writePlan();
    this.ruleCheck('V2', steps[1][2], [{ name: '영상 프롬프트', text: plan.prompt_en, max: 1500 }, { name: '게시 문구', text: plan.caption_ko, max: 600 }]);

    // free: price and balance
    const q = await this.tool('PIXEL', 'V3', 'higgsfield', '크레딧 견적 · 잔액 조회 (무료)', () => hubCall<{ credits?: number; balance?: number | null }>('higgsfield_quote', { model: S.videoModel, seconds: j.video.seconds, aspect: j.video.aspect, resolution: S.videoResolution }, { actor: 'PIXEL' }), (r) => `예상 ${r.credits ?? '?'} 크레딧 · 잔액 ${r.balance ?? '확인 불가'}`);
    const credits = Number(q.credits);
    const balance = q.balance === null || q.balance === undefined || !Number.isFinite(Number(q.balance)) ? null : Number(q.balance);
    if (!Number.isFinite(credits) || credits <= 0) throw new Error('Higgsfield 견적을 확인하지 못해 영상 생성을 진행하지 않습니다 (비용을 모르는 채로는 만들지 않습니다).');
    if (credits > S.maxVideoCredits) throw new Error(`예상 ${credits} 크레딧이 1회 한도 ${S.maxVideoCredits} 크레딧을 넘어 영상을 만들지 않습니다. 길이를 줄이거나 서버 설정 STUDIO_MAX_VIDEO_CREDITS를 올리세요.`);
    if (balance !== null && balance < credits) throw new Error(`Higgsfield 잔액 ${balance} 크레딧이 예상 ${credits} 크레딧보다 적어 영상을 만들지 않습니다.`);

    // 2차 승인 — one revision round at most
    for (let round = 0; ; round++) {
      const detail = [`**모델** ${S.videoModel} · **길이** ${j.video.seconds}초 · **화면비** ${j.video.aspect} · **해상도** ${S.videoResolution}`, `**예상 비용** ${credits} 크레딧 · **현재 잔액** ${balance ?? '확인 불가'} · **1회 한도** ${S.maxVideoCredits} 크레딧`, `**영상 프롬프트**\n\`\`\`\n${plan.prompt_en}\n\`\`\``, `**승인하면** Higgsfield 크레딧이 실제로 차감되고 영상 1편이 만들어집니다.${this.wantsRecord ? ` 완성되면 ${this.recordTargets().join(' · ')}에 기록합니다.` : ''} 실패해도 자동으로 다시 만들지 않습니다.`, round === 0 ? '**고치고 싶으면** 아래 칸에 고칠 점을 적고 [수정 요청]을 누르세요 (PIXEL이 1회 다시 씁니다 · Claude 1회).' : '', '**취소하면** 크레딧은 쓰지 않고 기획안만 보관함에 남습니다.'].filter(Boolean).join('\n\n');
      const d = await this.requestApproval('studio_action', `2차 승인 — Higgsfield 크레딧 ${credits} 사용`, detail, 'PIXEL', planArt, null, { studio: 'video', revisable: round === 0, credits });
      if (d.approved) break;
      if (d.comment.trim() && round === 0 && !this.stopRequested) {
        plan = await writePlan(d.comment.trim(), plan);
        this.ruleCheck('V2', '수정본 규칙 점검', [{ name: '영상 프롬프트', text: plan.prompt_en, max: 1500 }]);
        continue;
      }
      throw new StopError('2차 승인에서 취소했습니다 — Higgsfield 크레딧은 사용되지 않았습니다. 기획안은 결과물 보관함에 있습니다.');
    }

    // paid: exactly one generation request
    this.begin('PIXEL', 'V3', 'Higgsfield 영상 생성');
    const gen = await this.tool('PIXEL', 'V3', 'higgsfield', `영상 생성 요청 (${S.videoModel} · ${j.video.seconds}초 · ${j.video.aspect})`, () => hubCall<{ job_id?: string }>('higgsfield_generate', { model: S.videoModel, prompt: plan.prompt_en, seconds: j.video.seconds, aspect: j.video.aspect, resolution: S.videoResolution, max_credits: Math.min(S.maxVideoCredits, credits) }, { actor: 'PIXEL', approvedBy: 'CEO', timeoutMs: 180_000 }), (r) => `작업 접수 · ID ${r.job_id ?? '?'}`);
    const jobId = String(gen.job_id ?? '');
    if (!jobId) throw new Error('Higgsfield가 작업 ID를 돌려주지 않았습니다. Higgsfield 화면에서 생성 여부를 확인하세요 (중복 사용을 막기 위해 자동으로 다시 요청하지 않습니다).');
    const url = await this.tool('PIXEL', 'V3', 'higgsfield', `영상 완성 대기 — ${S.videoPollSec}초마다 확인 (토큰 0)`, async () => {
      const until = Date.now() + S.videoMaxWaitMin * 60_000;
      let misses = 0;
      for (;;) {
        await this.pace(S.videoPollSec * 1000, true); // how often the video service is asked — never faster because of the speed setting
        await this.gate();
        let st: { status?: string; url?: string; error?: string };
        try { st = await hubCall('higgsfield_status', { job_id: jobId }, { timeoutMs: 90_000 }); misses = 0; }
        catch (e) { if (!(e instanceof HubError) || ++misses >= 3) throw new Error(`영상 상태를 확인하지 못했습니다 (작업 ID ${jobId}) — Higgsfield 화면에서 직접 확인하세요. ${(e as Error).message}`); continue; }
        if (st.status === 'completed' && st.url) return String(st.url);
        if (st.status === 'failed') throw new Error(`Higgsfield 영상 생성 실패 (작업 ID ${jobId}): ${String(st.error ?? '사유 미확인').slice(0, 200)} — 자동으로 다시 만들지 않습니다.`);
        if (Date.now() > until) throw new Error(`${S.videoMaxWaitMin}분 안에 영상이 완성되지 않았습니다. 작업 ID ${jobId}는 Higgsfield에서 계속 진행 중일 수 있으니 직접 확인하세요 (크레딧 중복 사용을 막기 위해 다시 요청하지 않습니다).`);
      }
    }, () => '영상 완성 · 주소 수신');
    this.links.unshift({ label: '완성된 영상 보기', url });
    this.finish('PIXEL', 'V3', '영상 생성 완료', planArt);

    await this.record('V4', { kind: '영상', title: plan.title || j.title, summary: `${plan.concept}\n\n${plan.caption_ko} ${plan.hashtags.join(' ')}`, body: plan.prompt_en, link: url, status: '영상 완료', row: { '영상길이(초)': j.video.seconds, 화면비: j.video.aspect, '2차승인': '승인', 예상크레딧: credits, 작업ID: jobId, 영상URL: url, 영상프롬프트: plan.prompt_en } });
    this.complete(`영상 제작 완료: ${plan.title || j.title}`, `## 결과\n- 영상: [완성된 영상 보기](${url})\n- 모델 ${S.videoModel} · ${j.video.seconds}초 · ${j.video.aspect} · 사용 크레딧(견적) ${credits}\n- Higgsfield 작업 ID: \`${jobId}\`\n\n## 기획 의도\n${plan.concept}\n\n## 게시 문구\n${plan.caption_ko}\n\n${plan.hashtags.join(' ')}\n\n## 사용한 프롬프트\n\`\`\`\n${plan.prompt_en}\n\`\`\``);
  }

  // ───────────────────────────── n8n 워크플로 구축 · 점검 · 실행
  private async workflowFlow() {
    const j = this.job, w = j.workflow;
    const acts = w.save || w.test !== 'none';
    const steps: Step[] = [['W1', 'CODE', w.source === 'paste' ? '붙여 넣은 JSON 읽기' : 'n8n 워크플로 JSON 설계'], ['W2', 'CHECK', 'JSON 정적 점검']];
    if (w.save) steps.push(['W3', 'CODE', 'n8n에 저장 (꺼진 상태)']);
    if (w.test !== 'none') steps.push(['W4', 'CODE', `${w.test === 'safe' ? '안전' : '실제'} 시험 실행 · 오류 확인`]);
    if (this.wantsRecord) steps.push(['W5', 'NOAH', '결과 기록']);
    this.setPlan(`"${j.title}" 워크플로를 점검해 n8n에서 돌아가게 한다`, steps);
    await this.assign('CODE', 'W1', steps[0][2]);

    let fixBudget = w.source === 'design' ? 1 : 0; // at most ONE AI revision in the whole job
    let wf: Workflow | null = null;
    let parseError = '';
    let explain = '';
    this.begin('CODE', 'W1', steps[0][2]);
    const design = async (action: string, extra: string) => {
      const r = await this.llm('CODE', 'standard', action, systemPromptFor('CODE'), `[대표 요청 — 실제로 쓸 자동화]\n${j.brief}\n\n${WF_RULES}${extra}`, { taskId: 'W1', effort: 'low', maxTokens: 8000 });
      explain = md(r.text.replace(/```json[\s\S]*?```/, '')).slice(0, 1500);
      ({ wf, error: parseError } = extractWorkflowJson(r.text));
    };
    if (w.source === 'paste') ({ wf, error: parseError } = extractWorkflowJson(w.json));
    else await design('n8n 워크플로 설계', '');
    const name = () => String(wf?.name || j.title).slice(0, 100);
    const jsonBlock = () => (wf ? `\`\`\`json\n${JSON.stringify(wf, null, 2)}\n\`\`\`` : '(JSON 없음)');
    let designArt = this.saveTool('CODE', 'W1', w.source === 'paste' ? '워크플로 JSON (붙여넣기)' : '워크플로 설계안', `# ${name()}\n\n${explain || (w.source === 'paste' ? '> 대표가 붙여 넣은 JSON입니다 (AI 호출 없음).' : '')}\n\n${jsonBlock()}`);
    this.finish('CODE', 'W1', w.source === 'paste' ? 'JSON 읽기 완료' : '설계 완료', designArt.id);

    // static check — a local tool, no tokens
    const runCheck = (title: string): WfCheck => {
      this.begin('CHECK', 'W2', title, ['CODE']);
      this.emit({ event_type: 'TOOL_CALL_STARTED', agent_id: 'CHECK', task_id: 'W2', tool_name: 'json_validator', current_action: `${TOOL_LABEL_KO.json_validator}: 형식·이름 중복·연결·차단 노드 (토큰 0)` });
      const c = parseError ? { ...checkWorkflow(null), errors: [parseError] } : checkWorkflow(wf);
      this.emit({ event_type: 'TOOL_CALL_FINISHED', agent_id: 'CHECK', task_id: 'W2', tool_name: 'json_validator', current_action: c.ok ? `점검 통과 · 노드 ${c.nodeCount}개 · 경고 ${c.warnings.length}건` : `오류 ${c.errors.length}건`, error_message: c.ok ? null : c.errors.join(' / ').slice(0, 400), data: { valid: c.ok } });
      return c;
    };
    let check = runCheck(steps[1][2]);
    if (!check.ok && fixBudget > 0 && !check.blocked.length) {
      fixBudget--;
      this.emit({ event_type: 'REVISION_REQUESTED', agent_id: 'CHECK', task_id: 'W1', current_action: `CODE에게 수정 요청: ${check.errors[0].slice(0, 80)}`, target_location: AGENTS.CODE.desk, target_agents: ['CODE'], task_status: 'revision', data: { issue: check.errors.join(' / ').slice(0, 300), issues: check.errors } });
      await this.pace(5000);
      this.begin('CODE', 'W1', '점검 오류 반영 · JSON 수정');
      await design('점검 오류 수정', `\n\n[정적 점검에서 나온 오류 — 모두 고친 전체 워크플로를 다시 작성]\n${check.errors.map((e) => `- ${e}`).join('\n')}\n\n[이전 JSON]\n${JSON.stringify(wf ?? {}).slice(0, 6000)}`);
      designArt = this.saveTool('CODE', 'W1', '워크플로 설계안 (수정본)', `# ${name()}\n\n${explain}\n\n${jsonBlock()}`);
      check = runCheck('수정본 정적 점검');
    }
    const checkMd = () => `## 정적 점검 결과: ${check.ok ? '통과' : '불합격'}\n- 노드 ${check.nodeCount}개 · 트리거: ${check.triggers.join(', ') || '없음'}\n- 바깥으로 나가는 노드: ${check.external.join(', ') || '없음'}\n- 연결이 필요한 계정 종류: ${check.credentialTypes.join(', ') || (w.source === 'design' ? 'n8n 화면에서 노드별로 직접 연결' : '없음')}\n\n### 오류\n${check.errors.map((e) => `- ${e}`).join('\n') || '- 없음'}\n\n### 경고\n${check.warnings.map((e) => `- ${e}`).join('\n') || '- 없음'}`;
    const checkArt = this.saveTool('CHECK', 'W2', 'JSON 정적 점검 보고서', `# JSON 정적 점검 보고서: ${name()}\n\n${checkMd()}\n\n> 정적 점검은 형식·이름·연결·차단 노드를 봅니다. 실제 동작은 시험 실행에서 확인합니다.`);
    if (!check.ok || !wf) throw new Error(`JSON 점검에서 오류 ${check.errors.length}건이 나와 n8n에 저장·실행하지 않았습니다: ${check.errors.slice(0, 3).join(' / ')}`);
    this.finish('CHECK', 'W2', 'JSON 정적 점검 통과', checkArt.id);

    let savedId = '';
    let test: TestRun | null = null;
    let fixedNote = '';
    if (acts) {
      const doing = [w.save && '**저장** — n8n에 새 워크플로로 저장합니다. 항상 꺼진(비활성) 상태로만 저장하며 이 앱이 켜지 않습니다.', w.test === 'safe' && '**안전 시험 실행** — 바깥으로 나가는 노드를 끈 시험용 사본을 만들어 → 켜고 → 시험 입력값으로 1회 실행 → 결과 확인 → 끄고 → 삭제합니다. 메일·시트·AI로는 아무것도 나가지 않습니다.', w.test === 'real' && '**⚠ 실제 시험 실행** — 설계 그대로인 시험용 사본을 만들어 1회 실행한 뒤 끄고 삭제합니다. 계정이 연결된 노드는 **실제로 전송·기록**합니다.'].filter(Boolean) as string[];
      const detail = [`**워크플로** ${name()} · 노드 ${check.nodeCount}개 · 경고 ${check.warnings.length}건`, `**바깥으로 나가는 노드** ${check.external.join(', ') || '없음'}`, `**승인하면 하는 일**\n${doing.map((d) => `- ${d}`).join('\n')}`, w.test !== 'none' ? `**시험 입력값**\n\`\`\`\n${w.testInput || '{}'}\n\`\`\`` : '', w.source === 'design' && w.test !== 'none' ? '시험에서 오류가 나면 CODE가 원인을 분석해 수정본을 1회 만들고(Claude 1회), 다시 저장·실행하기 전에 한 번 더 승인을 받습니다.' : '', '**취소하면** n8n에는 아무것도 하지 않고 설계안·점검 보고서만 보관함에 남습니다.'].filter(Boolean).join('\n\n');
      const d = await this.requestApproval('studio_action', `2차 승인 — n8n ${[w.save && '저장', w.test !== 'none' && '시험 실행'].filter(Boolean).join(' · ')}`, detail, 'CODE', checkArt.id, null, { studio: 'workflow' });
      if (!d.approved) throw new StopError('2차 승인에서 취소했습니다 — n8n에는 아무것도 저장·실행하지 않았습니다. 설계안은 결과물 보관함에 있습니다.');

      const save = async () => {
        this.begin('CODE', 'W3', savedId ? 'n8n 워크플로 수정본으로 바꾸기' : 'n8n에 저장 (꺼진 상태)');
        const body = toApiBody(wf!, name(), { dropCredentials: w.source === 'design' });
        const r = await this.tool('CODE', 'W3', 'n8n', savedId ? '저장된 워크플로 갱신' : '워크플로 저장 (비활성)', () => (savedId ? n8nApi.update(savedId, body) : n8nApi.create(body)), (x) => `저장 완료 · ID ${x.id ?? savedId}`);
        audit('CODE', savedId ? 'n8n.update_workflow' : 'n8n.create_workflow', name(), `id=${r.id ?? savedId}`, 'CEO');
        savedId = String(r.id ?? savedId);
        if (!this.links.some((l) => l.label === 'n8n에서 워크플로 열기')) this.links.push({ label: 'n8n에서 워크플로 열기', url: n8nApi.link(savedId) });
        this.finish('CODE', 'W3', 'n8n 저장 완료 (꺼진 상태)', designArt.id);
      };
      const runTest = async () => {
        this.begin('CODE', 'W4', steps.find((s) => s[0] === 'W4')![2]);
        let input: unknown = {};
        try { input = w.testInput ? JSON.parse(w.testInput) : {}; } catch { input = {}; }
        test = await this.tool('CODE', 'W4', 'n8n', `${w.test === 'safe' ? '안전' : '실제'} 시험 실행 (사본 생성 → 실행 → 삭제)`, () => runWorkflowTest(wf!, w.test as 'safe' | 'real', name(), input, `ado-test-${this.id.slice(-10)}-${Date.now().toString(36)}`, (ms) => this.pace(ms), () => {}), (t) => `시험 결과: ${{ success: '성공', error: '오류', waiting: '대기 중에서 멈춤', running: '제한 시간 안에 끝나지 않음', none: '실행 기록 없음' }[t.result.status]}`);
        audit('CODE', 'n8n.test_run', name(), `${w.test}: ${test.result.status}`, 'CEO');
      };
      if (w.save) await save();
      if (w.test !== 'none') {
        await runTest();
        const t1 = test as TestRun | null;
        if (t1 && t1.result.status === 'error' && fixBudget > 0) {
          fixBudget--;
          this.begin('CODE', 'W4', '오류 원인 분석 · 수정본 작성');
          const before = wf;
          await design('시험 실행 오류 분석 · 수정', `\n\n[n8n 시험 실행에서 난 오류 — 원인을 "## 설계 설명"에 한 줄로 쓰고, 고친 전체 워크플로를 다시 작성]\n- 실패한 노드: ${t1.result.failedNode ?? '미확인'}\n- 오류 메시지: ${t1.result.message}\n- 실행된 노드: ${t1.result.executed.join(' → ') || '없음'}\n\n[이전 JSON]\n${JSON.stringify(wf ?? {}).slice(0, 6000)}`);
          const c2 = parseError ? { ...checkWorkflow(null), errors: [parseError] } : checkWorkflow(wf);
          if (!c2.ok || !wf) { wf = before; fixedNote = `CODE의 수정본이 정적 점검을 통과하지 못해 적용하지 않았습니다 (${c2.errors[0] ?? ''}).`; }
          else {
            check = c2;
            designArt = this.saveTool('CODE', 'W1', '워크플로 설계안 (오류 수정본)', `# ${name()}\n\n${explain}\n\n${jsonBlock()}`);
            const d2 = await this.requestApproval('studio_action', '수정본으로 다시 저장 · 시험 실행할까요?', [`**첫 시험 결과** 오류 — 노드 \`${t1.result.failedNode ?? '미확인'}\`: ${t1.result.message}`, `**CODE의 분석·수정**\n${quote(explain, 600)}`, `**승인하면** ${w.save ? '저장된 워크플로를 수정본으로 바꾸고 ' : ''}같은 방식으로 시험 실행을 1회 더 합니다 (AI 호출 없음).`, '**취소하면** 첫 결과 그대로 보고합니다. 수정본은 보관함에 남습니다.'].join('\n\n'), 'CODE', designArt.id, null, { studio: 'workflow' });
            if (d2.approved) { if (w.save) await save(); await runTest(); fixedNote = 'CODE가 오류를 분석해 만든 수정본으로 다시 시험했습니다.'; }
            else { wf = before; fixedNote = 'CODE의 수정본은 대표가 적용하지 않기로 했습니다 (보관함에 있음).'; }
          }
        }
        const t = test as TestRun | null;
        if (t && t.result.status === 'success') this.finish('CODE', 'W4', '시험 실행 성공', designArt.id);
        else if (t) this.emit({ event_type: 'TASK_FAILED', agent_id: 'CODE', task_id: 'W4', current_action: `시험 실행 ${t.result.status === 'error' ? '오류' : '미완료'}: ${t.result.message.slice(0, 120)}`, task_status: 'failed', error_message: t.result.message, data: { remedy: t.result.hints.join(' ') } });
      }
    }
    const t = test as TestRun | null;
    const statusKo = !t ? (w.save ? '저장 완료' : '점검 완료') : { success: '시험 성공', error: '시험 오류', waiting: '시험 대기 중 멈춤', running: '시험 시간 초과', none: '실행 기록 없음' }[t.result.status];
    const testMd = !t ? '' : `## 시험 실행 (${w.test === 'safe' ? '안전 — 바깥 노드 끔' : '실제'})\n- 결과: **${statusKo}**\n- 실행된 노드: ${t.result.executed.join(' → ') || '없음'}\n${t.result.status === 'error' ? `- 실패한 노드: \`${t.result.failedNode ?? '미확인'}\`\n- 오류 메시지: ${t.result.message}\n- 고치는 방법:\n${t.result.hints.map((h) => `  - ${h}`).join('\n')}\n` : t.result.status !== 'success' ? `- 설명: ${t.result.message || '제한 시간 안에 끝나지 않았습니다.'}\n` : ''}- 시험 중 꺼 둔 노드: ${t.disabled.join(', ') || '없음'}\n- 뒷정리: ${t.cleanup}${fixedNote ? `\n- ${fixedNote}` : ''}`;
    if (t && t.result.status !== 'success') this.notes.push(`시험 실행이 성공으로 끝나지 않았습니다 (${statusKo}) — 아래 "시험 실행" 절을 확인하세요.`);
    await this.record('W5', { kind: '워크플로', title: name(), summary: `${statusKo} · 노드 ${check.nodeCount}개${t?.result.status === 'error' ? ` · 실패 노드 ${t.result.failedNode}: ${t.result.message}` : ''}`, body: explain || '붙여 넣은 JSON', link: savedId ? n8nApi.link(savedId) : '', status: statusKo, row: { '2차승인': acts ? '승인' : '', 본문: JSON.stringify(wf).slice(0, 40000) } });
    this.complete(`n8n 워크플로 ${statusKo}: ${name()}`, [`## 결과\n- 상태: **${statusKo}**\n- ${savedId ? `n8n에 저장됨 (꺼진 상태) — ID \`${savedId}\`. 계정 연결을 확인한 뒤 n8n에서 직접 켜세요.` : 'n8n에 저장하지 않았습니다.'}`, testMd, checkMd(), explain ? `## 설계 설명\n${explain}` : '', `## 워크플로 JSON\n${jsonBlock()}`].filter(Boolean).join('\n\n'));
  }

  // ───────────────────────────── 음원 제작 (ChatGPT × Claude × Suno)
  private async musicFlow() {
    const j = this.job, m = j.music;
    const steps: Step[] = [];
    if (this.hub) steps.push(['M1', 'PIXEL', '가사 초안 (ChatGPT)']);
    steps.push(['M2', 'PIXEL', '검수 · Suno 프롬프트 완성 (Claude)'], ['M3', 'CHECK', '가사 · 프롬프트 규칙 점검'], ['M4', 'PIXEL', 'Suno 제작 · 곡 링크 받기']);
    if (this.wantsRecord) steps.push(['M5', 'NOAH', '결과 기록']);
    this.setPlan(`"${j.title}" 노래의 가사와 Suno 프롬프트를 만들고 완성곡을 가져온다`, steps);
    await this.assign('PIXEL', steps[0][0], steps[0][2]);
    const cond = `- 장르/분위기: ${m.genre}\n- 가사 언어: ${m.language}\n- 보컬: ${m.vocal}\n- 길이: ${m.length}`;

    let draft = '';
    if (this.hub) {
      this.begin('PIXEL', 'M1', '가사 초안 (ChatGPT)');
      await this.optional('ChatGPT 가사 초안', async () => {
        const r = await this.tool('PIXEL', 'M1', 'chatgpt', '가사 초안 요청 (1회)', () => hubCall<{ text?: string }>('openai_chat', { system: '당신은 한국 대중음악 작사가입니다. 주어진 주제로 노래 가사 초안을 씁니다. [Verse 1] [Chorus] [Verse 2] [Bridge] [Outro] 같은 구조 태그를 줄 머리에 쓰고, 가사만 출력합니다. 실제 인물·상표·개인정보는 쓰지 않습니다.', user: `[주제]\n${j.brief}\n\n[조건]\n${cond}` }, { actor: 'PIXEL', approvedBy: 'CEO' }), (x) => `초안 수신 · ${String(x.text ?? '').length}자`);
        draft = md(String(r.text ?? ''));
        if (!draft) throw new Error('빈 응답');
      });
      if (draft) { const a = this.saveTool('PIXEL', 'M1', '가사 초안 (ChatGPT)', `# 가사 초안 (ChatGPT)\n\n\`\`\`\n${draft}\n\`\`\``); this.finish('PIXEL', 'M1', 'ChatGPT 가사 초안 완료', a.id); }
      else this.finish('PIXEL', 'M1', 'ChatGPT 초안 없음 — Claude가 처음부터 작성');
    } else this.notes.push('ChatGPT 가사 초안: 연결 허브가 없어 건너뜀 — Claude가 처음부터 작성했습니다.');

    this.begin('PIXEL', 'M2', '검수 · Suno 프롬프트 완성 (Claude)');
    const r = await this.llm('PIXEL', 'standard', '가사 검수 · Suno 프롬프트 완성', systemPromptFor('PIXEL'), `[대표 요청 — 실제로 만들 노래]\n${j.brief}\n\n[조건]\n${cond}\n\n${draft ? `[ChatGPT가 쓴 가사 초안 — 어색한 표현·운율·구조를 다듬는다]\n${draft.slice(0, 4000)}` : '[가사 초안 없음 — 가사를 처음부터 쓴다]'}\n\nSuno의 Custom 모드(Title / Styles / Exclude styles / Lyrics)에 그대로 붙여 넣을 값을 만든다. 실제 가수·곡·상표 이름과 개인정보는 쓰지 않는다. 가사는 ${m.length} 분량에 맞춘다.`, { schema: MUSIC_SCHEMA, taskId: 'M2', effort: 'low', maxTokens: 4000 });
    const s = r.json as { title: string; style: string; exclude: string; lyrics: string; notes: string };
    const song = { title: md(s.title).slice(0, 80) || j.title, style: md(s.style), exclude: md(s.exclude), lyrics: md(s.lyrics), notes: md(s.notes) };
    const guide = `# Suno 제작 안내: ${song.title}\n\n> Suno는 공개 API가 없어 곡은 대표가 직접 만듭니다. suno.com → Create → **Custom** 을 켜고 아래 값을 칸에 맞춰 붙여 넣으세요.\n\n## Title\n\`\`\`\n${song.title}\n\`\`\`\n\n## Styles\n\`\`\`\n${song.style}\n\`\`\`\n\n## Exclude styles\n\`\`\`\n${song.exclude}\n\`\`\`\n\n## Lyrics\n\`\`\`\n${song.lyrics}\n\`\`\`\n\n## 다듬은 점\n${song.notes || '-'}`;
    const guideArt = this.saveTool('PIXEL', 'M2', 'Suno 제작 안내 (가사 · 프롬프트)', guide);
    this.finish('PIXEL', 'M2', 'Suno 프롬프트 완성', guideArt.id);
    this.ruleCheck('M3', steps.find((x) => x[0] === 'M3')![2], [{ name: '가사', text: song.lyrics, max: 3000 }, { name: 'Styles', text: song.style, max: 200 }, { name: 'Exclude styles', text: song.exclude || '-', max: 120 }], /^\s*\[[^\]]+\]/m.test(song.lyrics) ? [] : ['가사에 [Verse] [Chorus] 같은 구조 태그가 없습니다.']);

    // the 대표 makes the song in Suno and hands the link back
    let urls: string[] = [];
    this.begin('PIXEL', 'M4', 'Suno 제작 안내 전달 · 곡 링크 대기');
    for (let tries = 0; tries < 3; tries++) {
      const detail = [tries ? '**⚠ 링크를 알아보지 못했습니다.** `https://suno.com/song/…` 형태의 Suno 주소를 붙여 넣어 주세요.' : '', '**1.** 아래 [복사] 버튼으로 제목·스타일·가사를 복사해 Suno(Custom 모드)에 붙여 넣고 곡을 만듭니다.', '**2.** 마음에 드는 곡의 공유 링크를 아래 칸에 붙여 넣고 **[링크 제출]** 을 누릅니다 (두 곡이면 줄을 바꿔 둘 다).', this.wantsRecord ? `**제출하면** 곡 링크와 가사를 ${this.recordTargets().join(' · ')}에 저장합니다. 메일은 초안만 만들고 보내지 않습니다.` : '**제출하면** 곡 링크를 최종 보고에 넣어 보관함에 저장합니다 (외부 기록 없음).', '**[곡 없이 마치기]** 를 누르면 가사·프롬프트만 보관하고 외부에는 아무것도 기록하지 않습니다.'].filter(Boolean).join('\n\n');
      const d = await this.requestApproval('studio_input', 'Suno에서 곡을 만든 뒤 링크를 넣어 주세요', detail, 'PIXEL', guideArt.id, null, { studio: 'music', input: { label: 'Suno 곡 링크', placeholder: 'https://suno.com/song/…' }, copy: [{ label: '제목', text: song.title }, { label: '스타일', text: song.style }, { label: '제외 스타일', text: song.exclude }, { label: '가사', text: song.lyrics }], open: { label: 'Suno 열기', url: 'https://suno.com/create' } });
      if (!d.approved) break;
      urls = parseSunoLinks(d.comment);
      if (urls.length) break;
    }
    if (!urls.length) {
      this.notes.push('Suno 곡 링크가 제출되지 않아 음원은 가져오지 않았습니다 — 가사·프롬프트만 보관했고 외부 기록은 하지 않았습니다.');
      this.emit({ event_type: 'TASK_FAILED', agent_id: 'PIXEL', task_id: 'M4', current_action: 'Suno 곡 링크 없음 — 음원 가져오기 생략', task_status: 'cancelled', error_message: '곡 링크 미제출' });
      this.complete(`가사 · Suno 프롬프트 완성 (음원 미제작): ${song.title}`, guide.replace(/^# .*\n/, ''));
      return;
    }
    urls.forEach((u, i) => this.links.push({ label: urls.length > 1 ? `Suno 곡 ${i + 1} 듣기` : 'Suno 곡 듣기', url: u }));
    this.finish('PIXEL', 'M4', `Suno 곡 링크 ${urls.length}개 접수`, guideArt.id);
    await this.record('M5', { kind: '음원', title: song.title, summary: `Suno 곡: ${urls.join(' , ')}\n스타일: ${song.style}`, body: song.lyrics, link: urls[0], status: '음원 완료', row: { '2차승인': '링크 제출', 본문: song.lyrics } });
    this.complete(`음원 제작 완료: ${song.title}`, `## 결과\n${urls.map((u, i) => `- [Suno 곡${urls.length > 1 ? ` ${i + 1}` : ''} 듣기](${u})`).join('\n')}\n- 가사 초안: ${draft ? 'ChatGPT' : 'Claude (ChatGPT 미사용)'} · 검수·프롬프트: Claude · 곡 제작: 대표가 Suno에서 직접\n\n## Styles\n\`\`\`\n${song.style}\n\`\`\`\n\n## Lyrics\n\`\`\`\n${song.lyrics}\n\`\`\`\n\n## 다듬은 점\n${song.notes || '-'}`);
  }
}
