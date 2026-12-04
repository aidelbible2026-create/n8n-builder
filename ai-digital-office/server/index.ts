import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import type { AgentId, OfficeEvent } from '../shared/types';
import { AGENT_IDS } from '../shared/types';
import { AGENTS, agentNameProblem, agentNames, applyAgentNames, cleanAgentName, setAgentName } from '../shared/agents';
import { SCENARIOS } from '../shared/scenarios';
import { config, endpointIsMock } from './config';
import { audit, db, getSetting, nowIso, readArtifact, setSetting } from './db';
import { LiveRun } from './engine';
import { StudioRun, studioConnections } from './studio';
import { STUDIO_INFO, STUDIO_TYPES, normalizeStudioJob, studioNeeds } from '../shared/studio';
import { addMemory, deleteMemory, listMemory, seedMemory, updateMemory, type MemScope } from './memory';
import { deleteSkill, fromSkillMd, getSkill, listSkills, saveSkill, seedSkills, toSkillMd, type Skill } from './skills';
import { connectorStatus, executeExternalAction } from './connectors';
import { PRICES, PRICING_SOURCE_DATE } from './pricing';
import { auth, authStartupProblem, guard, login, logout, me, userOf } from './auth';

{
  const problem = authStartupProblem();
  if (problem) { console.error(`\n  [시작할 수 없습니다] ${problem}\n`); process.exit(1); }
}

seedMemory();
seedSkills();

const app = express();
if (auth.required) {
  // online mode: behind the host's HTTPS proxy; the pages must not be framed, cached by proxies or indexed
  app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Robots-Tag', 'noindex');
    next();
  });
}
app.use(express.json({ limit: '1mb' }));

// ───────────────────────────── login (only when ADMIN_PASSWORD is set — see server/auth.ts)
app.get('/api/auth/me', me);
app.post('/api/auth/login', login);
app.post('/api/auth/logout', logout);
app.use(guard);

// ───────────────────────────── SSE event stream
const clients = new Set<Response>();
function broadcast(e: OfficeEvent) {
  const data = `data: ${JSON.stringify(e)}\n\n`;
  for (const c of clients) c.write(data);
}
app.get('/api/stream', (req, res) => {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
  res.write(`event: hello\ndata: ${JSON.stringify({ at: nowIso() })}\n\n`);
  clients.add(res);
  const ka = setInterval(() => res.write(': keep-alive\n\n'), 20000);
  req.on('close', () => { clearInterval(ka); clients.delete(res); });
});

// ───────────────────────────── runs
const active = new Map<string, LiveRun>();
const currentLive = () => [...active.values()].find((r) => !r.isFinished) ?? null;

app.get('/api/health', (req, res) => {
  const user = userOf(req);
  // not logged in (online mode): say only that the server is up
  if (!user) return void res.json({ ok: true, authRequired: true });
  res.json({
    ok: true,
    auth: { required: auth.required, user, memberCanLive: auth.memberCanLive },
    liveAvailable: config.hasAnthropicKey && (user.role === 'admin' || auth.memberCanLive),
    endpointIsMock: endpointIsMock(),
    models: config.models,
    effort: config.effort,
    budgets: config.budgets,
    limits: { maxSubtasks: config.maxSubtasks, maxParallel: config.maxParallel, maxMeetingsPerRun: config.maxMeetingsPerRun, maxRevisionsPerRun: config.maxRevisionsPerRun, maxTokens: config.maxTokens },
    webSearch: config.enableWebSearch,
    activeRun: currentLive()?.id ?? null,
    agentNames: agentNames(),
  });
});

// ───────────────────────── AI employee display names (IDs never change)
try { applyAgentNames(JSON.parse(getSetting('agent_names') ?? '{}')); } catch { /* unreadable setting → default names */ }

app.get('/api/agent-names', (_req, res) => res.json({ names: agentNames() }));

app.put('/api/agents/:id/name', (req, res) => {
  const id = String(req.params.id).toUpperCase() as AgentId;
  if (!AGENT_IDS.includes(id)) return res.status(404).json({ error: '없는 직원입니다.' });
  const problem = agentNameProblem(id, req.body?.name);
  if (problem) return res.status(400).json({ error: problem });
  const before = AGENTS[id].name;
  const name = setAgentName(id, req.body?.name);
  setSetting('agent_names', JSON.stringify(agentNames()));
  if (name !== before) audit('CEO', 'agent.rename', id, `${before} → ${name}`);
  res.json({ id, name, requested: cleanAgentName(req.body?.name), names: agentNames() });
});

