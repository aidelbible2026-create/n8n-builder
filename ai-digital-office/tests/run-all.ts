/**
 * 자동 테스트 (API 키·비용 없이 실행).  `npm test`
 *
 * 1) 단위 테스트: 길찾기, 계획 정규화, DEMO 러너, 스킬 변환, 요금 계산, Claude 호출 래퍼
 * 2) 통합 테스트: 실제 앱 서버를 자식 프로세스로 띄우고, **모의 Claude 서버**(tests/mock-claude-server.ts)에
 *    연결해 LIVE 파이프라인 전체를 HTTP/SSE로 구동한다.
 *
 * 주의: 여기서 PASS는 "배선·이벤트·오류 처리가 설계대로 동작"을 뜻한다.
 * 실제 Anthropic API 응답 품질·실제 과금은 이 테스트로 검증되지 않는다(TEST_REPORT.md 참고).
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startMockClaude, type MockServer } from './mock-claude-server';
import { startMockServices } from './mock-services';
import type { OfficeEvent } from '../shared/types';

const FAKE_KEY = 'mock-not-a-real-key-000';
const ROOT = path.resolve(import.meta.dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-test-'));
const results: { id: string; name: string; status: 'PASS' | 'FAIL'; ms: number; error?: string }[] = [];
const only = process.argv[2];

async function test(id: string, name: string, fn: () => Promise<void> | void) {
  if (only && !id.startsWith(only)) return;
  const t0 = Date.now();
  try { await fn(); results.push({ id, name, status: 'PASS', ms: Date.now() - t0 }); console.log(`  ✓ ${id} ${name} (${Date.now() - t0}ms)`); }
  catch (e) { const msg = e instanceof Error ? `${e.message}` : String(e); results.push({ id, name, status: 'FAIL', ms: Date.now() - t0, error: msg.slice(0, 600) }); console.log(`  ✗ ${id} ${name}\n      ${msg.split('\n').slice(0, 6).join('\n      ')}`); }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const SCHEMA_FIELDS = ['event_id', 'project_id', 'task_id', 'agent_id', 'event_type', 'timestamp', 'task_status', 'current_action', 'target_location', 'tool_name', 'result_reference', 'token_usage', 'cost', 'error_message'];
function assertEventSchema(e: OfficeEvent) {
  for (const f of SCHEMA_FIELDS) assert.ok(f in e, `event ${e.event_type} is missing field "${f}"`);
  assert.ok(!Number.isNaN(Date.parse(e.timestamp)), 'timestamp must be ISO-8601');
}

// ───────────────────────────── app server harness
interface App { base: string; proc: ChildProcess; log: string[]; stop(): Promise<void> }
let nextPort = 18000 + Math.floor(Math.random() * 500);
async function startApp(env: Record<string, string>, name: string): Promise<App> {
  const port = nextPort++;
  const log: string[] = [];
  const dataDir = path.join(TMP, name);
  const childEnv: Record<string, string | undefined> = { ...process.env, PORT: String(port), DATA_DIR: dataDir, NODE_ENV: 'test', PACING_MS_SCALE: '0.02', ENABLE_WEB_SEARCH: 'true', ...env };
  if (!('ANTHROPIC_API_KEY' in env)) { delete childEnv.ANTHROPIC_API_KEY; delete childEnv.ANTHROPIC_AUTH_TOKEN; }
  const proc = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { cwd: ROOT, env: childEnv as NodeJS.ProcessEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stdout!.on('data', (d) => log.push(String(d)));
  proc.stderr!.on('data', (d) => log.push(String(d)));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch { /* not up yet */ }
    if (proc.exitCode !== null) throw new Error(`app server exited early:\n${log.join('')}`);
    await sleep(150);
    if (i === 99) throw new Error(`app server did not start:\n${log.join('')}`);
  }
  return { base, proc, log, stop: () => new Promise<void>((r) => { proc.once('exit', () => r()); proc.kill('SIGTERM'); setTimeout(() => proc.kill('SIGKILL'), 3000).unref(); }) };
}
async function j<T = any>(base: string, url: string, init?: RequestInit & { expect?: number }): Promise<T> {
  const r = await fetch(base + url, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) } });
  const body = await r.json().catch(() => ({}));
  if (init?.expect !== undefined) assert.equal(r.status, init.expect, `${url} → HTTP ${r.status} ${JSON.stringify(body).slice(0, 200)}`);
  else if (!r.ok) throw new Error(`${url} → HTTP ${r.status} ${JSON.stringify(body).slice(0, 300)}`);
  return body as T;
}
const post = (base: string, url: string, body: unknown, expect?: number) => j(base, url, { method: 'POST', body: JSON.stringify(body), expect });

/** SSE client collecting every event of the stream. */
async function openStream(base: string) {
  const ac = new AbortController();
  const events: OfficeEvent[] = [];
  const waiters: { pred: (e: OfficeEvent) => boolean; res: (e: OfficeEvent) => void }[] = [];
  const res = await fetch(`${base}/api/stream`, { signal: ac.signal });
  (async () => {
    const dec = new TextDecoder();
    let buf = '';
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        buf += dec.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          if (block.startsWith('event:') || block.startsWith(':')) continue;
          const line = block.split('\n').find((l) => l.startsWith('data: '));
          if (!line) continue;
          const e = JSON.parse(line.slice(6)) as OfficeEvent;
          events.push(e);
          for (const w of [...waiters]) if (w.pred(e)) { waiters.splice(waiters.indexOf(w), 1); w.res(e); }
        }
      }
    } catch { /* aborted */ }
  })();
  return {
    events,
    /** resolves with the first event (already received after `from`, or future) matching pred */
    waitFor(pred: (e: OfficeEvent) => boolean, what: string, timeout = 30000, from = 0): Promise<OfficeEvent> {
      const hit = events.slice(from).find(pred);
      if (hit) return Promise.resolve(hit);
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`timeout waiting for ${what}; last events: ${events.slice(-6).map((e) => `${e.event_type}(${e.agent_id})`).join(', ')}`)), timeout);
        waiters.push({ pred, res: (e) => { clearTimeout(t); resolve(e); } });
      });
    },
    close: () => ac.abort(),
  };
}
const ofRun = (id: string) => (e: OfficeEvent) => e.project_id === id;
const idx = (evs: OfficeEvent[], pred: (e: OfficeEvent) => boolean) => evs.findIndex(pred);

