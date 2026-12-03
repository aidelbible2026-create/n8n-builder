/**
 * 브라우저 실행 테스트 (실제 화면을 Chromium으로 구동).  `npm run build && npm run test:browser`
 *
 * - 모의 Claude 서버 + 앱 서버(빌드된 dist 제공)를 임시 데이터 폴더로 띄운 뒤,
 *   사용자가 하듯이 화면을 클릭해 DEMO / LIVE(모의 엔드포인트) / REPLAY를 끝까지 진행한다.
 * - 캐릭터의 실제 위치·동작을 매 시뮬레이션 스텝마다 기록해
 *   "이벤트에 따라 실제로 걸어가서 일한다 / 순간이동·벽 통과가 없다"를 수치로 확인한다.
 *
 * Playwright가 설치되어 있지 않으면 BLOCKED로 끝난다(전역 설치 경로: PLAYWRIGHT_PATH).
 * GPU가 없는 서버에서는 소프트웨어 렌더링이라 FPS가 매우 낮게 측정된다 — 성능 수치는 참고용이 아니다.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { startMockClaude } from './mock-claude-server';

const ROOT = path.resolve(import.meta.dirname, '..');
const SHOTS = path.join(ROOT, 'docs', 'screenshots');
const require2 = createRequire(import.meta.url);
const results: { id: string; name: string; status: 'PASS' | 'FAIL' | 'BLOCKED'; ms: number; error?: string; data?: unknown }[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const only = process.argv[2];

function loadPlaywright() {
  for (const p of [process.env.PLAYWRIGHT_PATH, 'playwright', '/opt/node-tools/node_modules/playwright'].filter(Boolean) as string[]) {
    try { return require2(p); } catch { /* next */ }
  }
  return null;
}

/** console/page errors of the browser page (shown with a failing test: a crashed React tree looks like a missing element) */
let pageErrors: string[] = [];
async function test(id: string, name: string, fn: () => Promise<unknown>) {
  if (only && !only.split(',').some((o) => id.startsWith(o))) return;
  const t0 = Date.now();
  try { const data = await fn(); results.push({ id, name, status: 'PASS', ms: Date.now() - t0, data }); console.log(`  ✓ ${id} ${name} (${((Date.now() - t0) / 1000).toFixed(1)}s)${data ? `\n      ${JSON.stringify(data)}` : ''}`); }
  catch (e) { const msg = e instanceof Error ? e.message : String(e); results.push({ id, name, status: 'FAIL', ms: Date.now() - t0, error: msg.slice(0, 800) }); console.log(`  ✗ ${id} ${name}\n      ${msg.split('\n').slice(0, 8).join('\n      ')}${pageErrors.length ? `\n      [page errors] ${pageErrors.slice(-3).join(' | ').slice(0, 700)}` : ''}`); }
}

/** Installed in the page: records what every character really does on every simulation sub-step. */
const MONITOR = `(() => {
  const w = window.__world, L = window.__layout, ids = ['ATLAS','LUMI','NOAH','CODE','PIXEL','CHECK'];
  const mk = () => ({ steps: 0, solidSteps: 0, maxStep: Object.fromEntries(ids.map((i) => [i, 0])), rooms: Object.fromEntries(ids.map((i) => [i, {}])), acts: Object.fromEntries(ids.map((i) => [i, {}])), minDesk: Object.fromEntries(ids.map((i) => [i, Object.fromEntries(ids.map((j) => [j, 99]))])), walked: Object.fromEntries(ids.map((i) => [i, 0])), ceoVisit: Object.fromEntries(ids.map((i) => [i, 99])), prev: {} });
  let m = mk();
  const roomOf = (x, z) => (L.ROOMS.find((r) => r.id !== 'OPEN' && x >= r.rect.x0 && x <= r.rect.x1 && z >= r.rect.z0 && z <= r.rect.z1) || { id: 'OPEN' }).id;
  if (!w.__monInstalled) {
    w.__monInstalled = true;
    const orig = w.onTick;
    w.onTick = (dt) => {
      orig(dt);
      m.steps++;
      for (const id of ids) {
        const c = w.chars[id], x = c.pos.x, z = c.pos.z, p = m.prev[id];
        if (p) { const d = Math.hypot(x - p.x, z - p.z); if (d > m.maxStep[id]) m.maxStep[id] = d; m.walked[id] += d; }
        m.prev[id] = { x, z };
        const room = roomOf(x, z);
        m.rooms[id][room] = (m.rooms[id][room] || 0) + 1;
        if (!c.isMoving) { const k = c.phase + ':' + c.activityNow + '@' + room; m.acts[id][k] = (m.acts[id][k] || 0) + 1; }
        if (c.phase === 'walking' && w.nav.isSolidWorld(x, z)) m.solidSteps++;
        for (const o of ids) { if (o === id) continue; for (const slot of [0, 1]) { const s = L.deskVisitSpot(o, slot); const d = Math.hypot(x - s.x, z - s.z); if (d < m.minDesk[id][o]) m.minDesk[id][o] = d; } }
        for (const s of L.CEO_VISIT) { const d = Math.hypot(x - s.x, z - s.z); if (d < m.ceoVisit[id]) m.ceoVisit[id] = d; }
      }
    };
  }
  window.__mon = { reset() { m = mk(); }, get() { const r = JSON.parse(JSON.stringify(m)); delete r.prev; return r; } };
})()`;