app.get('/api/agents', (_req, res) => {
  res.json(AGENT_IDS.map((id) => {
    const a = AGENTS[id];
    return { id, name: a.name, titleKo: a.titleKo, titleEn: a.titleEn, gender: a.gender, duties: a.duties, concepts: a.concepts, tools: a.tools, memoryScopes: a.memoryScopes, modelTier: a.modelTier, model: a.modelTier === 'heavy' ? config.models.heavy : config.models.standard, systemPrompt: a.systemPrompt };
  }));
});

app.get('/api/scenarios', (_req, res) => res.json(SCENARIOS.map((s) => ({ id: s.id, title: s.title, subtitle: s.subtitle, instruction: s.instruction, deliverables: s.deliverables }))));

app.post('/api/runs', (req, res) => {
  const { instruction, title, scenarioId } = req.body ?? {};
  if (!config.hasAnthropicKey) return res.status(400).json({ error: 'ANTHROPIC_API_KEY가 설정되지 않아 LIVE 모드를 실행할 수 없습니다. DEMO 모드를 사용하거나 .env를 설정하세요.' });
  if (typeof instruction !== 'string' || instruction.trim().length < 5) return res.status(400).json({ error: '업무 지시를 5자 이상 입력하세요.' });
  if (currentLive()) return res.status(409).json({ error: '이미 실행 중인 LIVE 업무가 있습니다. 완료 또는 중단 후 다시 시도하세요.' });
  const run = new LiveRun(instruction.trim().slice(0, 4000), String(title || instruction).slice(0, 80), scenarioId ?? null, broadcast);
  active.set(run.id, run);
  run.run().finally(() => setTimeout(() => active.delete(run.id), 60_000));
  res.json({ id: run.id });
});

// ───────────────────────────── 실무 스튜디오 (real work with outside services — see server/studio.ts)
/** What is connected and what each kind of job would do. No secrets, no external calls. */
app.get('/api/studio', (_req, res) => {
  res.json({
    connections: studioConnections(),
    endpointIsMock: endpointIsMock(),
    limits: { maxVideoCredits: config.studio.maxVideoCredits, videoModel: config.studio.videoModel, videoResolution: config.studio.videoResolution, perRunUsd: config.budgets.perRunUsd },
    types: STUDIO_TYPES.map((t) => ({ id: t, ...STUDIO_INFO[t] })),
  });
});
/** Creates the job. It only RECEIVES it: the first thing the run does is ask the 대표 for the 1차 승인. */
app.post('/api/studio/runs', (req, res) => {
  const n = normalizeStudioJob(req.body);
  if ('error' in n) return res.status(400).json({ error: n.error });
  const needs = studioNeeds(n.job, studioConnections());
  if (needs.missing.length) return res.status(400).json({ error: `아직 연결되지 않아 이 작업을 시작할 수 없습니다: ${needs.missing.join(' / ')}`, missing: needs.missing });
  if (currentLive()) return res.status(409).json({ error: '이미 실행 중인 LIVE 업무가 있습니다. 완료 또는 중단 후 다시 시도하세요.' });
  const run = new StudioRun(n.job, broadcast);
  active.set(run.id, run);
  run.run().finally(() => setTimeout(() => active.delete(run.id), 60_000));
  res.json({ id: run.id, skipped: needs.skipped });
});

app.post('/api/runs/:id/control', (req, res) => {
  const run = active.get(req.params.id);
  if (!run) return res.status(404).json({ error: '실행 중인 업무를 찾을 수 없습니다.' });
  const { action } = req.body ?? {};
  if (action === 'speed') {
    // 화면 속도: shortens only the pauses that give the 3D staff time to walk; API calls are not affected
    const v = Number(req.body?.value);
    if (!Number.isFinite(v) || v < 0.5 || v > 4) return res.status(400).json({ error: '속도는 0.5~4 사이의 숫자입니다.' });
    return res.json({ ok: true, speed: run.setSpeed(v) });
  }
  audit('CEO', `run.${action}`, run.id);
  if (action === 'pause') run.pause();
  else if (action === 'resume') run.resume();
  else if (action === 'stop') run.stop();
  else return res.status(400).json({ error: 'action은 pause/resume/stop/speed 중 하나입니다. (LIVE 모드는 실제 API 작업이므로 단계 실행을 지원하지 않습니다)' });
  res.json({ ok: true, paused: run.paused });
});