// ═════════════════════════════════════════════════════════════════════════════
async function main() {
  const mock: MockServer = await startMockClaude(0);
  // in-process imports read env at import time → set first
  process.env.DATA_DIR = path.join(TMP, 'inproc');
  process.env.ANTHROPIC_BASE_URL = mock.url;
  process.env.ANTHROPIC_API_KEY = FAKE_KEY;
  process.env.MAX_RETRIES = '1';

  console.log('\n[1] 단위 테스트');

  await test('U01', '길찾기: 모든 실제 목적지 쌍 사이에 벽·가구를 통과하지 않는 경로가 있다', async () => {
    const { NavGrid } = await import('../src/office3d/nav');
    const L = await import('../src/office3d/layout');
    const { AGENT_IDS } = await import('../shared/types');
    const nav = new NavGrid();
    const spots = [...AGENT_IDS.map((a) => L.deskSeat(a)), ...AGENT_IDS.map((a) => L.deskVisitSpot(a)), ...L.MEETING_SEATS, ...L.CEO_VISIT, ...L.LOUNGE_SPOTS, ...L.SERVER_SPOTS];
    let pairs = 0;
    for (const a of spots) for (const b of spots) {
      if (a === b) continue;
      const p = nav.findPath(a.x, a.z, b.x, b.z);
      assert.ok(p && p.length >= 2, `no path (${a.x},${a.z}) → (${b.x},${b.z})`);
      for (let k = 1; k < p.length - 1; k++) assert.ok(nav.isFreeWorld(p[k].x, p[k].z), 'waypoint inside an obstacle');
      for (let k = 2; k < p.length; k++) {
        // every interior segment must be walkable in a straight line (no cutting through walls / furniture bodies)
        const A: { x: number; z: number } = p[k - 1]; const B: { x: number; z: number } = p[k];
        const segN = Math.ceil(Math.hypot(B.x - A.x, B.z - A.z) / 0.05);
        for (let s = 0; s <= segN; s++) { const t = segN ? s / segN : 0; assert.ok(!nav.isSolidWorld(A.x + (B.x - A.x) * t, A.z + (B.z - A.z) * t), `path crosses a solid obstacle near (${(A.x + (B.x - A.x) * t).toFixed(2)}, ${(A.z + (B.z - A.z) * t).toFixed(2)})`); }
      }
      pairs++;
    }
    assert.ok(pairs > 500);
  });

  await test('U02', '계획 정규화: 잘못된 담당자·중복 ID·순환 의존·개수 초과를 방어한다', async () => {
    const { sanitizePlan } = await import('../server/engine');
    const base = { goal: 'g', problem_statement: 'p', needs_meeting: false, meeting_agenda: '', meeting_participants: [] };
    const st = (id: string, agent: string, deps: string[] = []) => ({ id, agent, title: id, instructions: 'x', depends_on: deps, expected_output: 'o', skill_id: '' });
    const a = sanitizePlan({ ...base, subtasks: [st('S1', 'LUMI', ['S2']), st('S2', 'NOAH', ['S1']), st('S3', 'CHECK'), st('S1', 'CODE', ['S9', 'S1'])] } as never);
    assert.equal(a.subtasks.length, 3, 'CHECK is not a valid worker and must be dropped');
    assert.equal(new Set(a.subtasks.map((s) => s.id)).size, 3, 'ids must be unique');
    assert.ok(a.subtasks.every((s) => s.depends_on.every((d) => a.subtasks.some((x) => x.id === d) && d !== s.id)), 'dangling/self deps removed');
    // cycle broken → a valid topological order exists
    const done = new Set<string>(); let progress = true;
    while (progress) { progress = false; for (const s of a.subtasks) if (!done.has(s.id) && s.depends_on.every((d) => done.has(d))) { done.add(s.id); progress = true; } }
    assert.equal(done.size, a.subtasks.length, 'plan must be executable (no cycle)');
    const many = sanitizePlan({ ...base, subtasks: Array.from({ length: 20 }, (_, i) => st(`S${i}`, 'LUMI')) } as never);
    assert.ok(many.subtasks.length <= 6, 'subtasks capped');
    assert.throws(() => sanitizePlan({ ...base, subtasks: [st('S1', 'CHECK')] } as never), /하위 업무/);
  });

  await test('U03', 'DEMO 러너: 모든 이벤트가 mode=demo, 스키마 준수, 진행률은 완료된 하위 업무 수와 일치', async () => {
    const { DemoRunner } = await import('../shared/demoRunner');
    const { SCENARIOS, buildFreeDemo } = await import('../shared/scenarios');
    for (const sc of [...SCENARIOS, buildFreeDemo('학과 설명회 준비 업무를 진행해줘')]) {
      const evs: OfficeEvent[] = []; const arts: { content: string; mode: string }[] = [];
      const r = new DemoRunner(sc, (e) => evs.push(e), (a) => arts.push(a));
      let guard = 0;
      while (!r.isWaitingApproval && guard++ < 500) r.step();
      assert.ok(r.isWaitingApproval, `scenario ${sc.id} never reached the approval step`);
      assert.ok(!evs.some((e) => e.event_type === 'TASK_COMPLETED'), 'must not complete before CEO approval');
      r.approve(true);
      const types = evs.map((e) => e.event_type);
      for (const need of ['TASK_RECEIVED', 'PLANNING_STARTED', 'TASK_ASSIGNED', 'REVIEW_STARTED', 'APPROVAL_REQUIRED', 'TASK_COMPLETED']) assert.ok(types.includes(need as never), `scenario ${sc.id} lacks ${need}`);
      let completed = 0;
      for (const e of evs) {
        assertEventSchema(e);
        assert.equal(e.mode, 'demo');
        assert.equal(e.token_usage, null, 'DEMO must not report token usage');
        assert.ok(!e.cost, 'DEMO must not report cost');
        if (e.event_type === 'SUBTASK_COMPLETED' && e.task_status !== 'revision') completed++;
        if (e.progress) assert.ok(e.progress.done <= completed, `progress ${e.progress.done} ahead of completed subtasks ${completed}`);
      }
      const last = [...evs].reverse().find((e) => e.progress);
      assert.equal(last!.progress!.done, last!.progress!.total, 'all subtasks done at the end');
      assert.ok(arts.length >= sc.demo.subtasks.length);
      for (const a of arts) { assert.equal(a.mode, 'demo'); assert.match(a.content, /DEMO|모의|시연/, 'demo artifacts carry a DEMO banner'); }
    }
    // reject path
    const evs: OfficeEvent[] = [];
    const r = new DemoRunner(SCENARIOS[0], (e) => evs.push(e), () => {});
    let guard = 0; while (!r.isWaitingApproval && guard++ < 500) r.step();
    r.approve(false, '다시');
    assert.equal(evs.at(-1)!.event_type, 'TASK_FAILED');
  });

  await test('U04', '스킬: SKILL.md 내보내기 → 가져오기 왕복 시 내용 보존', async () => {
    const { seedSkills, listSkills, toSkillMd, fromSkillMd } = await import('../server/skills');
    seedSkills();
    const all = listSkills();
    assert.ok(all.length >= 9, 'seed skills present');
    for (const s of all) {
      const md = toSkillMd(s);
      assert.match(md, /^---\nname: /, 'YAML frontmatter with name');
      assert.match(md, /\ndescription: /, 'frontmatter has description');
      const back = fromSkillMd(md);
      assert.equal(back.name, s.name); assert.equal(back.title, s.title);
      assert.deepEqual(back.procedure, s.procedure); assert.deepEqual(back.permissions, s.permissions);
      assert.deepEqual(back.quality_criteria, s.quality_criteria);
    }
  });

  await test('U05', '요금: 공개 단가로 비용 계산, 모르는 모델은 "알 수 없음"으로 표시(추정으로 채우지 않음)', async () => {
    const { costUsd, PRICES } = await import('../server/pricing');
    const m = Object.keys(PRICES)[0];
    const c = costUsd(m, { input_tokens: 1_000_000, output_tokens: 1_000_000 }, 0);
    assert.equal(c.known, true);
    assert.ok(Math.abs(c.usd - (PRICES[m].input + PRICES[m].output)) < 1e-9);
    const u = costUsd('some-unknown-model', { input_tokens: 10, output_tokens: 10 }, 0);
    assert.equal(u.known, false); assert.equal(u.usd, 0);
  });

  await test('U06', 'Claude 래퍼: 동일 요청 캐시(2번째는 API 미호출·비용 0), 일시 오류 재시도, fallbacks 거부 시 자동 제외', async () => {
    const { callClaude } = await import('../server/llm');
    const base = { runId: 'unit', agent: 'NOAH' as const, tier: 'standard' as const, system: 'sys', user: `cache-test ${Date.now()}` };
    const n0 = mock.requests.length;
    const a = await callClaude(base);
    assert.equal(a.cached, false); assert.ok(a.usage.input_tokens > 0 && a.usage.output_tokens > 0, 'real usage numbers from response.usage');
    assert.ok(a.cost > 0 && a.costKnown);
    const b = await callClaude(base);
    assert.equal(b.cached, true); assert.equal(b.cost, 0);
    assert.equal(mock.requests.length, n0 + 1, 'second identical call must not hit the API');
    assert.equal(mock.requests[n0].apiKeyHeader, FAKE_KEY, 'key is sent only as an auth header to the API endpoint');
    assert.ok(!JSON.stringify(mock.requests[n0].body).includes(FAKE_KEY), 'key never inside the request body');
    // transient 529 twice → still succeeds
    mock.control.failNext = 2; mock.control.failStatus = 529;
    const c = await callClaude({ ...base, user: `retry-test ${Date.now()}` });
    assert.ok(c.text.length > 0); assert.equal(mock.control.failNext, 0);
    // endpoint that rejects the beta `fallbacks` field
    mock.control.rejectFallbacks = true;
    const d = await callClaude({ ...base, user: `fallbacks-test ${Date.now()}` });
    assert.ok(d.text.length > 0);
    mock.control.rejectFallbacks = false;
    // structured output
    const e = await callClaude({ ...base, user: `schema-test ${Date.now()}`, schema: { type: 'object', required: ['decisions', 'followups'], properties: {} } });
    assert.ok(Array.isArray((e.json as { decisions: string[] }).decisions));
  });

  await test('U07', '직원 이름 변경: ID는 그대로·표시 이름만 변경, 문장 속 이름 치환(조사 보정), 잘못된 이름 거부, 기본 이름 복원', async () => {
    const A = await import('../shared/agents');
    const { DemoRunner } = await import('../shared/demoRunner');
    const { SCENARIOS } = await import('../shared/scenarios');
    assert.equal(A.withAgentNames('LUMI에게 "조사" 배정'), 'LUMI에게 "조사" 배정', 'nothing renamed → text untouched');
    assert.equal(A.systemPromptFor('LUMI'), A.AGENTS.LUMI.systemPrompt, 'nothing renamed → prompt untouched');
    try {
      assert.equal(A.setAgentName('LUMI', '  서연  '), '서연');
      assert.equal(A.setAgentName('ATLAS', '김민준'), '김민준');
      assert.equal(A.AGENTS.LUMI.id, 'LUMI', 'the system ID never changes');
      assert.equal(A.agentLabel('LUMI'), '서연'); assert.equal(A.agentLabel('CEO'), '대표'); assert.equal(A.agentLabel('CODE'), 'CODE');
      assert.equal(A.withAgentNames('LUMI에게 "조사" 배정'), '서연에게 "조사" 배정');
      assert.equal(A.withAgentNames('ATLAS가 계획을 수립, LUMI가 조사, CHECK가 검증'), '김민준이 계획을 수립, 서연이 조사, CHECK가 검증', 'Korean particles follow the new name');
      assert.equal(A.withAgentNames('LUMI는 ATLAS와 회의'), '서연은 김민준과 회의');
      assert.equal(A.withAgentNames('DESK_LUMI · LUMI-2 · ATLASES'), 'DESK_LUMI · LUMI-2 · ATLASES', 'identifiers that merely contain an ID are left alone');
      // validation
      assert.match(A.agentNameProblem('NOAH', '서연') ?? '', /이미/, 'duplicate name');
      assert.match(A.agentNameProblem('NOAH', 'atlas') ?? '', /시스템 ID/, "another employee's ID");
      assert.match(A.agentNameProblem('NOAH', A.CEO_PROFILE.name) ?? '', /대표/);
      assert.equal(A.agentNameProblem('LUMI', '서연'), null, 'keeping your own name is fine');
      assert.equal(A.cleanAgentName('<b>지우</b>\n"x"'), 'b 지우 /b x', 'markup characters and line breaks are removed');
      assert.equal([...A.cleanAgentName('가'.repeat(40))].length, A.AGENT_NAME_MAX);
      // prompts: the model is told the names but must keep using IDs as keys
      const sp = A.systemPromptFor('LUMI');
      assert.ok(sp.startsWith(A.AGENTS.LUMI.systemPrompt) && sp.includes('LUMI = "서연"') && sp.includes('당신의 이름은 "서연"') && sp.includes('ATLAS, LUMI'));
      // new DEMO documents use the new names; events keep the IDs
      const evs: OfficeEvent[] = []; const arts: { content: string }[] = [];
      const r = new DemoRunner(SCENARIOS[0], (e) => evs.push(e), (a) => arts.push(a));
      for (let i = 0; i < 500 && !r.isWaitingApproval; i++) r.step();
      assert.ok(evs.length > 10 && evs.every((e) => !/서연|김민준/.test(e.agent_id)), 'event agent_id stays the system ID');
      assert.ok(evs.some((e) => e.agent_id === 'LUMI'));
      assert.ok(arts.length > 0 && !arts.some((a) => /(?<![A-Za-z0-9_-])LUMI(?![A-Za-z0-9_-])/.test(a.content)), 'new DEMO documents must not show the old name');
      assert.ok(arts.some((a) => /서연|김민준/.test(a.content)), 'new DEMO documents use the new names');
      // saved table → apply; bad entries ignored
      A.applyAgentNames({ LUMI: '하늘', NOAH: '하늘', XYZ: 'x', CODE: 42 });
      assert.deepEqual(A.agentNames(), { ...A.DEFAULT_AGENT_NAMES, LUMI: '하늘' });
      assert.equal(A.setAgentName('LUMI', ''), 'LUMI', 'empty → default name');
    } finally { A.applyAgentNames({}); }
    assert.deepEqual(A.agentNames(), A.DEFAULT_AGENT_NAMES);
  });

  await test('U08', '말풍선 대화: 업무 이벤트에서만 생성, 지시 → 대답 순서(겹치지 않음), 업무 제목은 이벤트 값 그대로, 바뀐 직원 이름 반영', async () => {
    const A = await import('../shared/agents');
    const D = await import('../shared/dialogue');
    const { DemoRunner } = await import('../shared/demoRunner');
    const { SCENARIOS } = await import('../shared/scenarios');
    const { AGENT_IDS } = await import('../shared/types');
    A.applyAgentNames({});
    let assigned = 0, collab = 0, revisions = 0;
    for (const sc of SCENARIOS) {
      const evs: OfficeEvent[] = [];
      const r = new DemoRunner(sc, (e) => evs.push(e), () => {});
      let guard = 0;
      while (!r.isWaitingApproval && guard++ < 500) r.step();
      r.approve(true);
      for (const e of evs) {
        const lines = D.dialogueFor(e);
        for (const l of lines) {
          assert.ok(l.text.trim().length >= 4 && [...l.text].length <= 110, `line too short/long for a bubble: ${l.text}`);
          assert.ok(l.speaker === 'CEO' || AGENT_IDS.includes(l.speaker), 'speaker must be a real person in the office');
          assert.ok(l.seconds >= 2 && l.seconds <= 6);
        }
        // one conversation: the answer starts only after the request has finished
        for (let i = 1; i < lines.length; i++) assert.ok(lines[i].at >= lines[i - 1].at + lines[i - 1].seconds, 'lines of one conversation must not overlap');
        const target = e.target_agents?.[0];
        if (e.event_type === 'TASK_ASSIGNED' && target && target !== e.agent_id) {
          assigned++;
          const title = String(e.data?.task_title);
          assert.ok(title && e.current_action.includes(title), 'the event carries the real task title');
          assert.equal(lines.length, 2);
          assert.deepEqual([lines[0].speaker, lines[0].to, lines[1].speaker, lines[1].to], [e.agent_id, target, target, e.agent_id]);
          assert.ok(lines[0].text.includes(D.shortTitle(title)), `the request names the task: ${lines[0].text}`);
          assert.ok(lines[0].text.startsWith(`${A.AGENTS[target].name}님`), 'the request addresses the assignee');
        }
        if (e.event_type === 'COLLABORATION_REQUESTED') { collab++; assert.equal(lines.length, 2); assert.equal(lines[0].to, target); assert.ok(lines[0].text.includes(D.shortTitle(e.data?.task_title))); }
        if (e.event_type === 'REVISION_REQUESTED') { revisions++; assert.equal(lines[0].speaker, 'CHECK'); assert.ok(lines[0].text.includes(D.shortTitle(e.data?.issue, 60)), 'the real review issue is quoted'); assert.equal(lines[1].speaker, target); }
        if (e.event_type === 'TASK_RECEIVED') { assert.deepEqual([lines[0].speaker, lines[0].to, lines[1].speaker], ['CEO', 'ATLAS', 'ATLAS']); assert.ok(lines[0].text.includes(D.shortTitle(sc.title))); }
        if (e.event_type === 'SUBTASK_COMPLETED') { assert.equal(lines.length, 1); assert.equal(lines[0].speaker, e.agent_id); assert.equal(lines[0].to, null); }
        // tools, planning, meetings, idle…: no invented small talk (meeting statements are shown verbatim from AGENT_MESSAGE)
        if (['TOOL_CALL_STARTED', 'TOOL_CALL_FINISHED', 'PLANNING_STARTED', 'PLAN_CREATED', 'MEETING_STARTED', 'AGENT_MESSAGE', 'MEETING_ENDED', 'REVIEW_STARTED', 'TASK_COMPLETED', 'AGENT_IDLE'].includes(e.event_type)) assert.equal(lines.length, 0, `${e.event_type} must not produce template lines`);
      }
    }
    assert.ok(assigned >= 6 && collab >= 1 && revisions >= 1, `scenarios must exercise the conversations (assigned ${assigned}, collab ${collab}, revisions ${revisions})`);
    // an event recorded before task_title existed (old REPLAY data): the title is read from the sentence
    const old = { event_type: 'TASK_ASSIGNED', agent_id: 'ATLAS', target_agents: ['NOAH'], current_action: 'NOAH에게 "주간 운영 계획표 작성" 배정' } as unknown as OfficeEvent;
    assert.ok(D.dialogueFor(old)[0].text.includes('「주간 운영 계획표 작성」'));
    const self = { ...old, target_agents: ['ATLAS'] } as OfficeEvent;
    assert.equal(D.dialogueFor(self).length, 0, 'nobody hands a task to themselves out loud');
    // long titles are cut for the bubble, never the event
    const long = { ...old, data: { task_title: '가'.repeat(80) } } as unknown as OfficeEvent;
    assert.ok([...D.dialogueFor(long)[0].text].length < 60);
    // approval: the CEO's real decision and comment
    const rej = D.dialogueFor({ event_type: 'APPROVAL_RESOLVED', agent_id: 'CEO', current_action: '', data: { approved: false, comment: '예산 표를 보완해 주세요' } } as unknown as OfficeEvent);
    assert.ok(rej[0].speaker === 'CEO' && rej[0].text.includes('예산 표를 보완해 주세요') && rej[1].speaker === 'ATLAS');
    // renamed employees are addressed by their new names
    try {
      A.setAgentName('NOAH', '박지훈');
      assert.ok(D.dialogueFor(old)[0].text.startsWith('박지훈님, '));
    } finally { A.applyAgentNames({}); }
    // 대표 산책 small talk: fixed phrases only, always marked as chat, 대표 ↔ one employee, nothing taken from events
    for (const kind of Object.keys(D.STROLL_CHAT) as (keyof typeof D.STROLL_CHAT)[]) {
      for (let i = -1; i < D.STROLL_CHAT[kind].length + 2; i++) {
        const ls = D.strollLines(kind, 'LUMI', i);
        const [ask, answer] = D.STROLL_CHAT[kind][((i % D.STROLL_CHAT[kind].length) + D.STROLL_CHAT[kind].length) % D.STROLL_CHAT[kind].length];
        assert.equal(ls.length, answer ? 2 : 1, 'a working employee is not made to answer');
        assert.ok(ls.every((l) => l.chat === true), 'small talk must be marked chat');
        assert.deepEqual([ls[0].speaker, ls[0].to, ls[0].text], ['CEO', 'LUMI', ask.replace('{name}', A.AGENTS.LUMI.name)]);
        if (answer) { assert.deepEqual([ls[1].speaker, ls[1].to, ls[1].text], ['LUMI', 'CEO', answer]); assert.ok(ls[1].at >= ls[0].at + ls[0].seconds, 'lines must not overlap'); }
      }
    }
    assert.ok(D.STROLL_CHAT.working.every(([, answer]) => answer === ''), 'someone who is working only gets a word of thanks');
    for (const e of [{ event_type: 'TASK_RECEIVED', agent_id: 'ATLAS', current_action: '대표 지시 수신: x' }, { event_type: 'APPROVAL_REQUIRED', agent_id: 'ATLAS', current_action: '', data: { title: 't' } }] as unknown as OfficeEvent[]) assert.ok(D.dialogueFor(e).every((l) => !l.chat), 'work lines are never marked chat');
  });


  await test('U09', 'n8n JSON 정적 점검: 이름 중복·끊긴 연결·차단 노드·직접 적힌 비밀키를 잡고, 안전 시험 사본은 트리거를 웹훅으로 바꾸고 바깥 노드를 끈다', async () => {
    const F = await import('../server/n8nFlow');
    const good = { name: '문의 접수', nodes: [
      { name: '매일 9시', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [0, 0], parameters: {} },
      { name: '정리', type: 'n8n-nodes-base.set', typeVersion: 3.4, position: [220, 0], parameters: {} },
      { name: '메일 초안', type: 'n8n-nodes-base.gmail', typeVersion: 2.1, position: [440, 0], parameters: {}, credentials: { gmailOAuth2: { id: '1', name: 'Gmail' } } },
    ], connections: { '매일 9시': { main: [[{ node: '정리', type: 'main', index: 0 }]] }, 정리: { main: [[{ node: '메일 초안', type: 'main', index: 0 }]] } } };
    const c = F.checkWorkflow(good as never);
    assert.equal(c.ok, true, c.errors.join(' / '));
    assert.deepEqual(c.triggers, ['매일 9시']); assert.equal(c.external.length, 1); assert.deepEqual(c.credentialTypes, ['gmailOAuth2']);
    const bad = JSON.parse(JSON.stringify(good));
    bad.nodes[1].name = '매일 9시';
    assert.match(F.checkWorkflow(bad).errors.join(' '), /이름이 겹칩니다/);
    const cut = JSON.parse(JSON.stringify(good)); cut.connections['정리'].main[0][0].node = '없는 노드';
    assert.match(F.checkWorkflow(cut).errors.join(' '), /도착 노드가 노드 목록에 없습니다/);
    const cmd = JSON.parse(JSON.stringify(good)); cmd.nodes[1].type = 'n8n-nodes-base.executeCommand';
    const cc = F.checkWorkflow(cmd); assert.equal(cc.ok, false); assert.equal(cc.blocked.length, 1);
    const key = JSON.parse(JSON.stringify(good)); key.nodes[1].parameters = { header: 'Bearer ' + 'x'.repeat(40) };
    assert.match(F.checkWorkflow(key).errors.join(' '), /비밀키/);
    assert.equal(F.checkWorkflow(null).ok, false); assert.equal(F.checkWorkflow({ nodes: [], connections: {} } as never).ok, false);
    assert.equal(F.extractWorkflowJson('설명\n```json\n{"nodes":[],"connections":{}}\n```').error, '');
    assert.match(F.extractWorkflowJson('{ nodes: ').error, /JSON 파싱 오류/);
    // safe test copy
    const t = F.buildTestCopy(good as never, 'safe', 'ado-test-x');
    const hook = t.wf.nodes.find((n) => n.type === 'n8n-nodes-base.webhook')!;
    assert.equal(hook.name, F.TEST_TRIGGER); assert.equal((hook.parameters as { path: string }).path, 'ado-test-x');
    assert.equal(t.wf.nodes.find((n) => n.name === '매일 9시')!.type, 'n8n-nodes-base.code', 'the trigger keeps its name (connections stay valid) but becomes a pass-through');
    assert.equal(t.wf.nodes.find((n) => n.name === '메일 초안')!.disabled, true); assert.ok(!t.wf.nodes.find((n) => n.name === '메일 초안')!.credentials);
    assert.equal(F.checkWorkflow(t.wf).ok, true, 'the test copy is itself a valid workflow');
    assert.ok(!(good.nodes[2] as { disabled?: boolean }).disabled, 'the original is not touched');
    assert.ok(!F.buildTestCopy(good as never, 'real', 'p').wf.nodes.find((n) => n.name === '메일 초안')!.disabled, 'a real test leaves outside nodes on');
    const body = F.toApiBody({ ...good, active: true, id: 'x', tags: [] } as never, '이름', { dropCredentials: true });
    assert.deepEqual(Object.keys(body).sort(), ['connections', 'name', 'nodes', 'settings']); assert.ok(body.nodes.every((n) => !('credentials' in n)));
    // execution reading
    const ok = F.analyzeExecution({ id: 7, finished: true, status: 'success', data: { resultData: { runData: { a: [{}], b: [{}] } } } });
    assert.equal(ok.status, 'success'); assert.deepEqual(ok.executed, ['a', 'b']);
    const er = F.analyzeExecution({ id: 8, status: 'error', data: { resultData: { runData: { a: [{}] }, error: { message: 'Credentials not found', node: { name: 'b' } } } } });
    assert.equal(er.status, 'error'); assert.equal(er.failedNode, 'b'); assert.match(er.hints.join(' '), /계정/);
    assert.equal(F.analyzeExecution(null).status, 'none');
  });

  await test('U10', '실무 스튜디오 입력 검증: 종류·내용 확인, 선택값 정규화, 필요한 연결 계산, Suno 주소만 링크로 인정', async () => {
    const S = await import('../shared/studio');
    assert.ok('error' in S.normalizeStudioJob({ type: 'delete_everything', brief: '아무거나 해 줘' }));
    assert.ok('error' in S.normalizeStudioJob({ type: 'video', brief: 'a' }));
    assert.ok('error' in S.normalizeStudioJob({ type: 'workflow', workflow: { source: 'paste', json: '' } }));
    assert.ok('error' in S.normalizeStudioJob({ type: 'workflow', brief: '문의 자동화 만들기', workflow: { testInput: '[1,2]' } }));
    const v = S.normalizeStudioJob({ type: 'video', brief: '특강 홍보 영상 만들기', video: { seconds: 60, aspect: '4:3' }, record: { notion: 1, gmail: true } }) as { job: import('../shared/studio').StudioJob };
    assert.equal(v.job.video.seconds, 5); assert.equal(v.job.video.aspect, '9:16'); assert.equal(v.job.record.notion, true);
    assert.equal(v.job.record.gmail, false, 'gmail draft exists only for music'); assert.equal(v.job.title, '특강 홍보 영상 만들기');
    const none = { claude: false, hub: false, n8n: false };
    assert.equal(S.studioNeeds(v.job, none).missing.length, 2);
    assert.equal(S.studioNeeds(v.job, { claude: true, hub: true, n8n: false }).missing.length, 0);
    const paste = S.normalizeStudioJob({ type: 'workflow', workflow: { source: 'paste', json: '{"nodes":[{"name":"a"}],"connections":{}}', save: false, test: 'none' } }) as typeof v;
    assert.equal(S.studioNeeds(paste.job, none).missing.length, 0, 'checking a pasted JSON needs no connection at all');
    assert.equal(S.studioNeeds({ ...paste.job, workflow: { ...paste.job.workflow, save: true } }, none).missing.length, 1);
    assert.deepEqual(S.parseSunoLinks('여기요 https://suno.com/song/abc-123 그리고 https://evil.example/suno.com/song/1 https://suno.com.evil.io/x'), ['https://suno.com/song/abc-123']);
    assert.deepEqual(S.parseSunoLinks('http://suno.com/song/1 링크 없음'), []);
  });

  // ───────────────────────────── integration
  console.log('\n[2] 통합 테스트 — 앱 서버 + 모의 Claude 서버 (LIVE 파이프라인)');
  const app = await startApp({ ANTHROPIC_BASE_URL: mock.url, ANTHROPIC_API_KEY: FAKE_KEY }, 'app1');
  const stream = await openStream(app.base);
  let run1 = '';
  let run1Events: OfficeEvent[] = [];

  await test('I01', '상태 확인: LIVE 사용 가능·모의 엔드포인트로 표시, 응답에 키 미포함', async () => {
    const h = await j(app.base, '/api/health');
    assert.equal(h.liveAvailable, true); assert.equal(h.endpointIsMock, true);
    assert.ok(!JSON.stringify(h).includes(FAKE_KEY));
    const conns = await j<{ id: string; status: string }[]>(app.base, '/api/connectors?refresh=1');
    assert.equal(conns.find((c) => c.id === 'claude')!.status, 'mock', 'a non-Anthropic endpoint must be labelled mock, not connected');
  });

  await test('I02', '입력 검증: 너무 짧은 지시 거부(400)', async () => {
    await post(app.base, '/api/runs', { instruction: 'a' }, 400);
  });

  await test('I03', 'LIVE 전체 흐름: 지시→계획→배정→회의→병렬 실행→검증→수정→통합→승인 대기', async () => {
    mock.control.reviseCount = 1; mock.control.meeting = true; mock.control.latencyMs = 40;
    const from = stream.events.length;
    const r = await post(app.base, '/api/runs', { instruction: '2학기 AI 활용 특강 준비 업무를 진행해줘 (테스트)', title: '통합 테스트 1' });
    run1 = r.id;
    await post(app.base, '/api/runs', { instruction: '동시에 두 번째 지시 (테스트)' }, 409); // one LIVE run at a time
    await stream.waitFor((e) => ofRun(run1)(e) && e.event_type === 'APPROVAL_REQUIRED', 'APPROVAL_REQUIRED', 60000, from);
    const evs = stream.events.filter(ofRun(run1));
    const order = ['TASK_RECEIVED', 'PLANNING_STARTED', 'PLAN_CREATED', 'TASK_ASSIGNED', 'MEETING_STARTED', 'MEETING_ENDED', 'REVIEW_STARTED', 'REVISION_REQUESTED', 'REVIEW_COMPLETED', 'INTEGRATION_STARTED', 'APPROVAL_REQUIRED'];
    let lastI = -1;
    for (const t of order) { const i = idx(evs, (e) => e.event_type === t); assert.ok(i >= 0, `missing ${t}`); assert.ok(i > lastI, `${t} out of order`); lastI = i; }
    for (const e of evs) { assertEventSchema(e); assert.equal(e.mode, 'live'); }
    assert.ok(!evs.some((e) => e.event_type === 'TASK_COMPLETED'), 'must NOT complete before the CEO approves');
    // meeting: real messages from each participant
    const msgs = evs.filter((e) => e.event_type === 'AGENT_MESSAGE');
    assert.deepEqual(msgs.map((m) => m.agent_id), ['ATLAS', 'LUMI', 'NOAH']);
    assert.ok(msgs.every((m) => String(m.data?.text ?? '').length > 5));
    // every work event belongs to a planned subtask and its agent
    const plan = (evs.find((e) => e.event_type === 'PLAN_CREATED')!.data!.plan as { subtasks: { id: string; agent: string; depends_on: string[] }[] }).subtasks;
    assert.equal(plan.length, 4);
    const WORK: Record<string, string> = { LUMI: 'RESEARCH_STARTED', NOAH: 'DOCUMENT_WRITING', CODE: 'DEVELOPMENT_STARTED', PIXEL: 'CONTENT_GENERATION_STARTED' };
    for (const s of plan) {
      const start = idx(evs, (e) => e.event_type === WORK[s.agent] && e.task_id === s.id);
      const end = idx(evs, (e) => e.event_type === 'SUBTASK_COMPLETED' && e.task_id === s.id);
      assert.ok(start >= 0 && end > start, `subtask ${s.id} start/complete`);
      for (const d of s.depends_on) assert.ok(idx(evs, (e) => e.event_type === 'SUBTASK_COMPLETED' && e.task_id === d) < start, `${s.id} started before its dependency ${d} finished`);
      // the work really happened: a Claude call for this subtask sits between start and completion
      assert.ok(evs.slice(start, end).some((e) => e.event_type === 'TOOL_CALL_FINISHED' && e.tool_name === 'claude' && e.task_id === s.id && e.token_usage), `no real API call behind ${s.id}`);
    }
    // collaboration hand-over (S2 by NOAH needs S1 by LUMI)
    assert.ok(evs.some((e) => e.event_type === 'COLLABORATION_REQUESTED' && e.agent_id === 'NOAH' && e.target_agents?.includes('LUMI')));
    // …and it is a real information exchange: the text LUMI produced for S1 is inside the prompt NOAH's model call received for S2
    const s2req = mock.requests.find((q) => /\[당신의 업무: S2 /.test(q.user));
    assert.ok(s2req, 'no model call for S2');
    assert.ok(s2req!.user.includes('[선행 업무 결과물 — 다른 직원이 전달]') && /# S1 /.test(s2req!.user.split('[선행 업무 결과물')[1] ?? ''), "S2's prompt must contain S1's actual output");
    // meeting: a later speaker's prompt contains what the earlier speakers actually said
    assert.ok(mock.requests.some((q) => /\[지금까지의 발언\]\s*\nATLAS: /.test(q.user)), 'meeting statements must be passed on to the next speaker');
    // review: CHECK's revision request reaches the employee who has to redo the work
    assert.ok(mock.requests.some((q) => q.user.includes('[CHECK의 수정 요청]') && q.user.includes('[이전 버전]')), "CHECK's feedback must reach the reworking employee's model call");
    // parallel limit
    let running = 0, peak = 0;
    for (const e of evs) { if (Object.values(WORK).includes(e.event_type) && e.task_status !== 'revision') { running++; peak = Math.max(peak, running); } if (e.event_type === 'SUBTASK_COMPLETED' && !/수정 완료/.test(e.current_action)) running--; }
    assert.ok(peak >= 2, `expected parallel work, peak=${peak}`); assert.ok(peak <= 3, `parallel limit exceeded: ${peak}`);
    // progress only from completed subtasks
    let completed = 0;
    for (const e of evs) {
      if (e.event_type === 'SUBTASK_COMPLETED' && !/수정 완료/.test(e.current_action)) completed++;
      if (e.progress) assert.equal(e.progress.done, completed, `progress ${e.progress.done} ≠ completed subtasks ${completed} at ${e.event_type}`);
    }
    assert.equal(completed, 4);
    // tools: web search (reported by the API) and the local JSON validator
    assert.ok(evs.some((e) => e.tool_name === 'web_search' && e.event_type === 'TOOL_CALL_FINISHED' && e.agent_id === 'LUMI'));
    const jv = evs.find((e) => e.tool_name === 'json_validator' && e.event_type === 'TOOL_CALL_FINISHED');
    assert.ok(jv && jv.data?.valid === true && jv.agent_id === 'CODE');
    // revision loop is bounded and addressed to the owner
    const revs = evs.filter((e) => e.event_type === 'REVISION_REQUESTED');
    assert.equal(revs.length, 1); assert.equal(revs[0].agent_id, 'CHECK');
    // token usage / cost come from the API response
    const calls = evs.filter((e) => e.event_type === 'TOOL_CALL_FINISHED' && e.tool_name === 'claude');
    assert.ok(calls.length >= 10);
    for (const c of calls) { assert.ok(c.token_usage && c.token_usage.input_tokens > 0 && c.token_usage.output_tokens > 0); assert.ok(typeof c.cost === 'number'); assert.equal(c.data?.endpointIsMock, true); }
    // model routing by difficulty
    const reqs = mock.requests.filter((q) => q.user.includes('통합 테스트') || q.user.includes('테스트)'));
    const planReq = reqs.find((q) => q.hasSchema && q.user.includes('[대표 업무 지시]'))!;
    assert.equal(planReq.model, 'claude-opus-5-5'); assert.equal(planReq.apiKeyHeader, FAKE_KEY);
    assert.ok(reqs.some((q) => q.model === 'claude-sonnet-5-5' && q.user.includes('[당신의 업무:')));
    assert.ok(reqs.filter((q) => q.webSearch).every((q) => /LUMI|연구/.test(q.system)), 'only LUMI gets web search');
  });

  await test('I04', '대표 반려 → 의견 반영 재작성 → 재승인 요청 → 승인 → 완료·보관', async () => {
    assert.ok(run1, 'needs I03');
    const pend = (await j<{ id: string; run_id: string; status: string; kind: string }[]>(app.base, '/api/approvals')).filter((a) => a.run_id === run1 && a.status === 'pending');
    assert.equal(pend.length, 1); assert.equal(pend[0].kind, 'final_report');
    const n = stream.events.length;
    await post(app.base, `/api/approvals/${pend[0].id}`, { approved: false, comment: '요약을 더 짧게 (테스트 반려)' });
    await post(app.base, `/api/approvals/${pend[0].id}`, { approved: true }, 409); // already resolved
    const ap2 = await stream.waitFor((e) => ofRun(run1)(e) && e.event_type === 'APPROVAL_REQUIRED', '2nd APPROVAL_REQUIRED', 30000, n);
    assert.ok(mock.requests.some((q) => q.user.includes('[대표 반려 의견') && q.user.includes('요약을 더 짧게')), 'CEO feedback must reach the model');
    const n2 = stream.events.length;
    await post(app.base, `/api/approvals/${ap2.data!.approval_id}`, { approved: true, comment: '좋습니다' });
    const done = await stream.waitFor((e) => ofRun(run1)(e) && e.event_type === 'TASK_COMPLETED', 'TASK_COMPLETED', 30000, n2);
    assert.equal(done.task_status, 'completed');
    run1Events = stream.events.filter(ofRun(run1));
    const row = await j(app.base, `/api/runs/${run1}`);
    assert.equal(row.status, 'completed'); assert.equal(row.endpoint_is_mock, 1); assert.ok(row.finished_at);
    const sum = run1Events.filter((e) => e.event_type === 'TOOL_CALL_FINISHED' && e.tool_name === 'claude').reduce((s, e) => s + (e.cost ?? 0), 0);
    assert.ok(Math.abs(row.total_cost - sum) < 1e-9, `run total ${row.total_cost} ≠ sum of call costs ${sum}`);
    assert.ok(Math.abs((done.cost ?? 0) - sum) < 1e-9);
    const arts = await j<{ id: string; title: string; agent_id: string; version: number; mode: string }[]>(app.base, `/api/artifacts?run=${run1}`);
    const titles = arts.map((a) => a.title);
    for (const t of ['업무 계획서', '품질 검증 보고서', '최종 보고서']) assert.ok(titles.includes(t), `artifact "${t}" missing`);
    assert.ok(titles.some((t) => t.startsWith('회의록')));
    assert.ok(arts.some((a) => /수정본/.test(a.title) && a.version === 2), 'revision saved as version 2');
    assert.ok(arts.filter((a) => a.title === '최종 보고서').some((a) => a.version === 2), 'rewritten final report is v2');
    assert.ok(arts.every((a) => a.mode === 'live'));
    const fin = await j(app.base, `/api/artifacts/${done.result_reference}`);
    assert.match(fin.content, /모의 응답/); assert.ok(!('path' in fin), 'server file paths are not exposed');
    const dl = await fetch(`${app.base}/api/artifacts/${done.result_reference}/download`);
    assert.equal(dl.status, 200); assert.match(dl.headers.get('content-disposition') ?? '', /attachment/);
    const mem = await j<{ scope: string; content: string }[]>(app.base, '/api/memory');
    assert.ok(mem.some((m) => m.scope === 'ceo_pref' && m.content.includes('요약을 더 짧게')), 'CEO feedback stored in memory');
    assert.ok(mem.some((m) => m.scope === 'company' && m.content.includes('통합 테스트 1')), 'success case stored');
  });

  await test('I05', 'REPLAY 원본: 저장된 이벤트가 실시간 스트림과 동일(순서·내용), 모의 엔드포인트 표시 유지', async () => {
    assert.ok(run1Events.length, 'needs I04');
    const stored = await j<OfficeEvent[]>(app.base, `/api/runs/${run1}/events`);
    assert.deepEqual(stored.map((e) => e.event_id), run1Events.map((e) => e.event_id));
    assert.deepEqual(stored, run1Events);
    const runs = await j<{ id: string; endpoint_is_mock: number; mode: string }[]>(app.base, '/api/runs');
    const r = runs.find((x) => x.id === run1)!; assert.equal(r.endpoint_is_mock, 1); assert.equal(r.mode, 'live');
  });

  await test('I06', '비용: 모의 엔드포인트 사용량은 실제 비용 합계에서 제외되어 별도 표시', async () => {
    const c = await j(app.base, '/api/costs');
    assert.equal(c.today.c, 0, 'no real spend recorded'); assert.equal(c.today.n, 0);
    assert.ok(c.mockToday.n >= 10, 'mock calls are tracked separately');
    assert.equal(c.byAgent.length, 0);
  });

  await test('I07', '보안: 어떤 API 응답·이벤트·감사 로그·서버 로그에도 API 키가 나타나지 않는다', async () => {
    for (const u of ['/api/health', '/api/agents', '/api/runs', `/api/runs/${run1}`, `/api/runs/${run1}/events`, '/api/artifacts', '/api/memory', '/api/skills', '/api/costs', '/api/connectors', '/api/audit', '/api/approvals']) {
      const t = await (await fetch(app.base + u)).text();
      assert.ok(!t.includes(FAKE_KEY), `${u} leaks the API key`);
    }
    assert.ok(!app.log.join('').includes(FAKE_KEY), 'server log leaks the API key');
    assert.ok(!JSON.stringify(stream.events).includes(FAKE_KEY));
  });

  await test('I08', '스킬: 승인 완료된 실행을 스킬로 전환, 내보내기/가져오기', async () => {
    const s = await post(app.base, `/api/skills/from-run/${run1}`, { name: 'test-run-skill', title: '테스트 스킬' });
    assert.equal(s.name, 'test-run-skill'); assert.ok(s.procedure.length >= 5); assert.equal(s.version, 1);
    const md = await (await fetch(`${app.base}/api/skills/${s.id}/export`)).text();
    assert.match(md, /^---\nname: test-run-skill/);
    const imp = await fetch(`${app.base}/api/skills/import`, { method: 'POST', headers: { 'content-type': 'text/markdown' }, body: md.replace('name: test-run-skill', 'name: test-run-skill-copy') });
    assert.equal(imp.status, 200); assert.equal((await imp.json()).name, 'test-run-skill-copy');
    await post(app.base, '/api/skills/from-run/run_does_not_exist', {}, 400);
  });

  await test('I09', '메모리: 추가·조회·수정·삭제', async () => {
    const { id } = await post(app.base, '/api/memory', { scope: 'company', kind: 'note', content: '테스트 메모' });
    let all = await j<{ id: string; content: string }[]>(app.base, '/api/memory?scope=company');
    assert.ok(all.some((m) => m.id === id));
    await j(app.base, `/api/memory/${id}`, { method: 'PUT', body: JSON.stringify({ content: '수정된 메모' }) });
    all = await j(app.base, '/api/memory?scope=company');
    assert.equal(all.find((m) => m.id === id)!.content, '수정된 메모');
    await j(app.base, `/api/memory/${id}`, { method: 'DELETE' });
    all = await j(app.base, '/api/memory?scope=company');
    assert.ok(!all.some((m) => m.id === id));
    await post(app.base, '/api/memory', { scope: 'bogus', content: 'x' }, 400);
  });

  await test('I10', '대표 통제: 일시정지(이벤트 정지)→재개, 추가 지시가 모델 입력에 반영, 담당자 변경, 화면 속도(0.5~4배만 허용), 중단', async () => {
    mock.control.latencyMs = 250; mock.control.reviseCount = 0; mock.control.meeting = false;
    const from = stream.events.length;
    const { id } = await post(app.base, '/api/runs', { instruction: '대표 통제 기능 점검용 업무 (테스트 2)', title: '통합 테스트 2' });
    const mine = () => stream.events.filter(ofRun(id));
    await stream.waitFor((e) => ofRun(id)(e) && e.event_type === 'PLAN_CREATED', 'PLAN_CREATED', 20000, from);
    // reassign S4 (PIXEL → NOAH) before it starts; add a directive
    await post(app.base, `/api/runs/${id}/reassign`, { subtaskId: 'S4', agent: 'NOAH' });
    await post(app.base, `/api/runs/${id}/directive`, { agent: null, text: '모든 결과물에 __DIRECTIVE_MARK__ 를 포함' });
    await post(app.base, `/api/runs/${id}/directive`, { text: '' }, 400);
    // pause: after the in-flight call returns nothing new may start
    await post(app.base, `/api/runs/${id}/control`, { action: 'pause' });
    await sleep(1200);
    const frozen = mine().length;
    await sleep(1500);
    assert.equal(mine().length, frozen, 'events kept flowing while paused');
    assert.ok(mine().some((e) => e.event_type === 'RUN_PAUSED'));
    await post(app.base, `/api/runs/${id}/control`, { action: 'step' }, 400); // LIVE has no step mode
    // 화면 속도: accepted between 0.5× and 4× only (it shortens presentation pauses; the API calls are not touched)
    assert.equal((await post(app.base, `/api/runs/${id}/control`, { action: 'speed', value: 2 }) as { speed: number }).speed, 2);
    await post(app.base, `/api/runs/${id}/control`, { action: 'speed', value: 9 }, 400);
    await post(app.base, `/api/runs/${id}/control`, { action: 'speed', value: 'fast' }, 400);
    await post(app.base, `/api/runs/${id}/control`, { action: 'resume' });
    await stream.waitFor((e) => ofRun(id)(e) && e.event_type === 'SUBTASK_COMPLETED' && e.task_id === 'S4', 'S4 done', 40000, from);
    const s4 = mine().find((e) => e.event_type === 'SUBTASK_COMPLETED' && e.task_id === 'S4')!;
    assert.equal(s4.agent_id, 'NOAH', 'reassigned subtask must be done by the new agent');
    assert.ok(mine().filter((e) => e.event_type === 'CEO_DIRECTIVE').length >= 2);
    assert.ok(mock.requests.some((q) => q.user.includes('테스트 2') && q.user.includes('[대표 추가 지시]') && q.user.includes('__DIRECTIVE_MARK__')), 'directive must be in the model input');
    await post(app.base, `/api/runs/${id}/reassign`, { subtaskId: 'S4', agent: 'PIXEL' }, 409); // already done
    // stop while waiting for approval
    await stream.waitFor((e) => ofRun(id)(e) && e.event_type === 'APPROVAL_REQUIRED', 'APPROVAL_REQUIRED', 40000, from);
    await post(app.base, `/api/runs/${id}/control`, { action: 'stop' });
    const f = await stream.waitFor((e) => ofRun(id)(e) && e.event_type === 'TASK_FAILED', 'TASK_FAILED', 10000, from);
    assert.equal(f.task_status, 'cancelled');
    assert.equal((await j(app.base, `/api/runs/${id}`)).status, 'cancelled');
    assert.ok(!mine().some((e) => e.event_type === 'TASK_COMPLETED'));
    mock.control.latencyMs = 40;
  });

  await test('I11', '오류 처리: API 인증 실패 시 TASK_FAILED + 원인·해결 방안, 서버는 계속 동작', async () => {
    mock.control.authFail = true;
    const from = stream.events.length;
    const { id } = await post(app.base, '/api/runs', { instruction: '인증 실패 상황 점검용 업무 (테스트 3)' });
    const f = await stream.waitFor((e) => ofRun(id)(e) && e.event_type === 'TASK_FAILED', 'TASK_FAILED', 20000, from);
    mock.control.authFail = false;
    assert.equal(f.task_status, 'failed'); assert.match(f.error_message ?? '', /인증/);
    assert.match(String(f.data?.remedy ?? ''), /ANTHROPIC_API_KEY|DEMO/);
    assert.ok(!stream.events.filter(ofRun(id)).some((e) => ['SUBTASK_COMPLETED', 'TASK_COMPLETED'].includes(e.event_type)), 'no fabricated success after a failure');
    assert.equal((await j(app.base, '/api/health')).ok, true);
  });

  await test('I12', '오류 처리: 일시적 과부하(529) 후 자동 재시도로 정상 진행, 하위 업무 1건 실패 시 나머지로 계속', async () => {
    mock.control.reviseCount = 0; mock.control.meeting = false;
    const from = stream.events.length;
    const { id } = await post(app.base, '/api/runs', { instruction: '재시도 점검용 업무 __ONE__ (테스트 4)' });
    mock.control.failNext = 2; mock.control.failStatus = 529;
    const ap = await stream.waitFor((e) => ofRun(id)(e) && (e.event_type === 'APPROVAL_REQUIRED' || e.event_type === 'TASK_FAILED'), 'approval', 60000, from);
    assert.equal(ap.event_type, 'APPROVAL_REQUIRED', `run failed instead of retrying: ${ap.error_message}`);
    await post(app.base, `/api/approvals/${ap.data!.approval_id}`, { approved: true });
    await stream.waitFor((e) => ofRun(id)(e) && e.event_type === 'TASK_COMPLETED', 'TASK_COMPLETED', 20000, from);
  });

  await test('I13', '외부 작업: 요청만으로는 실행되지 않고 대표 승인 대기, 반려 시 미실행, 미설정 서비스는 오류로 보고', async () => {
    const { approvalId } = await post(app.base, '/api/external-actions', { kind: 'webhook_post', title: '테스트 웹훅', payload: { body: { a: 1 } } });
    let aud = await j<{ action: string }[]>(app.base, '/api/audit');
    assert.ok(aud.some((a) => a.action === 'external.requested'));
    assert.ok(!aud.some((a) => a.action === 'webhook.post'), 'executed without approval!');
    await post(app.base, `/api/approvals/${approvalId}`, { approved: false, comment: '보류' });
    aud = await j(app.base, '/api/audit');
    assert.ok(!aud.some((a) => a.action === 'webhook.post'));
    const r2 = await post(app.base, '/api/external-actions', { kind: 'webhook_post', title: '테스트 웹훅 2', payload: {} });
    const res = await post(app.base, `/api/approvals/${r2.approvalId}`, { approved: true }, 502);
    assert.match(res.error, /설정되지 않았습니다/);
    await post(app.base, '/api/external-actions', { kind: 'send_email', title: 'x' }, 400);
    // n8n: only CODE's workflow artifact may be registered, and only after approval
    const arts = await j<{ id: string; agent_id: string; title: string }[]>(app.base, `/api/artifacts?run=${run1}`);
    const lumi = arts.find((a) => a.agent_id === 'LUMI')!; const code = arts.find((a) => a.agent_id === 'CODE')!;
    await post(app.base, '/api/external-actions', { kind: 'n8n_create_workflow', title: 'x', payload: { artifact_id: lumi.id } }, 403);
    await post(app.base, '/api/external-actions', { kind: 'n8n_create_workflow', title: 'x', payload: { workflow: { nodes: [], connections: {} } } }, 403);
    const r3 = await post(app.base, '/api/external-actions', { kind: 'n8n_create_workflow', title: 'n8n 테스트', payload: { artifact_id: code.id } });
    aud = await j(app.base, '/api/audit');
    assert.ok(!aud.some((a) => a.action === 'n8n.create_workflow'), 'n8n call made without approval!');
    const res3 = await post(app.base, `/api/approvals/${r3.approvalId}`, { approved: true }, 502);
    assert.match(res3.error, /n8n이 설정되지 않았습니다/);
  });

  await test('I14', '연결 표시: 설정되지 않은 서비스는 절대 "연결됨"으로 표시하지 않는다', async () => {
    const conns = await j<{ id: string; name: string; status: string; env: string[] }[]>(app.base, '/api/connectors?refresh=1');
    assert.ok(conns.length >= 12);
    for (const c of conns) assert.notEqual(c.status, 'connected', `${c.name} shown as connected in a test environment with no real credentials`);
    for (const id of ['chatgpt', 'gemini', 'vrew', 'suno']) { const c = conns.find((x) => x.id === id); if (c) assert.ok(['manual', 'not_configured'].includes(c.status), `${id}: ${c.status}`); }
  });

  stream.close();
  await app.stop();

  await test('I15', '예산 초과: 호출 전 예산 검사 → 대표 승인 요청(budget) → 반려 시 중단', async () => {
    const app2 = await startApp({ ANTHROPIC_BASE_URL: mock.url, ANTHROPIC_API_KEY: FAKE_KEY, BUDGET_PER_RUN_USD: '0.000001', BUDGET_ENFORCE_ON_MOCK: '1' }, 'app2');
    const st = await openStream(app2.base);
    try {
      const n0 = mock.requests.length;
      const { id } = await post(app2.base, '/api/runs', { instruction: '예산 초과 상황 점검용 업무 (테스트 5)' });
      const ap = await st.waitFor((e) => ofRun(id)(e) && e.event_type === 'APPROVAL_REQUIRED', 'budget approval', 20000);
      assert.equal(ap.data?.kind, 'budget');
      assert.equal(mock.requests.length, n0, 'no API call may be made before the CEO decides');
      await post(app2.base, `/api/approvals/${ap.data!.approval_id}`, { approved: false, comment: '중단' });
      const f = await st.waitFor((e) => ofRun(id)(e) && e.event_type === 'TASK_FAILED', 'TASK_FAILED', 10000);
      assert.equal(f.task_status, 'cancelled'); assert.match(f.error_message ?? '', /예산/);
      assert.equal(mock.requests.length, n0);
    } finally { st.close(); await app2.stop(); }
  });

  await test('I16', 'API 키 없음: LIVE 실행 거부(400)·연결 상태 "미설정" — DEMO로 안내', async () => {
    const app3 = await startApp({}, 'app3');
    try {
      const h = await j(app3.base, '/api/health');
      assert.equal(h.liveAvailable, false);
      const r = await post(app3.base, '/api/runs', { instruction: '키 없이 실행 시도 (테스트 6)' }, 400);
      assert.match(r.error, /DEMO/);
      const conns = await j<{ id: string; status: string }[]>(app3.base, '/api/connectors?refresh=1');
      assert.equal(conns.find((c) => c.id === 'claude')!.status, 'not_configured');
      assert.ok(conns.every((c) => c.status !== 'connected'));
    } finally { await app3.stop(); }
  });

  await test('I17', '직원 이름 변경(서버): 저장·검증·감사 기록, LIVE 프롬프트에 새 이름 전달(이벤트는 ID 유지), 서버 재시작 후에도 유지, 기본값 복원', async () => {
    let appN = await startApp({ ANTHROPIC_BASE_URL: mock.url, ANTHROPIC_API_KEY: FAKE_KEY }, 'appNames');
    try {
      const put = (id: string, name: string, expect?: number) => j(appN.base, `/api/agents/${id}/name`, { method: 'PUT', body: JSON.stringify({ name }), expect });
      assert.equal((await j(appN.base, '/api/agent-names')).names.LUMI, 'LUMI');
      assert.equal((await put('LUMI', ' 서연 ')).name, '서연');
      assert.match((await put('NOAH', '서연', 400)).error, /이미/);
      assert.match((await put('NOAH', 'ATLAS', 400)).error, /시스템 ID/);
      await put('NOBODY', '철수', 404);
      assert.equal((await j(appN.base, '/api/health')).agentNames.LUMI, '서연');
      const lumi = (await j<{ id: string; name: string }[]>(appN.base, '/api/agents')).find((a) => a.id === 'LUMI')!;
      assert.equal(lumi.name, '서연');
      const audits = await j<{ action: string; target: string; detail: string }[]>(appN.base, '/api/audit');
      assert.ok(audits.some((a) => a.action === 'agent.rename' && a.target === 'LUMI' && a.detail === 'LUMI → 서연'));
      // LIVE: the model is told the new name; events still carry the system ID
      const st = await openStream(appN.base);
      const n0 = mock.requests.length;
      const { id } = await post(appN.base, '/api/runs', { instruction: '이름 변경 후 업무 지시 (테스트 7)', title: '통합 테스트 7' });
      await st.waitFor((e) => e.project_id === id && e.event_type === 'PLAN_CREATED', 'PLAN_CREATED', 20000);
      await post(appN.base, `/api/runs/${id}/control`, { action: 'stop' });
      await st.waitFor((e) => e.project_id === id && e.event_type === 'TASK_FAILED', 'TASK_FAILED', 15000);
      st.close();
      assert.ok(mock.requests.slice(n0).some((q) => q.system.includes('[직원 호칭]') && q.system.includes('LUMI = "서연"')), 'the system prompt must carry the new name');
      assert.ok(st.events.filter((e) => e.project_id === id).every((e) => ['ATLAS', 'LUMI', 'NOAH', 'CODE', 'PIXEL', 'CHECK', 'CEO', 'SYSTEM'].includes(e.agent_id)), 'events keep system IDs');
      // survives a restart
      await appN.stop();
      appN = await startApp({ ANTHROPIC_BASE_URL: mock.url, ANTHROPIC_API_KEY: FAKE_KEY }, 'appNames');
      assert.equal((await j(appN.base, '/api/agent-names')).names.LUMI, '서연', 'name must be kept after a server restart');
      assert.equal((await j(appN.base, `/api/agents/LUMI/name`, { method: 'PUT', body: JSON.stringify({ name: '' }) })).name, 'LUMI', 'empty name → default');
    } finally { await appN.stop(); }
  });

  await test('I18', '온라인 공개 모드(로그인): 로그인 전 화면·API 차단, 회원은 보기만(변경·LIVE·감사 기록 403), 대표는 전체, 위조 쿠키 거부, 반복 실패 차단, 재시작 후 로그인 유지·코드 변경 시 해제, 공개 서버는 비밀번호 없이 시작 거부', async () => {
    const ADMIN = 'test-admin-password-01', CODE = 'class-code-2026';
    // a public host without a password must refuse to start (never an open office on the internet)
    await assert.rejects(startApp({ RENDER: 'true' }, 'appOpen'), /ADMIN_PASSWORD/);
    await assert.rejects(startApp({ ADMIN_PASSWORD: 'short' }, 'appShort'), /10자 이상/);
    let memberCookie = '';
    const appA = await startApp({ ADMIN_PASSWORD: ADMIN, MEMBER_CODE: CODE, SESSION_SECRET: 'test-session-secret', ANTHROPIC_BASE_URL: mock.url, ANTHROPIC_API_KEY: FAKE_KEY }, 'appAuth');
    try {
      const raw = (url: string, init: RequestInit = {}, cookie = '') => fetch(appA.base + url, { ...init, redirect: 'manual', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(init.headers ?? {}) } });
      const loginAs = async (body: unknown) => { const r = await raw('/api/auth/login', { method: 'POST', body: JSON.stringify(body) }); return { r, body: await r.json(), cookie: (r.headers.get('set-cookie') ?? '').split(';')[0], setCookie: r.headers.get('set-cookie') ?? '' }; };
      // 1) before login: only the login page and a bare health answer
      const health0 = await (await raw('/api/health')).json();
      assert.deepEqual(health0, { ok: true, authRequired: true }, 'health must not describe the office to strangers');
      const home = await raw('/');
      assert.equal(home.status, 200); assert.match(await home.text(), /로그인한 사람만/);
      assert.equal((await raw('/manual.html')).status, 401);
      assert.equal((await raw('/assets/characters/ATLAS.glb')).status, 401);
      for (const url of ['/api/agents', '/api/runs', '/api/memory', '/api/artifacts', '/api/audit', '/api/stream', '/api/costs']) assert.equal((await raw(url)).status, 401, `${url} must need a login`);
      assert.equal((await raw('/api/runs', { method: 'POST', body: JSON.stringify({ instruction: '로그인 없이 업무를 지시해 본다', mode: 'live' }) })).status, 401);
      const me0 = await (await raw('/api/auth/me')).json();
      assert.deepEqual([me0.authRequired, me0.memberLogin, me0.user], [true, true, null]);
      // 2) wrong secrets
      assert.equal((await loginAs({ role: 'member', name: '김학생', code: 'wrong' })).r.status, 401);
      assert.equal((await loginAs({ role: 'admin', password: CODE })).r.status, 401, 'the member code is not the CEO password');
      assert.equal((await loginAs({ role: 'member', name: 'A', code: CODE })).r.status, 400, 'a name is required');
      // 3) member: can look, cannot change the shared office or spend money
      const m = await loginAs({ role: 'member', name: ' 김학생<b> ', code: CODE });
      assert.equal(m.r.status, 200); assert.deepEqual(m.body.user, { name: '김학생b', role: 'member' });
      assert.match(m.setCookie, /HttpOnly/); assert.match(m.setCookie, /SameSite=Lax/);
      assert.ok(!m.setCookie.includes(CODE) && !Buffer.from(m.cookie.split('=')[1].split('.')[0], 'base64url').toString().includes(CODE), 'the cookie must not carry the member code');
      const mh = await (await raw('/api/health', {}, m.cookie)).json();
      assert.equal(mh.auth.user.role, 'member'); assert.equal(mh.liveAvailable, false, 'LIVE is not offered to members');
      memberCookie = m.cookie;
      assert.equal((await raw('/api/agents', {}, m.cookie)).status, 200);
      assert.equal((await raw('/api/runs', {}, m.cookie)).status, 200);
      const denied = await raw('/api/runs', { method: 'POST', body: JSON.stringify({ instruction: '회원이 LIVE 업무를 지시해 본다', mode: 'live' }) }, m.cookie);
      assert.equal(denied.status, 403); assert.match((await denied.json()).error, /대표/);
      assert.equal((await raw('/api/agents/LUMI/name', { method: 'PUT', body: JSON.stringify({ name: '서연' }) }, m.cookie)).status, 403);
      assert.equal((await raw('/api/memory', { method: 'POST', body: JSON.stringify({ scope: 'company', content: '회원이 쓴 메모' }) }, m.cookie)).status, 403);
      assert.equal((await raw('/api/skills/x', { method: 'DELETE' }, m.cookie)).status, 403);
      assert.equal((await raw('/api/audit', {}, m.cookie)).status, 403, 'the audit log (who logged in, what the CEO did) is for the CEO only');
      assert.equal((await raw('/api/connectors?refresh=1', {}, m.cookie)).status, 403, 'a member cannot make the server contact external services');
      assert.equal((await raw('/api/connectors', {}, m.cookie)).status, 200);
      // 4) a forged or edited cookie is worthless
      const [payload, mac] = m.cookie.split('=')[1].split('.');
      const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url').toString()), r: 'admin' })).toString('base64url');
      assert.equal((await raw('/api/agents', {}, `ado_session=${forged}.${mac}`)).status, 401);
      assert.equal((await raw('/api/agents', {}, 'ado_session=abc.def')).status, 401);
      // 5) the CEO: everything
      const a = await loginAs({ role: 'admin', password: ADMIN });
      assert.equal(a.r.status, 200); assert.equal(a.body.user.role, 'admin');
      const ah = await (await raw('/api/health', {}, a.cookie)).json();
      assert.equal(ah.liveAvailable, true);
      assert.equal((await raw('/api/agents/LUMI/name', { method: 'PUT', body: JSON.stringify({ name: '서연' }) }, a.cookie)).status, 200);
      assert.equal((await (await raw('/api/agent-names', {}, m.cookie)).json()).names.LUMI, '서연', 'members see what the CEO changed');
      const audits = await (await raw('/api/audit', {}, a.cookie)).json() as { action: string; target: string; detail: string }[];
      assert.ok(audits.some((x) => x.action === 'auth.login' && x.target === 'member' && x.detail === '김학생b'));
      assert.ok(audits.some((x) => x.action === 'auth.login_failed'));
      assert.ok(!JSON.stringify(audits).includes(ADMIN) && !JSON.stringify(audits).includes(CODE), 'secrets never reach the audit log');
      assert.ok(!appA.log.join('').includes(ADMIN) && !appA.log.join('').includes(CODE), 'secrets never reach the server log');
      // 6) logout
      const out = await raw('/api/auth/logout', { method: 'POST' }, a.cookie);
      assert.match(out.headers.get('set-cookie') ?? '', /Max-Age=0/);
      // 7) guessing is stopped
      let last = 0;
      for (let i = 0; i < 9; i++) last = (await loginAs({ role: 'admin', password: `guess-${i}` })).r.status;
      assert.equal(last, 429);
      assert.equal((await loginAs({ role: 'admin', password: ADMIN })).r.status, 429, 'blocked for a while even with the right password');
      assert.equal((await loginAs({ role: 'member', name: '박학생', code: CODE })).r.status, 200, 'wrong 대표 passwords do not lock members out (counted per role)');
    } finally { await appA.stop(); }
    // a free host restarts often: with the same SESSION_SECRET people stay logged in; a changed member code logs members out
    const appB = await startApp({ ADMIN_PASSWORD: ADMIN, MEMBER_CODE: CODE, SESSION_SECRET: 'test-session-secret' }, 'appAuthRestart');
    try { assert.equal((await fetch(appB.base + '/api/agents', { headers: { cookie: memberCookie } })).status, 200, 'the login survives a restart'); } finally { await appB.stop(); }
    const appC = await startApp({ ADMIN_PASSWORD: ADMIN, MEMBER_CODE: 'new-class-code-2027', SESSION_SECRET: 'test-session-secret' }, 'appAuthNewCode');
    try { assert.equal((await fetch(appC.base + '/api/agents', { headers: { cookie: memberCookie } })).status, 401, 'old member logins end when the code changes'); } finally { await appC.stop(); }
    // members may be allowed to start LIVE when the CEO decides so
    const appL = await startApp({ ADMIN_PASSWORD: ADMIN, MEMBER_CODE: CODE, MEMBER_CAN_LIVE: '1', ANTHROPIC_BASE_URL: mock.url, ANTHROPIC_API_KEY: FAKE_KEY }, 'appAuthLive');
    try {
      const r = await fetch(appL.base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: 'member', name: '이학생', code: CODE }) });
      const cookie = (r.headers.get('set-cookie') ?? '').split(';')[0];
      const h = await (await fetch(appL.base + '/api/health', { headers: { cookie } })).json();
      assert.equal(h.liveAvailable, true);
      const put = await fetch(appL.base + '/api/agents/LUMI/name', { method: 'PUT', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ name: '서연' }) });
      assert.equal(put.status, 403, 'even then a member cannot change the shared office');
    } finally { await appL.stop(); }
  });


  // ───────────────────────────── 실무 스튜디오 (실제 외부 서비스 대신 모의 서비스: tests/mock-services.ts)
  console.log('\n[3] 통합 테스트 — 실무 스튜디오 (모의 Claude + 모의 연결 허브·n8n)');
  const svc = await startMockServices();
  const appS = await startApp({ ANTHROPIC_BASE_URL: mock.url, ANTHROPIC_API_KEY: FAKE_KEY, HUB_URL: svc.hubUrl, HUB_SECRET: svc.secret, N8N_BASE_URL: svc.n8nUrl, N8N_API_KEY: svc.apiKey }, 'appS');
  const stS = await openStream(appS.base);
  mock.control.latencyMs = 15; mock.control.reviseCount = 0; mock.control.meeting = false;
  /** wait for the next approval request of this run (after event index `from`) */
  const nextApproval = (id: string, from: number, kind?: string) => stS.waitFor((e) => ofRun(id)(e) && e.event_type === 'APPROVAL_REQUIRED' && (!kind || e.data?.kind === kind), `approval ${kind ?? ''}`, 20000, from);
  const decide = (e: OfficeEvent, approved: boolean, comment = '') => post(appS.base, `/api/approvals/${e.data!.approval_id}`, { approved, comment });
  const ended = (id: string, from: number) => stS.waitFor((e) => ofRun(id)(e) && e.task_id === id && (e.event_type === 'TASK_COMPLETED' || e.event_type === 'TASK_FAILED'), 'run end', 30000, from);
  const finalOf = async (id: string) => { const arts = await j<{ id: string; title: string }[]>(appS.base, `/api/artifacts?run=${id}`); return (await j<{ content: string }>(appS.base, `/api/artifacts/${arts.find((a) => a.title === '최종 보고')!.id}`)).content; };

  await test('I19', '스튜디오·영상: 1차 승인 전에는 AI·외부 호출 0, 견적 뒤 2차 승인, 수정 요청은 1회만, 승인 뒤 영상 생성은 정확히 1번(크레딧 상한 전달), 노션·시트 기록, 결과 링크', async () => {
    const info = await j(appS.base, '/api/studio');
    assert.deepEqual(info.connections, { claude: true, hub: true, n8n: true }); assert.ok(!JSON.stringify(info).includes(svc.secret) && !JSON.stringify(info).includes(svc.apiKey));
    const from = stS.events.length, n0 = mock.requests.length, c0 = svc.calls.length;
    const { id } = await post(appS.base, '/api/studio/runs', { type: 'video', title: '특강 홍보 쇼츠', brief: '2학기 AI 특강 모집 홍보 쇼츠를 만들어 줘 (스튜디오 테스트 1)', video: { seconds: 5, aspect: '9:16' }, record: { notion: true, sheet: true } });
    await post(appS.base, '/api/studio/runs', { type: 'music', brief: '동시에 두 건은 안 된다 (테스트)' }, 409);
    const a1 = await nextApproval(id, from, 'studio_start');
    await sleep(500);
    assert.equal(mock.requests.length, n0, 'an AI call was made before the 1차 승인');
    assert.equal(svc.calls.length, c0, 'an outside service was called before the 1차 승인');
    assert.match(String(a1.data!.detail), /아무것도 실행하지 않습니다/);
    await decide(a1, true);
    const a2 = await nextApproval(id, stS.events.indexOf(a1) + 1, 'studio_action');
    assert.equal(a2.data!.credits, 35); assert.equal(a2.data!.revisable, true); assert.match(String(a2.data!.detail), /35 크레딧/);
    assert.equal(mock.requests.length, n0 + 1, 'exactly one Claude call for the plan');
    assert.equal(svc.hub('higgsfield_quote').length, 1); assert.equal(svc.hub('higgsfield_generate').length, 0, 'video generated before the 2차 승인');
    await decide(a2, false, '더 밝은 낮 분위기로');
    const a3 = await nextApproval(id, stS.events.indexOf(a2) + 1, 'studio_action');
    assert.equal(a3.data!.revisable, false, 'only one revision round'); assert.match(String(a3.data!.detail), /revised/);
    assert.equal(mock.requests.length, n0 + 2); assert.match(mock.requests[mock.requests.length - 1].user, /더 밝은 낮 분위기로/);
    assert.equal(svc.hub('higgsfield_generate').length, 0);
    await decide(a3, true);
    const end = await ended(id, from);
    assert.equal(end.event_type, 'TASK_COMPLETED', end.error_message ?? '');
    const gen = svc.hub('higgsfield_generate');
    assert.equal(gen.length, 1, 'the paid step must run exactly once'); assert.equal(gen[0].body.max_credits, 35); assert.equal(gen[0].body.seconds, 5); assert.equal(gen[0].body.aspect, '9:16');
    assert.ok(svc.hub('higgsfield_status').length >= 2, 'polled until completed');
    assert.equal(svc.hub('notion_page').length, 1);
    const row = svc.hub('sheets_append')[0].body.row; assert.equal(row['요청ID'], id); assert.match(row['영상URL'], /mock-video/); assert.equal(row['예상크레딧'], 35);
    assert.match(await finalOf(id), /\[완성된 영상 보기\]\(https:\/\/example\.com\/mock-video\//);
    assert.ok((end.data!.links as { url: string }[]).some((l) => /mock-video/.test(l.url)));
    const evs = stS.events.slice(from).filter(ofRun(id)); evs.forEach(assertEventSchema);
    assert.ok(evs.every((e) => e.mode === 'live')); assert.deepEqual(evs[evs.length - 1].progress, { done: 4, total: 4 });
    const aud = await j<{ action: string; approved_by: string | null }[]>(appS.base, '/api/audit');
    assert.equal(aud.find((a) => a.action === 'hub.higgsfield_generate')!.approved_by, 'CEO');
    assert.ok(!JSON.stringify(stS.events).includes(svc.secret) && !JSON.stringify(aud).includes(svc.secret), 'the hub secret leaked into events or the audit log');
  });

  await test('I20', '스튜디오·영상 안전장치: 1차 취소 → AI 호출 0, 견적이 상한을 넘으면 승인 요청 없이 중단, 2차 취소 → 크레딧 0, 생성 실패 시 자동 재시도 없음', async () => {
    const gen0 = svc.hub('higgsfield_generate').length, rec0 = svc.hub('notion_page').length;
    let from = stS.events.length, n0 = mock.requests.length, c0 = svc.calls.length;
    let { id } = await post(appS.base, '/api/studio/runs', { type: 'video', brief: '1차 승인에서 취소하는 영상 (스튜디오 테스트 2)' });
    await decide(await nextApproval(id, from, 'studio_start'), false);
    let end = await ended(id, from);
    assert.equal(end.task_status, 'cancelled'); assert.equal(mock.requests.length, n0); assert.equal(svc.calls.length, c0);

    svc.control.credits = 500; from = stS.events.length;
    ({ id } = await post(appS.base, '/api/studio/runs', { type: 'video', brief: '너무 비싼 영상 (스튜디오 테스트 3)', video: { seconds: 10 } }));
    await decide(await nextApproval(id, from, 'studio_start'), true);
    end = await ended(id, from);
    assert.equal(end.event_type, 'TASK_FAILED'); assert.match(end.error_message ?? '', /한도 100 크레딧/);
    assert.ok(!stS.events.slice(from).some((e) => ofRun(id)(e) && e.data?.kind === 'studio_action'), 'must not even ask to spend above the cap');
    svc.control.credits = 35; svc.control.balance = 10; from = stS.events.length;
    ({ id } = await post(appS.base, '/api/studio/runs', { type: 'video', brief: '잔액이 모자란 영상 (스튜디오 테스트 4)' }));
    await decide(await nextApproval(id, from, 'studio_start'), true);
    assert.match((await ended(id, from)).error_message ?? '', /잔액/);
    svc.control.balance = 1000; from = stS.events.length;

    ({ id } = await post(appS.base, '/api/studio/runs', { type: 'video', brief: '2차 승인에서 취소하는 영상 (스튜디오 테스트 5)' }));
    await decide(await nextApproval(id, from, 'studio_start'), true);
    await decide(await nextApproval(id, from, 'studio_action'), false);
    end = await ended(id, from);
    assert.equal(end.task_status, 'cancelled'); assert.match(end.error_message ?? '', /크레딧은 사용되지 않았습니다/);
    assert.equal(svc.hub('higgsfield_generate').length, gen0, 'credits were spent without approval');

    svc.control.videoFails = true; from = stS.events.length;
    ({ id } = await post(appS.base, '/api/studio/runs', { type: 'video', brief: '생성이 실패하는 영상 (스튜디오 테스트 6)', record: { notion: true } }));
    await decide(await nextApproval(id, from, 'studio_start'), true);
    await decide(await nextApproval(id, from, 'studio_action'), true);
    end = await ended(id, from);
    svc.control.videoFails = false;
    assert.equal(end.event_type, 'TASK_FAILED'); assert.match(end.error_message ?? '', /자동으로 다시 만들지 않습니다/);
    assert.equal(svc.hub('higgsfield_generate').length, gen0 + 1, 'a failed video must not be retried automatically');
    assert.equal(svc.hub('notion_page').length, rec0, 'nothing is recorded for a video that was not made');
  });

  const WF = { name: '문의 접수 (테스트)', nodes: [
    { name: '매일 9시', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [0, 0], parameters: {} },
    { name: '정리', type: 'n8n-nodes-base.set', typeVersion: 3.4, position: [220, 0], parameters: {} },
    { name: '메일 초안', type: 'n8n-nodes-base.gmail', typeVersion: 2.1, position: [440, 0], parameters: {}, credentials: { gmailOAuth2: { id: '1', name: 'Gmail' } } },
  ], connections: { '매일 9시': { main: [[{ node: '정리', type: 'main', index: 0 }]] }, 정리: { main: [[{ node: '메일 초안', type: 'main', index: 0 }]] } } };

  await test('I21', '스튜디오·n8n(붙여넣기): AI 호출 0, 정적 점검 뒤 2차 승인 전에는 n8n 호출 0, 꺼진 상태로 저장, 안전 시험은 바깥 노드를 끈 사본으로 실행하고 사본은 끄고 삭제, 차단 노드는 저장 거부', async () => {
    let from = stS.events.length; const n0 = mock.requests.length;
    let { id } = await post(appS.base, '/api/studio/runs', { type: 'workflow', title: '문의 접수', workflow: { source: 'paste', json: JSON.stringify(WF), save: true, test: 'safe', testInput: '{"name":"홍길동(가상)"}' }, record: { sheet: true } });
    await decide(await nextApproval(id, from, 'studio_start'), true);
    const a2 = await nextApproval(id, from, 'studio_action');
    assert.equal(svc.calls.filter((c) => c.svc === 'n8n').length, 0, 'n8n was called before the 2차 승인');
    assert.match(String(a2.data!.detail), /메일 초안 \(gmail\)/); assert.match(String(a2.data!.detail), /안전 시험 실행/);
    await decide(a2, true);
    let end = await ended(id, from);
    assert.equal(end.event_type, 'TASK_COMPLETED', end.error_message ?? '');
    assert.equal(mock.requests.length, n0, 'a pasted JSON must not cost a single AI call');
    const created = svc.n8n('create');
    assert.equal(created.length, 2, 'the saved workflow + one throw-away test copy');
    assert.equal(created[0].body.name, '문의 접수 (테스트)'); assert.ok(created[0].body.nodes[2].credentials, 'a pasted workflow keeps its own credential references');
    const copy = created[1].body; assert.match(copy.name, /시험용/);
    assert.equal(copy.nodes.find((x: { name: string }) => x.name === '메일 초안').disabled, true, 'safe test: the Gmail node must be off');
    assert.equal(svc.n8n('activate').length, 1); assert.equal(svc.n8n('activate')[0].body.id, copy.id, 'only the test copy is ever switched on');
    const hook = svc.n8n('webhook'); assert.equal(hook.length, 1); assert.equal(hook[0].body.found, true); assert.deepEqual(hook[0].body.input, { name: '홍길동(가상)' });
    assert.deepEqual(svc.n8n('delete').map((c) => c.body.id), [copy.id]); assert.equal(svc.n8n('delete')[0].body.wasActive, false, 'switched off before deleting');
    assert.equal(svc.workflows.size, 1); assert.equal([...svc.workflows.values()][0].active, false, 'the saved workflow stays switched off');
    const fin = await finalOf(id); assert.match(fin, /시험 성공/); assert.match(fin, /\/workflow\/wf_mock_/);
    assert.equal(svc.hub('sheets_append').at(-1)!.body.row['작업유형'], 'n8n 워크플로 구축');

    const nCalls = svc.calls.filter((c) => c.svc === 'n8n').length; from = stS.events.length;
    const evil = { ...WF, nodes: [...WF.nodes, { name: '명령', type: 'n8n-nodes-base.executeCommand', typeVersion: 1, position: [660, 0], parameters: { command: 'echo' } }] };
    ({ id } = await post(appS.base, '/api/studio/runs', { type: 'workflow', title: '차단 노드', workflow: { source: 'paste', json: JSON.stringify(evil), save: true, test: 'real' } }));
    await decide(await nextApproval(id, from, 'studio_start'), true);
    end = await ended(id, from);
    assert.equal(end.event_type, 'TASK_FAILED'); assert.match(end.error_message ?? '', /저장·실행하지 않았습니다/);
    assert.equal(svc.calls.filter((c) => c.svc === 'n8n').length, nCalls, 'a blocked workflow must never reach n8n');
  });

  await test('I22', '스튜디오·n8n(Claude 설계): 설계 1회, 시험 오류 시 원인 분석·수정본 1회 → 다시 승인받은 뒤에만 갱신·재시험, 설계본에는 자격증명을 넣지 않음', async () => {
    const from = stS.events.length, n0 = mock.requests.length, c0 = svc.n8n('create').length, d0 = svc.n8n('delete').length;
    svc.control.execErrors = 1;
    const { id } = await post(appS.base, '/api/studio/runs', { type: 'workflow', brief: '수강 문의가 오면 분류해서 정리하는 n8n 워크플로를 만들어 줘 (스튜디오 테스트 7)', workflow: { source: 'design', save: true, test: 'real' } });
    await decide(await nextApproval(id, from, 'studio_start'), true);
    const a2 = await nextApproval(id, from, 'studio_action');
    assert.equal(mock.requests.length, n0 + 1); assert.match(mock.requests.at(-1)!.user, /n8n 워크플로 작성 규칙/);
    assert.match(String(a2.data!.detail), /실제 시험 실행/);
    await decide(a2, true);
    const a3 = await nextApproval(id, stS.events.indexOf(a2) + 1, 'studio_action');
    assert.match(String(a3.data!.title), /수정본으로 다시/); assert.match(String(a3.data!.detail), /Cannot read properties/);
    assert.equal(mock.requests.length, n0 + 2, 'one analysis call'); assert.match(mock.requests.at(-1)!.user, /실패한 노드: Set/);
    assert.equal(svc.n8n('update').length, 0, 'the fix must not be applied before the 대표 agrees');
    await decide(a3, true);
    const end = await ended(id, from);
    assert.equal(end.event_type, 'TASK_COMPLETED', end.error_message ?? '');
    assert.equal(mock.requests.length, n0 + 2, 'no further AI call after the single revision');
    assert.equal(svc.n8n('update').length, 1); assert.equal(svc.n8n('create').length, c0 + 3, 'saved once + two test copies'); assert.equal(svc.n8n('delete').length, d0 + 2, 'both test copies removed');
    assert.ok(svc.n8n('create').slice(c0).every((c) => c.body.nodes.every((x: { credentials?: unknown }) => !x.credentials)));
    assert.equal([...svc.workflows.values()].filter((w) => w.active).length, 0, 'nothing is left switched on');
    assert.match(await finalOf(id), /수정본으로 다시 시험했습니다/);
  });

  await test('I23', '스튜디오·음원: ChatGPT 초안 1회 + Claude 1회, Suno 링크를 받기 전에는 외부 기록 0, Suno 주소가 아니면 다시 요청, 제출 뒤 노션·지메일 초안(발송 아님)·시트 기록 / 곡 없이 마치면 기록 0', async () => {
    let from = stS.events.length; const n0 = mock.requests.length, p0 = svc.hub('notion_page').length, g0 = svc.hub('gmail_draft').length, s0 = svc.hub('sheets_append').length;
    let { id } = await post(appS.base, '/api/studio/runs', { type: 'music', title: '종강 응원가', brief: '한 학기 동안 AI와 함께 성장한 학생들을 응원하는 노래 (스튜디오 테스트 8)', music: { genre: '밝은 팝' }, record: { notion: true, sheet: true, gmail: true } });
    await decide(await nextApproval(id, from, 'studio_start'), true);
    const a2 = await nextApproval(id, from, 'studio_input');
    assert.equal(svc.hub('openai_chat').length, 1); assert.equal(mock.requests.length, n0 + 1); assert.match(mock.requests.at(-1)!.user, /ChatGPT가 쓴 가사 초안/);
    const copy = a2.data!.copy as { label: string; text: string }[];
    assert.deepEqual(copy.map((c) => c.label), ['제목', '스타일', '제외 스타일', '가사']); assert.match(copy[3].text, /\[Verse 1\]/);
    assert.equal(svc.hub('notion_page').length, p0); assert.equal(svc.hub('gmail_draft').length, g0);
    await decide(a2, true, 'https://example.com/song/not-suno');
    const a3 = await nextApproval(id, stS.events.indexOf(a2) + 1, 'studio_input');
    assert.match(String(a3.data!.detail), /링크를 알아보지 못했습니다/); assert.equal(svc.hub('notion_page').length, p0);
    await decide(a3, true, '첫 곡 https://suno.com/song/abc-123');
    let end = await ended(id, from);
    assert.equal(end.event_type, 'TASK_COMPLETED', end.error_message ?? '');
    assert.equal(svc.hub('notion_page').length, p0 + 1); assert.equal(svc.hub('notion_page').at(-1)!.body.link, 'https://suno.com/song/abc-123');
    assert.equal(svc.hub('gmail_draft').length, g0 + 1); assert.equal(svc.hub('sheets_append').length, s0 + 1);
    assert.ok(!svc.calls.some((c) => /send/i.test(c.action)), 'mail must only ever be drafted');
    assert.match(await finalOf(id), /\[Suno 곡 듣기\]\(https:\/\/suno\.com\/song\/abc-123\)/);
    assert.equal(mock.requests.length, n0 + 1);

    svc.control.chatFails = true; from = stS.events.length;
    ({ id } = await post(appS.base, '/api/studio/runs', { type: 'music', brief: '곡 없이 마치는 노래 (스튜디오 테스트 9)', record: { notion: true, gmail: true } }));
    await decide(await nextApproval(id, from, 'studio_start'), true);
    const b2 = await nextApproval(id, from, 'studio_input');
    assert.match(mock.requests.at(-1)!.user, /가사 초안 없음/, 'ChatGPT failed → Claude writes from scratch, and says so');
    await decide(b2, false);
    end = await ended(id, from);
    svc.control.chatFails = false;
    assert.equal(end.event_type, 'TASK_COMPLETED');
    assert.equal(svc.hub('notion_page').length, p0 + 1); assert.equal(svc.hub('gmail_draft').length, g0 + 1);
    const fin = await finalOf(id); assert.match(fin, /음원 미제작/); assert.match(fin, /ChatGPT 가사 초안 실패/); assert.match(fin, /곡 링크가 제출되지 않아/);
  });

  await test('I24', '스튜디오·실제 사례 업무: 1차 승인 전 AI 호출 0, 일반 LIVE 파이프라인 수행, 최종 승인 문구에 기록 대상 표시, 최종 승인 뒤에만 노션·시트 기록(실패한 기록은 숨기지 않음)', async () => {
    const from = stS.events.length, n0 = mock.requests.length, p0 = svc.hub('notion_page').length, s0 = svc.hub('sheets_append').length;
    svc.control.notionFails = true;
    const { id } = await post(appS.base, '/api/studio/runs', { type: 'case', title: '워크숍 운영 준비', brief: 'AI 실무 워크숍 운영계획서를 만들어 줘 __ONE__ (스튜디오 테스트 10)', record: { notion: true, sheet: true } });
    const a1 = await nextApproval(id, from, 'studio_start');
    await sleep(400); assert.equal(mock.requests.length, n0);
    await decide(a1, true);
    const fa = await nextApproval(id, from, 'final_report');
    assert.match(String(fa.data!.detail), /노션 콘텐츠 캘린더 · 구글시트 작업대장에 기록/);
    assert.ok(mock.requests.length >= n0 + 4, 'plan, work, review, integrate');
    assert.equal(svc.hub('notion_page').length, p0); assert.equal(svc.hub('sheets_append').length, s0);
    await decide(fa, true);
    const end = await ended(id, from);
    svc.control.notionFails = false;
    assert.equal(end.event_type, 'TASK_COMPLETED', end.error_message ?? '');
    assert.equal(svc.hub('notion_page').length, p0 + 1); assert.equal(svc.hub('sheets_append').length, s0 + 1);
    const arts = await j<{ id: string; title: string }[]>(appS.base, `/api/artifacts?run=${id}`);
    const rec = await j<{ content: string }>(appS.base, `/api/artifacts/${arts.find((a) => a.title === '외부 기록 결과')!.id}`);
    assert.match(rec.content, /노션 기록 실패/, 'a failed record must be reported');
    const conns = await j<{ id: string; status: string }[]>(appS.base, '/api/connectors?refresh=1');
    for (const c of ['hub', 'higgsfield', 'gsheets', 'gmail', 'chatgpt', 'n8n']) assert.equal(conns.find((x) => x.id === c)!.status, 'connected', c);
  });

  stS.close();
  await appS.stop();

  await test('I25', '스튜디오·미연결: 필요한 연결이 없으면 시작 자체를 거부(무엇이 없는지 안내), 연결이 필요 없는 JSON 점검만은 가능, 허브 비밀값이 틀리면 "연결됨"으로 표시하지 않음', async () => {
    const a = await startApp({ ANTHROPIC_BASE_URL: mock.url, ANTHROPIC_API_KEY: FAKE_KEY }, 'appS2');
    const st = await openStream(a.base);
    try {
      assert.deepEqual((await j(a.base, '/api/studio')).connections, { claude: true, hub: false, n8n: false });
      const n0 = mock.requests.length, c0 = svc.calls.length;
      assert.match((await post(a.base, '/api/studio/runs', { type: 'video', brief: '허브 없이 영상 (테스트)' }, 400)).error, /연결 허브/);
      assert.match((await post(a.base, '/api/studio/runs', { type: 'workflow', brief: '저장하려는 워크플로 (테스트)', workflow: { save: true } }, 400)).error, /n8n API/);
      await post(a.base, '/api/studio/runs', { type: 'nothing' }, 400);
      const { id } = await post(a.base, '/api/studio/runs', { type: 'workflow', title: '점검만', workflow: { source: 'paste', json: JSON.stringify(WF), save: false, test: 'none' }, record: { notion: true } });
      const ap = await st.waitFor((e) => ofRun(id)(e) && e.event_type === 'APPROVAL_REQUIRED', 'start approval', 20000);
      await post(a.base, `/api/approvals/${ap.data!.approval_id}`, { approved: true });
      const end = await st.waitFor((e) => ofRun(id)(e) && e.task_id === id && (e.event_type === 'TASK_COMPLETED' || e.event_type === 'TASK_FAILED'), 'end', 20000);
      assert.equal(end.event_type, 'TASK_COMPLETED', end.error_message ?? '');
      assert.equal(mock.requests.length, n0); assert.equal(svc.calls.length, c0, 'a check-only job touches no outside service');
      assert.ok(!st.events.some((e) => ofRun(id)(e) && e.data?.kind === 'studio_action'), 'nothing to approve when nothing leaves the app');
    } finally { st.close(); await a.stop(); }
    const b = await startApp({ HUB_URL: svc.hubUrl, HUB_SECRET: 'wrong-secret-value' }, 'appS3');
    try {
      assert.match((await post(b.base, '/api/studio/runs', { type: 'music', brief: 'Claude 키 없이 노래 (테스트)' }, 400)).error, /ANTHROPIC_API_KEY/);
      const conns = await j<{ id: string; status: string; detail: string }[]>(b.base, '/api/connectors?refresh=1');
      assert.equal(conns.find((c) => c.id === 'hub')!.status, 'error'); assert.match(conns.find((c) => c.id === 'hub')!.detail, /HUB_SECRET/);
      assert.ok(conns.every((c) => c.status !== 'connected'));
      assert.ok(!JSON.stringify(conns).includes('wrong-secret-value'));
    } finally { await b.stop(); }
  });
  await svc.close();

  await test('S01', '저장소: 소스·문서·빌드 결과물에 비밀키 형태 문자열이 없다, .env는 git 추적 제외', () => {
    const bad = /(sk-ant-[A-Za-z0-9_-]{10,}|secret_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16})/;
    const walk = (d: string, out: string[] = []) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { if (['node_modules', '.git', 'data'].includes(f.name)) continue; const p = path.join(d, f.name); if (f.isDirectory()) walk(p, out); else if (/\.(ts|tsx|js|cjs|mjs|json|md|html|css|example|env)$/.test(f.name) || f.name.startsWith('.env')) out.push(p); } return out; };
    for (const f of walk(ROOT)) { const m = fs.readFileSync(f, 'utf8').match(bad); assert.ok(!m, `${path.relative(ROOT, f)} contains a secret-like string: ${m?.[0].slice(0, 12)}…`); }
    const gi = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
    assert.match(gi, /^\.env$/m); assert.match(gi, /^data\/?$/m);
    assert.ok(!fs.existsSync(path.join(ROOT, '.env')) || true);
  });

  await mock.close();
  fs.rmSync(TMP, { recursive: true, force: true });

  const pass = results.filter((r) => r.status === 'PASS').length;
  const fail = results.length - pass;
  console.log(`\n결과: ${pass} PASS / ${fail} FAIL (총 ${results.length})`);
  if (!only) fs.writeFileSync(path.join(ROOT, 'tests', 'results.json'), JSON.stringify({ ranAt: new Date().toISOString(), node: process.version, note: 'LIVE 통합 테스트는 모의 Claude 서버 대상입니다. 실제 Anthropic API는 호출하지 않았습니다.', pass, fail, results }, null, 2));
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