async function main() {
  const pw = loadPlaywright();
  if (!pw) { console.log('BLOCKED: Playwright를 찾을 수 없습니다. `npm i -D playwright && npx playwright install chromium` 후 다시 실행하세요.'); process.exit(3); }
  if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) { console.log('BLOCKED: dist가 없습니다. 먼저 `npm run build`를 실행하세요.'); process.exit(3); }
  fs.mkdirSync(SHOTS, { recursive: true });

  const mock = await startMockClaude(0);
  mock.control.latencyMs = 1200; // 실제 API처럼 약간 기다리게 해서 "작업 중" 동작이 화면에 보이도록
  mock.control.reviseCount = 1; mock.control.meeting = true;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-browser-'));
  const port = 18600 + Math.floor(Math.random() * 300);
  const log: string[] = [];
  const proc = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { cwd: ROOT, env: { ...process.env, NODE_ENV: 'production', PORT: String(port), DATA_DIR: tmp, ANTHROPIC_BASE_URL: mock.url, ANTHROPIC_API_KEY: 'mock-not-a-real-key-000' }, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stdout!.on('data', (d) => log.push(String(d))); proc.stderr!.on('data', (d) => log.push(String(d)));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* */ } await sleep(150); if (i === 99) throw new Error('app server did not start\n' + log.join('')); }

  const browser = await pw.chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const errors: string[] = [];
  pageErrors = errors;
  page.on('console', (m: { type(): string; text(): string }) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e: Error) => errors.push(`pageerror: ${e.message}`));
  const ev = <T,>(code: string) => page.evaluate(code) as Promise<T>;
  const shot = (name: string) => page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: 'jpeg', quality: 84 });
  const storeRun = () => ev<{ mode: string; status: string; progress: { done: number; total: number } | null } | null>(`(() => { const r = window.__store.getState().run; return r ? { mode: r.mode, status: r.status, progress: r.progress ?? null } : null; })()`);
  const eventTypes = () => ev<string[]>(`window.__store.getState().events.map((e) => e.event_type)`);
  const waitEvent = async (type: string, timeout: number) => { const t0 = Date.now(); while (Date.now() - t0 < timeout) { if ((await eventTypes()).includes(type)) return; await sleep(700); } throw new Error(`timeout waiting for ${type}; have: ${[...new Set(await eventTypes())].join(',')}`); };
  type Mon = { steps: number; solidSteps: number; maxStep: Record<string, number>; rooms: Record<string, Record<string, number>>; acts: Record<string, Record<string, number>>; minDesk: Record<string, Record<string, number>>; walked: Record<string, number>; ceoVisit: Record<string, number> };
  const mon = () => ev<Mon>('window.__mon.get()');
  /** Screenshot of the meeting: look through the meeting-room camera and wait until the participants really sit at the table. */
  const meetingShot = async (name: string, who: string[]) => {
    await page.click('.camera-bar button:has-text("회의실")');
    const seated = `(() => { const r = window.__layout.ROOMS.find((x) => x.id === 'MEETING_ROOM').rect; return ${JSON.stringify(who)}.every((id) => { const c = window.__world.chars[id]; return c.isSeated && c.pos.x >= r.x0 && c.pos.x <= r.x1 && c.pos.z >= r.z0 && c.pos.z <= r.z1; }); })()`;
    const t0 = Date.now();
    while (Date.now() - t0 < 40000 && !(await ev<boolean>(seated))) await sleep(800);
    const allSeated = await ev<boolean>(seated);
    await sleep(1500);
    await shot(name);
    // back to the automatic camera (if an approval window already covers the toolbar, switch through the same store action)
    await page.click('.camera-bar button:has-text("시네마틱")', { timeout: 6000 }).catch(() => ev(`(() => { window.__store.getState().set({ cameraMode: 'cinematic', autoCamera: true }); window.__world.setCameraMode('cinematic'); })()`));
    return allSeated;
  };

  const hasAct = (m: Mon, id: string, re: RegExp) => Object.keys(m.acts[id]).some((k) => re.test(k));
  const commonMotionChecks = (m: Mon) => {
    assert.equal(m.solidSteps, 0, 'a character walked through a wall or furniture');
    for (const [id, d] of Object.entries(m.maxStep)) assert.ok(d < 0.2, `${id} jumped ${d.toFixed(2)} m in one simulation step (teleport/slide)`);
  };

  try {
    await test('B01', '화면 로드: WebGL 3D 장면, 6명 이름표, 실사형 GLB 7종(대표+직원 6) 탑재·임시 모델 0, 콘솔 오류 없음', async () => {
      await page.goto(base, { waitUntil: 'load' });
      await page.waitForFunction('!!window.__world && !!window.__layout && !!window.__store', null, { timeout: 60000 });
      await ev(MONITOR);
      // the bundled realistic characters (public/assets/characters/*.glb) replace the temporary models once loaded
      await page.waitForFunction(`Object.values(window.__world.chars).every((c) => c.rigKind === 'glb') && window.__world.ceoRigKind === 'glb'`, null, { timeout: 240000 }).catch(() => {});
      await sleep(4000);
      const info = await ev<{ canvas: boolean; labels: string[]; proxy: number; glb: number; ceo: string; storeGlb: number; tabs: number; live: boolean; notice: boolean }>(`(() => ({ canvas: !!document.querySelector('.gl-host canvas'), labels: [...document.querySelectorAll('.agent-label .nm, .agent-label')].map((x) => x.textContent || ''), proxy: Object.values(window.__world.chars).filter((c) => c.rigKind === 'proxy').length, glb: Object.values(window.__world.chars).filter((c) => c.rigKind === 'glb').length, ceo: window.__world.ceoRigKind, storeGlb: Object.values(window.__store.getState().modelKinds).filter((k) => k === 'glb').length, tabs: document.querySelectorAll('.tabs .tab').length, live: window.__store.getState().liveAvailable, notice: !!document.querySelector('.model-notice') }))()`);
      assert.ok(info.canvas, 'no WebGL canvas');
      for (const n of ['ATLAS', 'LUMI', 'NOAH', 'CODE', 'PIXEL', 'CHECK']) assert.ok(info.labels.some((l) => l.includes(n)), `label ${n} missing`);
      assert.ok(info.labels.some((l) => l.includes('양일동')), 'CEO name tag missing');
      assert.equal(info.tabs, 12, 'top menu must have 12 items');
      assert.equal(info.glb, 6, 'all six employees must use the bundled realistic GLB models');
      assert.equal(info.ceo, 'glb', 'the CEO avatar must use its GLB model');
      assert.equal(info.proxy, 0);
      assert.equal(info.storeGlb, 6, 'the UI state must know the models are GLB');
      assert.equal(info.notice, false, 'the temporary-model notice must disappear only when no temporary model is on screen');
      assert.equal(info.live, true);
      await shot('01-overview-idle');
      assert.deepEqual(errors, [], 'console errors on load');
      return { glbModels: info.glb + 1, proxyModels: info.proxy };
    });

    await test('B02', 'DEMO 시나리오 A: 화면 조작으로 시작→직원 간 말풍선 대화(지시→대답)→회의→검증→승인 창(DEMO 표시)→승인→완료, 캐릭터가 실제로 이동', async () => {
      await page.click('.tabs .tab:has-text("업무 지시")');
      await page.click('.scenario >> nth=0');
      await page.click('.mode-pick label:has-text("DEMO")');
      await ev(`window.__engine.setSpeed(3)`);
      await ev('window.__world.bubbleLog.length = 0');
      await page.click('button.primary.big');
      await ev('window.__mon.reset()');
      await page.waitForSelector('.mode-strip', { timeout: 20000 });
      assert.match(await page.textContent('.mode-strip') ?? '', /DEMO/);
      assert.match(await page.textContent('.mode-badge') ?? '', /DEMO/);
      // speech bubbles between employees: pause the run at the first hand-over (bubbles stay up while paused) and look at it
      await ev(`(() => { window.__held = false; window.__holdTimer = setInterval(() => { const w = window.__world; const b = w.bubbleState().find((x) => x.speaker === 'ATLAS' && x.to && x.to !== 'CEO'); if (window.__held || !b) return; const a = w.chars.ATLAS.pos, l = w.chars[b.to].pos; /* prefer a hand-over where the two stand together (an employee may still be walking back from the lounge); the last one in any case */ const d = Math.hypot(a.x - l.x, a.z - l.z); if (d < 3.5 || b.to === 'PIXEL') { window.__held = true; window.__heldTo = b.to; window.__heldDist = d; window.__engine.pause(); } }, 40); })()`);
      { const t0 = Date.now(); while (Date.now() - t0 < 200000 && !(await ev<boolean>('window.__held'))) await sleep(500); }
      await ev('clearInterval(window.__holdTimer)');
      assert.ok(await ev<boolean>('window.__held'), 'ATLAS never showed a speech bubble while handing a task to an employee');
      await sleep(4000);
      assert.equal(await ev<boolean>('window.__world.holdBubbles'), true, 'a paused run keeps its speech bubbles on screen');
      const bubbleDom = await ev<{ who: string[]; lines: number; dots: number }>(`(() => ({ who: [...document.querySelectorAll('.speech-bubble.show .sb-to')].map((x) => x.textContent), lines: document.querySelectorAll('.talk-links line').length, dots: document.querySelectorAll('.talk-links circle').length }))()`);
      assert.ok(bubbleDom.who.some((w) => /^ATLAS → .+님께$/.test(w)), `the bubble must say who is talking to whom: ${bubbleDom.who.join(' | ')}`);
      assert.ok(bubbleDom.lines >= 1 && bubbleDom.dots >= 1, 'a dotted line joins the two people who are talking');
      // the automatic camera may be close on one desk: wherever the speaker is, the bubble stays inside the office view and clear of the toolbars
      const outside = await ev<string[]>(`(() => { const h = document.querySelector('.gl-host').getBoundingClientRect(); const bars = [...document.querySelectorAll('.run-header, .lecture-bar, .camera-bar, .edu-card')].map((e) => ({ c: e.className, r: e.getBoundingClientRect() })); const bad = []; for (const b of document.querySelectorAll('.speech-bubble.show')) { const r = b.getBoundingClientRect(); if (!r.width) continue; /* speaker behind the camera: not drawn at all */ const box = [r.left, r.top, r.right, r.bottom].map(Math.round).join(','); if (r.left < h.left - 1 || r.right > h.right + 1 || r.top < h.top - 1 || r.bottom > h.bottom + 1) bad.push('outside the view: ' + box + ' ' + b.textContent); for (const o of bars) if (!(r.right <= o.r.left || r.left >= o.r.right || r.bottom <= o.r.top || r.top >= o.r.bottom)) bad.push('behind ' + o.c + ': ' + box + ' ' + b.textContent); } return bad; })()`);
      assert.deepEqual(outside, [], 'a speech bubble is outside the office view or hidden behind a toolbar');
      // photograph the conversation from a camera that shows both people
      await ev(`(() => { const w = window.__world; window.__store.getState().set({ autoCamera: false, cameraMode: 'free' }); w.setCameraMode('free'); w.camTween = null; const b = w.bubbleState().find((x) => x.speaker === 'ATLAS' && x.to); const a = w.chars.ATLAS.pos, l = w.chars[b ? b.to : 'LUMI'].pos; const mx = (a.x + l.x) / 2, mz = (a.z + l.z) / 2; w.camera.position.set(mx + 1.0, 3.9, mz + 5.4); w.controls.target.set(mx, 2.1, mz); w.controls.update(); })()`);
      await sleep(5000);
      await shot('13-speech-bubbles');
      // nobody walks away while the run is paused: the two who were talking are still together (about 10 s later, at 3× speed)
      const stay = await ev<{ to: string; then: number; now: number }>(`(() => { const w = window.__world; const a = w.chars.ATLAS.pos, l = w.chars[window.__heldTo].pos; return { to: window.__heldTo, then: window.__heldDist, now: Math.hypot(a.x - l.x, a.z - l.z) }; })()`);
      if (stay.then < 3.5) assert.ok(stay.now < 3.5, `${stay.to} walked away from ATLAS while the run was paused (${stay.then.toFixed(1)} m → ${stay.now.toFixed(1)} m)`);
      await page.click('.camera-bar button:has-text("시네마틱")');
      // the toolbar switch hides every bubble at once and brings the feature back
      await page.click('.lecture-bar button:has-text("말풍선")');
      assert.equal(await ev<number>(`document.querySelectorAll('.speech-bubble.show').length + document.querySelectorAll('.talk-links line').length`), 0, 'bubbles off: nothing may stay on screen');
      await page.click('.lecture-bar button:has-text("말풍선")');
      await page.click('.lecture-bar button:has-text("재개")');
      await waitEvent('MEETING_STARTED', 120000);
      assert.ok(await meetingShot('02-demo-meeting', ['ATLAS', 'LUMI', 'NOAH']), 'DEMO: meeting participants must sit at the meeting table together');
      await page.waitForSelector('.modal', { timeout: 300000 });
      assert.match(await page.textContent('.modal-kind') ?? '', /DEMO/);
      const before = await storeRun();
      assert.notEqual(before!.status, 'completed');
      await shot('03-demo-approval');
      await page.click('.modal button.primary', { timeout: 30000 });
      await waitEvent('TASK_COMPLETED', 30000);
      const run = await storeRun();
      assert.equal(run!.mode, 'demo'); assert.equal(run!.status, 'completed'); assert.equal(run!.progress!.done, run!.progress!.total);
      const usage = await ev<{ calls: number; cost: number }>(`window.__store.getState().totals`);
      assert.equal(usage.calls, 0, 'DEMO must not count API calls'); assert.equal(usage.cost, 0);
      const m = await mon();
      commonMotionChecks(m);
      // every conversation on screen belongs to a work event of this run, in the order request → answer
      const said = await ev<{ speaker: string; to: string | null; text: string }[]>('window.__world.bubbleLog');
      const idx = (sp: string, to: string | null, re: RegExp) => said.findIndex((b) => b.speaker === sp && b.to === to && re.test(b.text));
      assert.ok(idx('CEO', 'ATLAS', /대학생을 위한 AI 교육 프로그램 기획/) >= 0, 'the CEO gives the instruction to ATLAS in a bubble');
      for (const [who, title] of [['LUMI', 'AI 교육 수요 및 사례 조사'], ['NOAH', '교육 프로그램 기획서 작성'], ['CODE', '참여 신청·운영 자동화 설계'], ['PIXEL', '홍보 포스터·PPT·쇼츠 기획']] as const) {
        const ask = idx('ATLAS', who, new RegExp(title));
        const answer = said.findIndex((b, i) => i > ask && b.speaker === who && b.to === 'ATLAS');
        assert.ok(ask >= 0 && answer > ask, `ATLAS must hand "${title}" to ${who} in a bubble and ${who} must answer (ask ${ask}, answer ${answer})`);
        assert.ok(idx(who, null, new RegExp(`${title}.*완료`)) > answer, `${who} reports the finished task`);
      }
      assert.ok(said.some((b) => b.speaker === 'CHECK' && b.to && /수정/.test(b.text)), 'CHECK asks for a revision in a bubble');
      assert.ok(said.some((b) => b.to === 'CEO' && /승인 부탁/.test(b.text)), 'the approval request is spoken to the CEO');
      assert.ok(m.ceoVisit.ATLAS < 0.6, `ATLAS never went to the CEO desk (min ${m.ceoVisit.ATLAS.toFixed(2)} m)`);
      assert.ok(m.rooms.ATLAS.MEETING_ROOM > 0, 'ATLAS never entered the meeting room');
      assert.ok(Object.keys(m.walked).filter((id) => m.walked[id] > 5).length >= 4, 'most agents should have walked');
      await page.waitForSelector('.story', { timeout: 15000 }); // outro appears after a completed run in education mode
      assert.match(await page.textContent('.story') ?? '', /설계하는 사람/);
      await page.click('.story button.primary', { timeout: 30000 });
      await ev(`window.__engine.reset()`);
      return { walkedMeters: Object.fromEntries(Object.entries(m.walked).map(([k, v]) => [k, +v.toFixed(1)])), maxStepM: +Math.max(...Object.values(m.maxStep)).toFixed(3) };
    });

    const dismissOverlay = async () => { await sleep(2500); await ev(`window.__store.getState().set({ overlay: null })`); };
    let liveRunId = '';
    await test('B03', 'LIVE(모의 엔드포인트): 실제 백엔드 이벤트에 따라 이동·착석·타이핑·회의·검증, 승인 전 미완료, 승인 후 완료', async () => {
      await dismissOverlay();
      // Real Claude calls take several seconds each; an instant mock would end the meeting before anyone can walk there.
      mock.control.latencyMs = 4000;
      // let some agents drift to the lounge first: a real instruction must pull them back to work
      await ev(`window.__world.simulate(70)`);
      const lounging = await ev<string[]>(`Object.entries(window.__director.debugQueues()).filter(([, q]) => String(q.cur).startsWith('lounge')).map(([id]) => id)`);
      await page.click('.tabs .tab:has-text("업무 지시")');
      await page.click('.scenario >> nth=0');
      await page.click('.mode-pick label:has-text("LIVE")');
      const n0 = mock.requests.length;
      await ev('window.__world.bubbleLog.length = 0');
      await page.click('button.primary.big');
      await ev('window.__mon.reset()');
      await page.waitForSelector('.mode-strip', { timeout: 20000 });
      const strip = await page.textContent('.mode-strip') ?? '';
      assert.match(strip, /LIVE/);
      assert.match(strip, /모의 엔드포인트/, 'LIVE against the mock server must be labelled as a mock endpoint, not as real Claude');
      // 1) instruction received → ATLAS walks to the CEO desk
      await waitEvent('PLANNING_STARTED', 60000);
      // 2) meeting
      await waitEvent('MEETING_STARTED', 120000);
      await waitEvent('AGENT_MESSAGE', 60000);
      const liveMeetingSeated = await meetingShot('04-live-meeting', ['ATLAS', 'LUMI', 'NOAH']);
      assert.ok(liveMeetingSeated, 'ATLAS, LUMI and NOAH must all be sitting at the meeting table at the same time while the meeting is running');
      const meetingUi = await ev<{ lines: number; agenda: string }>(`(() => { const m = window.__store.getState().meeting; return { lines: m.lines.length, agenda: m.agenda }; })()`);
      assert.ok(meetingUi.agenda.length > 0);
      // 3) work
      await waitEvent('RESEARCH_STARTED', 120000);
      await sleep(6000);
      await shot('05-live-working');
      await waitEvent('REVISION_REQUESTED', 240000);
      await page.waitForSelector('.modal', { timeout: 240000 });
      assert.match(await page.textContent('.modal-kind') ?? '', /LIVE/);
      assert.match(await page.textContent('.modal-body') ?? '', /모의 응답/, 'the approval window shows the actual final report produced by the backend');
      assert.ok(!(await eventTypes()).includes('TASK_COMPLETED'));
      await shot('06-live-approval');
      await page.click('.modal button.primary', { timeout: 30000 });
      await waitEvent('TASK_COMPLETED', 30000);
      const run = await storeRun();
      assert.equal(run!.mode, 'live'); assert.equal(run!.status, 'completed'); assert.equal(run!.progress!.done, 4);
      const totals = await ev<{ calls: number; input: number; output: number; cost: number }>(`window.__store.getState().totals`);
      const calls = mock.requests.length - n0;
      assert.equal(totals.calls, calls, `UI shows ${totals.calls} API calls, the endpoint really received ${calls}`);
      assert.ok(totals.input > 0 && totals.output > 0);
      await sleep(4000);
      const m = await mon();
      await dismissOverlay();
      commonMotionChecks(m);
      // LIVE: the bubbles quote the task titles of the plan the backend really made (mock endpoint here)
      const livePlan = await ev<{ agent: string; title: string }[]>(`window.__store.getState().events.filter((e) => e.event_type === 'TASK_ASSIGNED' && e.target_agents[0] !== e.agent_id).map((e) => ({ agent: e.target_agents[0], title: String(e.data.task_title) }))`);
      const liveSaid = await ev<{ speaker: string; to: string | null; text: string }[]>('window.__world.bubbleLog');
      assert.ok(livePlan.length >= 3, 'the live plan assigns tasks to several employees');
      for (const p of livePlan) assert.ok(liveSaid.some((b) => b.speaker === 'ATLAS' && b.to === p.agent && b.text.includes([...p.title].slice(0, 12).join(''))), `LIVE: no bubble for the real task "${p.title}" → ${p.agent}`);
      // the work drives the movement:
      assert.ok(m.ceoVisit.ATLAS < 0.6, `TASK_RECEIVED: ATLAS must walk to the CEO desk (min ${m.ceoVisit.ATLAS.toFixed(2)} m)`);
      if (process.env.DEBUG_TRACE) console.log((await ev<string[]>(`window.__director.debugTrace('')`)).filter((l) => /ATLAS|EV /.test(l)).join('\n'));
      for (const a of ['LUMI', 'NOAH', 'CODE', 'PIXEL']) assert.ok(m.minDesk.ATLAS[a] < 0.7, `TASK_ASSIGNED: ATLAS must walk to ${a}'s desk (min ${m.minDesk.ATLAS[a].toFixed(2)} m)`);
      for (const a of ['ATLAS', 'LUMI', 'NOAH']) assert.ok(hasAct(m, a, /^seated:(talking|listening|presenting|idle)@MEETING_ROOM/), `MEETING: ${a} must sit in the meeting room — saw ${Object.keys(m.acts[a]).join(', ')}`);
      for (const a of ['CODE', 'PIXEL']) assert.ok(!m.rooms[a].MEETING_ROOM, `${a} was not invited to the meeting but entered the room`);
      for (const a of ['LUMI', 'NOAH', 'CODE', 'PIXEL']) assert.ok(hasAct(m, a, /^seated:(typing|reading|writing)@OPEN/), `WORK: ${a} must sit at the desk and work — saw ${Object.keys(m.acts[a]).join(', ')}`);
      assert.ok(m.minDesk.NOAH.LUMI < 0.7, `COLLABORATION: NOAH must walk to LUMI's desk (min ${m.minDesk.NOAH.LUMI.toFixed(2)} m)`);
      assert.ok(m.minDesk.CHECK.LUMI < 0.7, `REVISION: CHECK must walk to LUMI's desk (min ${m.minDesk.CHECK.LUMI.toFixed(2)} m)`);
      const runs = await (await fetch(`${base}/api/runs`)).json() as { id: string; status: string }[];
      liveRunId = runs.find((r) => r.status === 'completed')!.id;
      return { apiCalls: calls, restingInLoungeAtStart: lounging, walkedMeters: Object.fromEntries(Object.entries(m.walked).map(([k, v]) => [k, +v.toFixed(1)])), maxStepM: +Math.max(...Object.values(m.maxStep)).toFixed(3), simSteps: m.steps };
    });

    await test('B04', 'REPLAY: 저장된 LIVE 실행을 프로젝트 관리 화면에서 재생, REPLAY로 표시, API 호출 0회', async () => {
      assert.ok(liveRunId, 'needs B03');
      await dismissOverlay();
      await page.click('.tabs .tab:has-text("프로젝트 관리")');
      await page.waitForSelector('.btn-cell button:has-text("재생")', { timeout: 20000 });
      assert.match(await page.textContent('.tbl >> nth=-1') ?? '', /모의 엔드포인트/);
      const n0 = mock.requests.length;
      await ev(`window.__engine.setSpeed(3)`);
      await page.click('.btn-cell button:has-text("재생")');
      await ev('window.__mon.reset()');
      await page.waitForSelector('.mode-strip', { timeout: 20000 });
      assert.match(await page.textContent('.mode-strip') ?? '', /REPLAY/);
      assert.match(await page.textContent('.mode-strip') ?? '', /모의 엔드포인트/);
      await waitEvent('MEETING_STARTED', 120000);
      await sleep(4000);
      await shot('07-replay');
      await waitEvent('TASK_COMPLETED', 300000);
      const run = await storeRun();
      assert.equal(run!.mode, 'replay');
      assert.equal(mock.requests.length, n0, 'REPLAY must not call the API');
      const modes = await ev<string[]>(`[...new Set(window.__store.getState().events.map((e) => e.mode))]`);
      assert.deepEqual(modes, ['replay']);
      await sleep(3000);
      const m = await mon();
      commonMotionChecks(m);
      assert.ok(m.rooms.ATLAS.MEETING_ROOM > 0);
      await ev(`window.__engine.reset()`);
      return { maxStepM: +Math.max(...Object.values(m.maxStep)).toFixed(3) };
    });

    await test('B05', '카메라 8종 전환·탭 12개 열기·직원 선택(인스펙터) 시 오류 없음, 사용 설명서(📖) 열림·그림 표시', async () => {
      const e0 = errors.length;
      await dismissOverlay();
      await ev(`window.__engine.reset()`);
      await page.click('.tabs .tab:has-text("실시간 관제")');
      await ev(`window.__world.onPick('LUMI')`);
      await page.waitForSelector('.inspector', { timeout: 10000 });
      assert.match(await page.textContent('.inspector') ?? '', /LUMI/);
      for (const label of ['전체', '자유', '추적', '클로즈업', '회의실', '대표실', '대표 시점', '시네마틱']) { await page.click(`.camera-bar button:has-text("${label}") >> nth=0`); await sleep(700); }
      await shot('08-closeup-inspector');
      await page.click('.camera-bar button:has-text("전체") >> nth=0');
      const tabs = await ev<string[]>(`[...document.querySelectorAll('.tabs .tab')].map((t) => t.textContent.replace(/\\d+$/, ''))`);
      for (const t of tabs) { await page.click(`.tabs .tab:has-text("${t}") >> nth=0`); await sleep(500); }
      await page.click('.tabs .tab:has-text("도구 연동")'); await sleep(1500);
      await shot('09-tools');
      await page.click('.tabs .tab:has-text("업무 지시")'); await sleep(1500);
      await shot('14-command-tab');
      // the easy user manual opens from the top bar and is served next to the app (works offline: no external script)
      assert.equal(await page.getAttribute('.manual-link', 'href'), 'manual.html');
      const manual = await browser.newPage({ viewport: { width: 1600, height: 900 } });
      const manualErrors: string[] = [];
      manual.on('pageerror', (e: Error) => manualErrors.push(e.message));
      await manual.goto(new URL('manual.html', page.url()).href, { waitUntil: 'load' });
      // pictures below the fold load lazily: ask for all of them and wait, so a missing file is really detected
      await manual.evaluate(() => Promise.all([...document.images].map((i) => { i.loading = 'eager'; return i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; }); })));
      const man = await manual.evaluate(() => ({ title: document.title, sections: document.querySelectorAll('main section[id]').length, toc: [...document.querySelectorAll('.toc a')].every((a) => !!document.querySelector(a.getAttribute('href')!)), images: [...document.images].map((i) => i.complete && i.naturalWidth > 0), scripts: document.scripts.length, overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 }));
      // …and on a phone: nothing may stick out of the screen (tables scroll inside their own box)
      await manual.setViewportSize({ width: 400, height: 800 });
      const phoneWide = await manual.evaluate(() => { const W = document.documentElement.clientWidth; return [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > W + 0.5 && !e.closest('.table-wrap')).map((e) => `${e.tagName}.${e.className}`).slice(0, 5); });
      assert.deepEqual(phoneWide, [], 'the manual must fit a phone screen');
      await manual.close();
      assert.match(man.title, /사용 설명서/);
      assert.ok(man.sections >= 12 && man.toc, 'every table-of-contents entry must lead to a section');
      assert.ok(man.images.length >= 6 && man.images.every(Boolean), 'manual screenshots must load');
      assert.equal(man.scripts, 0); assert.equal(man.overflow, false, 'the manual must not scroll sideways');
      assert.deepEqual(manualErrors, []);
      const connected = await ev<number>(`document.querySelectorAll('.conn-status.connected, .st-connected').length`);
      assert.equal(connected, 0, 'nothing may be shown as connected in this test environment');
      await page.click('.tabs .tab:has-text("실시간 관제")');
      assert.deepEqual(errors.slice(e0), [], 'console errors while switching views');
      return { tabs: tabs.length };
    });

    await test('B06', '길찾기 내구 테스트: 6명 × 20회 무작위 실제 목적지 — 전원 도착, 벽·가구 통과 0', async () => {
      await ev(`window.__soakTrials = 20`);
      const r = await ev<{ commands: number; arrived: number; solidSteps: number; marginSteps: number; overlapSteps: number; walkSteps: number; minPairDist: number; maxTravelTime: number; notArrived: unknown[] }>(fs.readFileSync(path.join(ROOT, 'tests', 'nav-soak.browser.js'), 'utf8'));
      assert.equal(r.arrived, r.commands, `not arrived: ${JSON.stringify(r.notArrived).slice(0, 300)}`);
      assert.equal(r.solidSteps, 0);
      assert.ok(r.overlapSteps / r.walkSteps < 0.01, `walking characters overlapped in ${r.overlapSteps}/${r.walkSteps} steps`);
      return { commands: r.commands, arrived: r.arrived, solidSteps: r.solidSteps, marginSteps: r.marginSteps, overlapSteps: r.overlapSteps, walkSteps: r.walkSteps, maxTravelTimeS: +r.maxTravelTime.toFixed(1) };
    });

    await test('B08', '미니맵·카메라 추적: 미니맵 점이 실제 캐릭터 위치를 따라가고, 미니맵 클릭으로 6명 선택, 추적 카메라가 걸어가는 직원을 따라간다', async () => {
      await dismissOverlay();
      await page.click('.tabs .tab:has-text("실시간 관제")');
      await ev(`window.__engine.reset()`);
      // world position → minimap client pixel, computed here independently from the app code
      const PROJ = `(id) => { const c = document.querySelector('.minimap canvas'); const r = c.getBoundingClientRect(); const F = window.__layout.FLOOR; const s = Math.min(r.width / (F.maxX - F.minX), r.height / (F.maxZ - F.minZ)); const ox = (r.width - (F.maxX - F.minX) * s) / 2, oz = (r.height - (F.maxZ - F.minZ) * s) / 2; const p = window.__world.positions()[id]; return { cx: ox + (p.x - F.minX) * s, cz: oz + (p.z - F.minZ) * s, left: r.left, top: r.top, x: p.x, z: p.z, yaw: p.yaw, s }; }`;
      // colours of the 9×9 minimap pixels around a point (the dot is a filled circle of radius ≥ 4 px)
      const HIST = `(q) => { const c = document.querySelector('.minimap canvas'); const k = c.width / c.clientWidth; const d = c.getContext('2d').getImageData(Math.round((q.cx - 4) * k), Math.round((q.cz - 4) * k), 9, 9).data; const h = {}; for (let i = 0; i < d.length; i += 4) { const key = d[i] + ',' + d[i + 1] + ',' + d[i + 2]; h[key] = (h[key] || 0) + 1; } return h; }`;
      // let everybody finish walking (the previous tests sent them around), then let the minimap redraw (≈1 FPS here)
      await ev(`window.__world.simulate(40)`);
      await sleep(3500);
      type P = { cx: number; cz: number; left: number; top: number; x: number; z: number; yaw: number; s: number };
      type H = Record<string, number>;
      // position and pixels are read in ONE page task, so nobody can move in between
      const SNAP = (id: string, at?: P) => `(() => { const q = (${PROJ})('${id}'); return { q, h: (${HIST})(${at ? JSON.stringify(at) : 'q'}) }; })()`;
      // the minimap is redrawn once per rendered frame (≈1 per second here): only read it while LUMI stands still,
      // otherwise the drawn dot lags behind her current position
      const settle = async () => { let a = await ev<P>(`(${PROJ})('LUMI')`); for (let i = 0; i < 30; i++) { await sleep(2500); const b = await ev<P>(`(${PROJ})('LUMI')`); if (Math.hypot(b.x - a.x, b.z - a.z) < 0.02) return; a = b; } throw new Error('LUMI never stood still'); };
      await settle();
      const s1 = await ev<{ q: P; h: H }>(SNAP('LUMI'));
      const p1 = s1.q;
      const dotColour = Object.entries(s1.h).sort((x, y) => y[1] - x[1])[0][0]; // the fill colour of LUMI's dot
      const near = (h: H) => { const [r, g, b] = dotColour.split(',').map(Number); return Object.entries(h).reduce((n, [k, v]) => { const [x, y, z] = k.split(',').map(Number); return n + (Math.abs(x - r) + Math.abs(y - g) + Math.abs(z - b) <= 24 ? v : 0); }, 0); };
      const dotBefore = near(s1.h);
      // send her to whichever of two real spots is farther away (she may already be resting in the lounge)
      await ev(`(() => { const c = window.__world.chars.LUMI, L = window.__layout; const far = [L.LOUNGE_SPOTS[0], L.CEO_VISIT[0]].sort((a, b) => Math.hypot(b.x - c.pos.x, b.z - c.pos.z) - Math.hypot(a.x - c.pos.x, a.z - c.pos.z))[0]; c.command({ spot: far, activity: 'idle', lookAt: null }); window.__world.simulate(40); })()`);
      await settle();
      const s2 = await ev<{ q: P; h: H }>(SNAP('LUMI'));
      const p2 = s2.q;
      const movedM = Math.hypot(p2.x - p1.x, p2.z - p1.z);
      assert.ok(movedM > 4, `LUMI should have walked across the office (moved ${movedM.toFixed(1)} m)`);
      const dotOldAfter = near((await ev<{ q: P; h: H }>(SNAP('LUMI', p1))).h);
      const dotNewAfter = near(s2.h);
      assert.ok(dotBefore >= 10, `LUMI's dot must be drawn at her position (dot-coloured pixels: ${dotBefore}/81)`);
      assert.ok(dotOldAfter <= 4, `the dot must leave the old position (dot-coloured pixels there: ${dotBefore} → ${dotOldAfter})`);
      assert.ok(dotNewAfter >= 10, `the dot must now be drawn at the new position (dot-coloured pixels there: ${dotNewAfter}/81)`);
      // clicking the minimap at each character's real position selects that character
      // (position lookup and click happen in one page task; the canvas must be the topmost element there, as for a real mouse)
      const picked: Record<string, string | null> = {};
      for (const id of ['ATLAS', 'LUMI', 'NOAH', 'CODE', 'PIXEL', 'CHECK']) {
        const r = await ev<{ top: boolean; selected: string | null }>(`(() => { const q = (${PROJ})('${id}'); const c = document.querySelector('.minimap canvas'); const x = q.left + q.cx, y = q.top + q.cz; const top = document.elementFromPoint(x, y) === c; c.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y, view: window })); return { top, selected: window.__store.getState().selected }; })()`);
        assert.ok(r.top, `the minimap must not be covered at ${id}'s position`);
        picked[id] = r.selected;
        assert.equal(picked[id], id, `clicking the minimap at ${id}'s position selected ${picked[id]}`);
        await sleep(300);
      }
      await shot('10-minimap');
      // camera tracking: the selected employee (CHECK, clicked last) is followed while walking away
      assert.equal(await ev<string>(`window.__store.getState().cameraMode`), 'follow');
      const CAMD = `(() => { const w = window.__world, c = w.chars.CHECK; return Math.hypot(w.controls.target.x - c.pos.x, w.controls.target.z - c.pos.z); })()`;
      const waitNear = async (label: string) => { const t0 = Date.now(); let d = 99; while (Date.now() - t0 < 60000) { d = await ev<number>(CAMD); if (d < 1.0) return d; await sleep(1000); } throw new Error(`${label}: camera target is ${d.toFixed(1)} m away from CHECK`); };
      const d0 = await waitNear('before walking');
      const jump = await ev<{ walked: number; gap: number }>(`(() => { const w = window.__world, c = w.chars.CHECK; const x0 = c.pos.x, z0 = c.pos.z; c.command({ spot: window.__layout.LOUNGE_SPOTS[2], activity: 'idle', lookAt: null }); w.simulate(30); return { walked: Math.hypot(c.pos.x - x0, c.pos.z - z0), gap: ${CAMD} }; })()`);
      assert.ok(jump.walked > 3 && jump.gap > 2.5, `CHECK should have walked away from the camera target (walked ${jump.walked.toFixed(1)} m, gap ${jump.gap.toFixed(1)} m)`);
      const d1 = await waitNear('after walking');
      await page.click('.camera-bar button:has-text("전체") >> nth=0');
      return { lumiMovedM: +movedM.toFixed(1), dotPixelsOf81: { atOldPositionBefore: dotBefore, atOldPositionAfter: dotOldAfter, atNewPositionAfter: dotNewAfter }, clickSelects: 6, follow: { targetGapBeforeM: +d0.toFixed(2), checkWalkedM: +jump.walked.toFixed(1), gapRightAfterWalkM: +jump.gap.toFixed(1), gapAfterCameraCaughtUpM: +d1.toFixed(2) } };
    });

    await test('B10', '직원 이름 변경: 직원 관리 화면에서 이름을 바꾸면 3D 이름표·명패·패널·로그에 즉시 반영, 업무 진행 중에도 변경 가능(순간이동 없음), 서버·새로고침 후 유지, 기본 이름 복원', async () => {
      await dismissOverlay();
      await ev(`window.__engine.reset()`);
      await ev(`window.__store.getState().set({ selected: null })`); // show the employee list, not one employee's inspector
      const names = () => ev<Record<string, string>>(`window.__store.getState().names`);
      const label = (id: string) => ev<string>(`window.__world.labels['${id}'].el.querySelector('b').textContent`);
      const rename = async (id: string, name: string) => {
        await page.click('.tabs .tab:has-text("직원 관리")');
        await page.fill('#name-' + id, name);
        await page.click(`.name-editor:has(#name-${id}) button.primary`);
      };
      const serverNames = async () => ((await (await fetch(`${base}/api/agent-names`)).json()) as { names: Record<string, string> }).names;
      assert.equal((await names()).LUMI, 'LUMI');

      // 1) rename while idle
      const plate0 = await ev<string>(`window.__world.office.nameplates.LUMI.map.uuid`);
      await ev('window.__mon.reset()');
      await rename('LUMI', '서연');
      await page.waitForFunction(`window.__store.getState().names.LUMI === '서연'`, null, { timeout: 20000 });
      assert.equal(await label('LUMI'), '서연', '3D name tag');
      assert.notEqual(await ev<string>(`window.__world.office.nameplates.LUMI.map.uuid`), plate0, 'the desk nameplate must be re-lettered');
      assert.equal((await serverNames()).LUMI, '서연', 'saved on the server');
      assert.match(await page.textContent('.staff-grid') ?? '', /서연/);
      await shot('11-rename-staff');
      commonMotionChecks(await mon()); // nobody jumps because of a rename
      assert.ok(await ev<boolean>(`!!window.__world.chars.LUMI && !window.__world.chars['서연']`), 'the system ID stays the key');

      // 2) a name that is already taken is refused
      await rename('NOAH', '서연');
      await page.waitForFunction(`/이미/.test(window.__store.getState().toast || '')`, null, { timeout: 15000, polling: 200 });
      assert.equal((await names()).NOAH, 'NOAH');

      // 3) rename in the middle of a DEMO run: the run goes on, nobody teleports, screens show the new names
      await page.click('.tabs .tab:has-text("강의 시연")');
      await page.click('button:has-text("DEMO A.")');
      await ev(`window.__engine.setSpeed(3)`);
      await ev('window.__mon.reset()');
      await waitEvent('TASK_ASSIGNED', 120000);
      const n0 = await ev<number>(`window.__store.getState().events.length`);
      await rename('ATLAS', '김민준');
      await page.waitForFunction(`window.__store.getState().names.ATLAS === '김민준'`, null, { timeout: 20000 });
      await page.click('.tabs .tab:has-text("실시간 관제")');
      await ev(`window.__store.getState().set({ selected: null })`);
      await page.waitForFunction(`window.__store.getState().events.length > ${n0} + 2`, null, { timeout: 120000 });
      assert.equal((await storeRun())?.status, 'in_progress', 'the run must keep going after a rename');
      assert.equal(await label('ATLAS'), '김민준');
      const ui = await ev<{ cards: string[]; cardText: string; logNames: string[]; logText: string; ids: string[] }>(`(() => ({
        cards: [...document.querySelectorAll('.agent-card .ac-name')].map((e) => e.textContent),
        cardText: [...document.querySelectorAll('.agent-card')].map((e) => e.textContent).join(' | '),
        logNames: [...new Set([...document.querySelectorAll('.log-row > b')].map((e) => e.textContent))],
        logText: [...document.querySelectorAll('.log-row .etext')].map((e) => e.textContent).join(' | '),
        ids: [...new Set(window.__store.getState().events.map((e) => e.agent_id))] }))()`);
      assert.ok(ui.cards.includes('김민준') && ui.cards.includes('서연') && !ui.cards.includes('ATLAS') && !ui.cards.includes('LUMI'), `right panel: ${ui.cards}`);
      assert.ok(!/(?<![A-Za-z0-9_-])(ATLAS|LUMI)(?![A-Za-z0-9_-])/.test(ui.cardText), `an employee card still shows an old name: ${ui.cardText.slice(0, 300)}`);
      assert.ok(ui.logNames.includes('김민준') && !ui.logNames.includes('ATLAS') && !ui.logNames.includes('LUMI'), `log names: ${ui.logNames}`);
      assert.ok(/서연에게/.test(ui.logText) && !/(?<![A-Za-z0-9_-])(ATLAS|LUMI)(?![A-Za-z0-9_-])/.test(ui.logText), `log text still shows an old name: ${ui.logText.slice(0, 300)}`);
      assert.ok(ui.ids.includes('ATLAS') && ui.ids.includes('LUMI') && !ui.ids.some((x) => /김민준|서연/.test(x)), 'recorded events keep the system IDs');
      await sleep(2500);
      await shot('12-rename-office');
      commonMotionChecks(await mon());

      // 4) the names survive a reload (server + this browser)
      await ev(`window.__engine.reset()`);
      await page.reload({ waitUntil: 'load' });
      await page.waitForFunction(`window.__world && window.__store && window.__world.labels && window.__world.labels.LUMI`, null, { timeout: 60000 });
      await dismissOverlay();
      assert.deepEqual([(await names()).ATLAS, (await names()).LUMI, await label('LUMI')], ['김민준', '서연', '서연']);
      await page.waitForFunction(`Object.values(window.__world.chars).every((c) => c.rigKind === 'glb') && window.__world.ceoRigKind === 'glb'`, null, { timeout: 240000 });
      await ev(MONITOR);

      // 5) back to the default names
      for (const id of ['ATLAS', 'LUMI']) {
        await page.click('.tabs .tab:has-text("직원 관리")');
        await page.click(`.name-editor:has(#name-${id}) button:has-text("기본 이름으로")`);
        await page.waitForFunction(`window.__store.getState().names['${id}'] === '${id}'`, null, { timeout: 20000 });
      }
      assert.deepEqual(await serverNames(), { ATLAS: 'ATLAS', LUMI: 'LUMI', NOAH: 'NOAH', CODE: 'CODE', PIXEL: 'PIXEL', CHECK: 'CHECK' });
      assert.equal(await label('ATLAS'), 'ATLAS');
      await page.click('.tabs .tab:has-text("실시간 관제")');
      return { renamedWhileIdle: 'LUMI→서연', renamedWhileRunning: 'ATLAS→김민준', duplicateRefused: true, keptAfterReload: true, restoredDefaults: true };
    });

    await test('B09', '오프라인 시연: 백엔드 서버·API 없이(정적 파일만) DEMO B를 화면 조작으로 시작→승인→완료, "서버 오프라인" 표시, API 응답 0건', async () => {
      // a bare static file server for dist: every /api request fails, exactly like a stopped backend
      const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.md': 'text/markdown' };
      let apiHits = 0;
      const dist = path.join(ROOT, 'dist');
      const srv = http.createServer((req, res) => {
        const u = decodeURIComponent((req.url ?? '/').split('?')[0]);
        if (u.startsWith('/api')) { apiHits++; req.socket.destroy(); return; }
        const f = path.normalize(path.join(dist, u === '/' ? 'index.html' : u));
        if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'content-type': MIME[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
      });
      await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
      const sport = (srv.address() as { port: number }).port;
      const p2 = await browser.newPage({ viewport: { width: 1600, height: 900 } });
      const e2: string[] = [];
      p2.on('pageerror', (e: Error) => e2.push(e.message));
      try {
        await p2.goto(`http://127.0.0.1:${sport}/`, { waitUntil: 'domcontentloaded' });
        await p2.waitForFunction('window.__world && window.__store && Object.keys(window.__world.chars).length === 6', null, { timeout: 60000 });
        // let the bundled character models finish loading (slow on this GPU-less machine) before operating the UI
        await p2.waitForFunction(`Object.values(window.__world.chars).every((c) => c.rigKind === 'glb') && window.__world.ceoRigKind === 'glb'`, null, { timeout: 240000 }).catch(() => {});
        await sleep(3000);
        assert.match(await p2.textContent('.conn') ?? '', /서버 오프라인/);
        if (await p2.$('.story')) await p2.evaluate(`window.__store.getState().set({ overlay: null })`);
        await p2.click('.tabs .tab:has-text("강의 시연")');
        await p2.click('button:has-text("DEMO B.")');
        await p2.evaluate(`window.__engine.setSpeed(4)`);
        await p2.waitForSelector('.mode-strip', { timeout: 20000 });
        assert.match(await p2.textContent('.mode-strip') ?? '', /DEMO/);
        await p2.waitForSelector('.modal', { timeout: 300000 });
        assert.match(await p2.textContent('.modal-kind') ?? '', /DEMO/);
        await p2.click('.modal button.primary', { timeout: 30000 });
        await p2.waitForFunction(`window.__store.getState().run && window.__store.getState().run.status === 'completed'`, null, { timeout: 60000 });
        const st = await p2.evaluate(`(() => { const S = window.__store.getState(); return { events: S.events.length, modes: [...new Set(S.events.map((e) => e.mode))], artifacts: S.artifacts.length, progress: S.run.progress, tokens: S.events.filter((e) => e.token_usage).length }; })()`) as { events: number; modes: string[]; artifacts: number; progress: { done: number; total: number }; tokens: number };
        assert.deepEqual(st.modes, ['demo']);
        assert.equal(st.tokens, 0, 'DEMO must not invent token usage');
        assert.ok(st.artifacts > 0 && st.progress.done === st.progress.total);
        assert.deepEqual(e2, [], 'page errors while offline');
        return { serverLabel: '서버 오프라인', apiRequestsAnswered: 0, apiRequestsAttempted: apiHits, events: st.events, artifacts: st.artifacts, progress: st.progress };
      } finally {
        await p2.close().catch(() => {});
        srv.close();
      }
    });

    await test('B11', '온라인 공개 모드(브라우저): 로그인 화면만 보임 → 틀린 코드 거부 → 회원 로그인(이름 표시, DEMO 시작 가능, 변경은 거부) → 로그아웃 → 대표 로그인(LIVE 가능)', async () => {
      const ADMIN = 'browser-admin-pass-01', CODE = 'class-2026';
      const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-browser-auth-'));
      const port2 = port + 301;
      const log2: string[] = [];
      const proc2 = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { cwd: ROOT, env: { ...process.env, NODE_ENV: 'production', PUBLIC_MODE: '1', PORT: String(port2), DATA_DIR: tmp2, ADMIN_PASSWORD: ADMIN, MEMBER_CODE: CODE, SESSION_SECRET: 'browser-test-secret', ANTHROPIC_BASE_URL: mock.url, ANTHROPIC_API_KEY: 'mock-not-a-real-key-000' }, stdio: ['ignore', 'pipe', 'pipe'] });
      proc2.stdout!.on('data', (d) => log2.push(String(d))); proc2.stderr!.on('data', (d) => log2.push(String(d)));
      const base2 = `http://127.0.0.1:${port2}`;
      for (let i = 0; i < 100; i++) { try { if ((await fetch(`${base2}/api/health`)).ok) break; } catch { /* */ } await sleep(150); if (i === 99) throw new Error('auth server did not start\n' + log2.join('')); }
      const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });   // its own cookies
      const p3 = await ctx.newPage();
      const e3: string[] = [];
      p3.on('pageerror', (e: Error) => e3.push(e.message));
      const appReady = () => p3.waitForFunction('window.__world && window.__store && window.__store.getState().user', null, { timeout: 90000 });
      try {
        // 1) before login: only the login page — the office is not sent to the browser at all
        await p3.goto(`${base2}/`, { waitUntil: 'domcontentloaded' });
        assert.match(await p3.title(), /로그인/);
        assert.equal(await p3.evaluate('typeof window.__world'), 'undefined');
        assert.equal(await p3.evaluate(`document.querySelectorAll('script[src]').length`), 0, 'the app bundle must not be served before login');
        await p3.fill('#name', '김학생'); await p3.fill('#code', '••••••••••');
        await p3.screenshot({ path: path.join(SHOTS, '15-online-login.jpg'), type: 'jpeg', quality: 84 });
        // 2) a wrong code is refused with a plain message
        await p3.fill('#code', 'wrong-code'); await p3.click('#go');
        await p3.waitForFunction(`document.getElementById('msg').textContent.length > 0`, null, { timeout: 15000 });
        const wrongMsg = await p3.textContent('#msg') ?? '';
        assert.match(wrongMsg, /맞지 않|틀렸|확인/);
        // 3) member
        await p3.fill('#code', CODE); await p3.click('#go');
        await appReady();
        const member = await p3.evaluate(`(() => { const S = window.__store.getState(); return { user: S.user, authRequired: S.authRequired, live: S.liveAvailable }; })()`) as { user: { name: string; role: string }; authRequired: boolean; live: boolean };
        assert.deepEqual(member.user, { name: '김학생', role: 'member' }); assert.equal(member.authRequired, true); assert.equal(member.live, false);
        assert.match(await p3.textContent('.user-chip') ?? '', /김학생/);
        assert.match(await p3.textContent('.conn') ?? '', /회원/);
        // a member cannot change the shared office (asked through the same helper the screen uses)
        const denied = await p3.evaluate(`fetch('/api/agents/LUMI/name', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: '서연' }) }).then(async (r) => ({ status: r.status, error: (await r.json()).error }))`) as { status: number; error: string };
        assert.equal(denied.status, 403); assert.match(denied.error, /대표/);
        // …but can start a DEMO, which runs in this browser only
        if (await p3.$('.story')) await p3.evaluate(`window.__store.getState().set({ overlay: null })`);
        await p3.click('.tabs .tab:has-text("강의 시연")');
        await p3.click('button:has-text("DEMO A.")');
        await p3.waitForSelector('.mode-strip', { timeout: 30000 });
        assert.match(await p3.textContent('.mode-strip') ?? '', /DEMO/);
        await p3.waitForFunction(`window.__store.getState().events.some((e) => e.event_type === 'TASK_RECEIVED')`, null, { timeout: 60000 });
        const serverRuns = await p3.evaluate(`fetch('/api/runs').then((r) => r.json()).then((j) => j.length)`) as number;
        assert.equal(serverRuns, 0, 'a member DEMO must not create anything on the server');
        // 4) logout → login page again
        await p3.click('.user-chip button');
        await p3.waitForFunction(`document.title.includes('로그인')`, null, { timeout: 30000 });
        assert.equal((await fetch(`${base2}/api/agents`)).status, 401);
        // 5) the CEO
        await p3.click('#t-admin'); await p3.fill('#password', ADMIN); await p3.click('#go');
        await appReady();
        const admin = await p3.evaluate(`(() => { const S = window.__store.getState(); return { user: S.user, live: S.liveAvailable }; })()`) as { user: { name: string; role: string }; live: boolean };
        assert.equal(admin.user.role, 'admin'); assert.equal(admin.live, true, 'the CEO gets LIVE when the server has a key');
        assert.match(await p3.textContent('.user-chip') ?? '', /대표/);
        assert.deepEqual(e3, [], 'page errors in login mode');
        assert.ok(!log2.join('').includes(ADMIN) && !log2.join('').includes(CODE), 'secrets must not reach the server log');
        return { wrongCodeMessage: wrongMsg, member: member.user, memberLive: member.live, memberChange: denied.status, adminLive: admin.live };
      } finally {
        await ctx.close().catch(() => {});
        proc2.kill('SIGTERM');
        fs.rmSync(tmp2, { recursive: true, force: true });
      }
    });

    await test('B07', '성능 측정(참고): 이 환경의 FPS — GPU 없는 소프트웨어 렌더링', async () => {
      await sleep(3000);
      const fps = await ev<number>('window.__world.fps');
      const gl = await ev<string>(`(() => { const c = document.createElement('canvas').getContext('webgl2'); const e = c && c.getExtension('WEBGL_debug_renderer_info'); return e ? c.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown'; })()`);
      return { fps: +fps.toFixed(1), renderer: gl, note: '실제 GPU에서의 FPS는 이 수치와 무관 — 강의용 PC에서 별도 측정 필요' };
    });
  } finally {
    await browser.close().catch(() => {});
    proc.kill('SIGTERM');
    await mock.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  const pass = results.filter((r) => r.status === 'PASS').length;
  const fail = results.length - pass;
  console.log(`\n결과: ${pass} PASS / ${fail} FAIL (총 ${results.length})`);
  // Full run → write the result file. Partial run (e.g. `B01,B08`) → update only those tests in the existing file,
  // each keeping its own time stamp, so the file always shows the latest actual result of every test.
  const file = path.join(ROOT, 'tests', 'results-browser.json');
  const stamped = results.map((r) => ({ ...r, ranAt: new Date().toISOString() }));
  let merged = stamped;
  if (only && fs.existsSync(file)) {
    const prev = (JSON.parse(fs.readFileSync(file, 'utf8')).results ?? []) as (typeof stamped);
    merged = [...prev.filter((r) => !stamped.some((n) => n.id === r.id)), ...stamped].sort((x, y) => x.id.localeCompare(y.id));
  }
  if (!only || fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify({ ranAt: new Date().toISOString(), note: 'LIVE는 모의 Claude 서버 대상. GPU 없는 헤드리스 Chromium(SwiftShader)에서 실행. 각 테스트의 ranAt은 그 테스트를 마지막으로 실행한 시각.', pass: merged.filter((r) => r.status === 'PASS').length, fail: merged.filter((r) => r.status !== 'PASS').length, results: merged }, null, 2));
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