app.post('/api/runs/:id/directive', (req, res) => {
  const run = active.get(req.params.id);
  if (!run || run.isFinished) return res.status(404).json({ error: '진행 중인 업무가 아닙니다.' });
  const { agent, text } = req.body ?? {};
  if (typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: '지시 내용을 입력하세요.' });
  run.addDirective(AGENT_IDS.includes(agent) ? agent : null, text.trim());
  audit('CEO', 'run.directive', run.id, `${AGENT_IDS.includes(agent) ? agent : 'ALL'}: ${text.trim().slice(0, 300)}`);
  res.json({ ok: true });
});

app.post('/api/runs/:id/reassign', (req, res) => {
  const run = active.get(req.params.id);
  const { subtaskId, agent } = req.body ?? {};
  if (!run || !AGENT_IDS.includes(agent)) return res.status(400).json({ error: '잘못된 요청' });
  const ok = run.reassignSubtask(subtaskId, agent as AgentId);
  if (ok) audit('CEO', 'run.reassign', run.id, `${subtaskId} → ${agent}`);
  res.status(ok ? 200 : 409).json(ok ? { ok } : { error: '이미 시작되었거나 없는 하위 업무입니다.' });
});

app.get('/api/runs', (_req, res) => {
  res.json(db.prepare('SELECT id, title, instruction, mode, status, scenario_id, started_at, finished_at, total_cost, input_tokens, output_tokens, endpoint_is_mock, models FROM runs ORDER BY started_at DESC LIMIT 100').all());
});
app.get('/api/runs/:id', (req, res) => {
  const r = db.prepare('SELECT * FROM runs WHERE id = ?').get(req.params.id);
  if (!r) return res.status(404).json({ error: 'not found' });
  res.json(r);
});
app.get('/api/runs/:id/events', (req, res) => {
  const rows = db.prepare('SELECT json FROM events WHERE run_id = ? ORDER BY seq').all(req.params.id) as { json: string }[];
  res.json(rows.map((r) => JSON.parse(r.json)));
});

// ───────────────────────────── approvals
app.get('/api/approvals', (_req, res) => res.json(db.prepare('SELECT * FROM approvals ORDER BY created_at DESC LIMIT 100').all()));
app.post('/api/approvals/:id', async (req, res) => {
  const { approved, comment } = req.body ?? {};
  const row = db.prepare('SELECT * FROM approvals WHERE id = ?').get(req.params.id) as Record<string, string> | undefined;
  if (!row) return res.status(404).json({ error: '승인 요청을 찾을 수 없습니다.' });
  if (row.status !== 'pending') return res.status(409).json({ error: '이미 처리된 승인 요청입니다.' });
  if (row.kind === 'external_action') {
    db.prepare('UPDATE approvals SET status = ?, resolved_at = ?, comment = ? WHERE id = ?').run(approved ? 'approved' : 'rejected', nowIso(), String(comment ?? ''), row.id);
    audit('CEO', `approval.${approved ? 'approve' : 'reject'}`, row.id, row.title);
    if (!approved) return res.json({ ok: true });
    try { const r = await executeExternalAction(JSON.parse(row.payload).kind, JSON.parse(row.payload), 'CEO'); return res.json({ ok: true, result: r }); }
    catch (e) { return res.status(502).json({ error: (e as Error).message }); }
  }
  const run = active.get(row.run_id);
  if (!run) return res.status(410).json({ error: '해당 실행이 더 이상 활성 상태가 아닙니다(서버 재시작 등).' });
  run.resolveApproval(row.id, { approved: !!approved, comment: String(comment ?? '').slice(0, 1000) });
  res.json({ ok: true });
});

/** Request an external action (always creates a pending approval first). */
app.post('/api/external-actions', (req, res) => {
  const { kind, title, payload, runId } = req.body ?? {};
  if (!['n8n_create_workflow', 'notion_publish', 'webhook_post'].includes(kind)) return res.status(400).json({ error: '지원하지 않는 외부 작업' });
  let body: Record<string, unknown> = { ...(payload ?? {}) };
  if (kind === 'n8n_create_workflow') {
    // permission: only a workflow designed by CODE may be registered; the server extracts it from the stored artifact itself
    const a = readArtifact(String(payload?.artifact_id ?? '')) as { agent_id: string; content: string } | null;
    if (!a || a.agent_id !== 'CODE') return res.status(403).json({ error: 'n8n 워크플로 등록은 CODE(기술팀장)의 결과물로만 요청할 수 있습니다.' });
    const m = a.content.match(/```json\s*([\s\S]*?)```/);
    let wf: { nodes?: unknown; connections?: unknown } | null = null;
    try { wf = m ? JSON.parse(m[1]) : null; } catch { wf = null; }
    if (!wf || !Array.isArray(wf.nodes) || typeof wf.connections !== 'object' || wf.connections === null) return res.status(400).json({ error: '이 결과물에는 유효한 n8n 워크플로 JSON(nodes, connections)이 없습니다.' });
    body = { artifact_id: payload.artifact_id, workflow: wf };
  }
  const id = `apr_ext_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  db.prepare('INSERT INTO approvals (id, run_id, kind, title, detail, status, created_at, payload) VALUES (?,?,?,?,?,?,?,?)').run(id, runId ?? '', 'external_action', String(title ?? kind), `외부 작업: ${kind}`, 'pending', nowIso(), JSON.stringify({ ...body, kind }));
  audit('CEO', 'external.requested', kind, String(title ?? ''));
  res.json({ approvalId: id });
});

// ───────────────────────────── artifacts
app.get('/api/artifacts', (req, res) => {
  const runId = req.query.run as string | undefined;
  const rows = runId
    ? db.prepare('SELECT id, run_id, agent_id, subtask_id, title, kind, version, created_at, mode FROM artifacts WHERE run_id = ? ORDER BY created_at').all(runId)
    : db.prepare('SELECT id, run_id, agent_id, subtask_id, title, kind, version, created_at, mode FROM artifacts ORDER BY created_at DESC LIMIT 300').all();
  res.json(rows);
});
app.get('/api/artifacts/:id', (req, res) => {
  const a = readArtifact(req.params.id);
  if (!a) return res.status(404).json({ error: 'not found' });
  const { path: _p, ...rest } = a as Record<string, unknown>;
  res.json(rest);
});
app.get('/api/artifacts/:id/download', (req, res) => {
  const a = readArtifact(req.params.id) as Record<string, string> | null;
  if (!a) return res.status(404).end();
  res.setHeader('content-type', 'text/markdown; charset=utf-8');
  res.setHeader('content-disposition', `attachment; filename="${encodeURIComponent(a.title)}.md"`);
  res.send(a.content);
});

// ───────────────────────────── memory
app.get('/api/memory', (req, res) => res.json(listMemory({ scope: req.query.scope as string, agent_id: req.query.agent as string, project_id: req.query.project as string })));
app.post('/api/memory', (req, res) => {
  const { scope, agent_id, project_id, kind, content } = req.body ?? {};
  if (!['company', 'agent', 'ceo_pref', 'project'].includes(scope) || !content) return res.status(400).json({ error: 'scope와 content가 필요합니다.' });
  res.json({ id: addMemory({ scope: scope as MemScope, agent_id, project_id, kind: kind || 'note', content: String(content), source: 'CEO' }) });
});
app.put('/api/memory/:id', (req, res) => { updateMemory(req.params.id, String(req.body?.content ?? '')); audit('CEO', 'memory.update', req.params.id); res.json({ ok: true }); });
app.delete('/api/memory/:id', (req, res) => { deleteMemory(req.params.id); audit('CEO', 'memory.delete', req.params.id); res.json({ ok: true }); });

// ───────────────────────────── skills
app.get('/api/skills', (_req, res) => res.json(listSkills()));
app.post('/api/skills', (req, res) => {
  try { const s = saveSkill(req.body as Skill, String(req.body?.note ?? '대표 수정')); audit('CEO', 'skill.save', s.name); res.json(s); }
  catch (e) { res.status(400).json({ error: (e as Error).message }); }
});
app.delete('/api/skills/:id', (req, res) => { deleteSkill(req.params.id); audit('CEO', 'skill.delete', req.params.id); res.json({ ok: true }); });
app.get('/api/skills/:id/export', (req, res) => {
  const s = getSkill(req.params.id);
  if (!s) return res.status(404).end();
  res.setHeader('content-type', 'text/markdown; charset=utf-8');
  res.setHeader('content-disposition', `attachment; filename="${s.name}-SKILL.md"`);
  res.send(toSkillMd(s));
});
app.post('/api/skills/import', express.text({ type: '*/*', limit: '200kb' }), (req, res) => {
  try {
    const md = typeof req.body === 'string' ? req.body : String(req.body?.markdown ?? '');
    const s = saveSkill({ ...fromSkillMd(md), id: '', version: 0, history: [] }, '가져오기(SKILL.md)');
    audit('CEO', 'skill.import', s.name);
    res.json(s);
  } catch (e) { res.status(400).json({ error: (e as Error).message }); }
});
/** Convert a completed + approved run into a skill (CEO action). */
app.post('/api/skills/from-run/:runId', (req, res) => {
  const run = db.prepare('SELECT * FROM runs WHERE id = ?').get(req.params.runId) as Record<string, string> | undefined;
  if (!run || run.status !== 'completed') return res.status(400).json({ error: '대표 승인으로 완료된 실행만 스킬로 전환할 수 있습니다.' });
  const plan = JSON.parse(run.plan_json || '{}');
  const name = String(req.body?.name || `run-${run.id.slice(-6)}`);
  const s = saveSkill({
    id: '', version: 0, history: [], name, title: String(req.body?.title || run.title),
    description: `${run.title} 유형의 업무를 같은 절차로 수행한다. (실행 ${run.id}에서 전환)`,
    purpose: plan.goal ?? run.title, inputs: ['업무 지시'],
    procedure: (plan.subtasks ?? []).map((s: { agent: string; title: string }) => `${s.agent}: ${s.title}`).concat(['CHECK: 품질 검증', 'ATLAS: 통합 및 대표 승인']),
    tools: ['artifact_store'], output_format: '최종 보고서 + 결과물', quality_criteria: ['CHECK 검증 통과', '대표 승인'],
    permissions: [...new Set((plan.subtasks ?? []).map((s: { agent: AgentId }) => s.agent))] as AgentId[],
  }, `실행 ${run.id}에서 전환`);
  audit('CEO', 'skill.from_run', s.name, run.id);
  res.json(s);
});

// ───────────────────────────── costs & connectors & audit
app.get('/api/costs', (_req, res) => {
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const month = new Date(day.getFullYear(), day.getMonth(), 1);
  const sum = (since: string, mock: number) => db.prepare('SELECT COALESCE(SUM(cost),0) c, COALESCE(SUM(input_tokens+cache_read+cache_write),0) i, COALESCE(SUM(output_tokens),0) o, COUNT(*) n, COALESCE(SUM(cached_result),0) cached, COALESCE(SUM(web_searches),0) w FROM usage WHERE ts >= ? AND endpoint_is_mock = ?').get(since, mock);
  res.json({
    pricingSourceDate: PRICING_SOURCE_DATE, prices: PRICES, budgets: config.budgets,
    today: sum(day.toISOString(), 0), month: sum(month.toISOString(), 0), mockToday: sum(day.toISOString(), 1),
    byRun: db.prepare('SELECT id, title, started_at, total_cost, input_tokens, output_tokens, endpoint_is_mock, status FROM runs ORDER BY started_at DESC LIMIT 30').all(),
    byAgent: db.prepare('SELECT agent_id, model, COALESCE(SUM(cost),0) cost, SUM(input_tokens+cache_read+cache_write) input, SUM(output_tokens) output, COUNT(*) calls FROM usage WHERE endpoint_is_mock = 0 GROUP BY agent_id, model').all(),
  });
});
app.get('/api/connectors', async (req, res) => res.json(await connectorStatus(req.query.refresh === '1')));
app.get('/api/audit', (_req, res) => res.json(db.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT 200').all()));

// ───────────────────────────── static (production)
const dist = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/api\/).*/, (_req: Request, res: Response) => res.sendFile(path.join(dist, 'index.html')));
}

app.listen(config.port, () => {
  console.log(`\n  AI DIGITAL OFFICE server  →  http://localhost:${config.port}`);
  console.log(`  LIVE mode: ${config.hasAnthropicKey ? `available (${endpointIsMock() ? 'MOCK endpoint ' + config.anthropicBaseUrl : 'Anthropic API'})` : 'unavailable (no ANTHROPIC_API_KEY) — DEMO mode works offline'}`);
  console.log(`  models: heavy=${config.models.heavy}  standard=${config.models.standard}`);
  console.log(`  login: ${auth.required ? `required (대표 비밀번호${auth.memberLogin ? ' + 회원 코드' : ', 회원 로그인 꺼짐'}${auth.memberCanLive ? ', 회원 LIVE 허용' : ''})` : 'off — 이 PC 전용 (온라인 공개 시 ADMIN_PASSWORD 필수)'}\n`);
});
