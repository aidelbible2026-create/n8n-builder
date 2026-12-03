#!/usr/bin/env node
/**
 * 한 번에 실행하기 — START-WINDOWS.bat / START-MAC.command / start.sh 가 이 파일을 부릅니다.
 *
 *   1) Node.js 버전 확인 (22.13 이상)
 *   2) 처음이면 필요한 프로그램 설치 (npm install)
 *   3) 화면 파일이 없거나 소스보다 오래됐으면 다시 만들기 (npm run build)
 *   4) 서버 시작 → 준비되면 브라우저 열기
 *
 * 옵션: --no-open (브라우저를 열지 않음) · --check (1~3까지만 하고 끝냄) · PORT=8790 (다른 포트)
 * 이 파일은 Node 내장 기능만 씁니다(설치 전에도 실행되어야 하므로).
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const WIN = process.platform === 'win32';
const say = (s = '') => console.log(s);
const step = (n, s) => say(`\n[${n}/4] ${s}`);
function fail(lines) {
  say('\n──────────────────────────────────────────────');
  for (const l of [].concat(lines)) say('  ' + l);
  say('──────────────────────────────────────────────');
  process.exit(1);
}

// ── 1) Node.js
step(1, 'Node.js 확인');
const [maj, min] = process.versions.node.split('.').map(Number);
if (maj < 22 || (maj === 22 && min < 13)) {
  fail([
    `지금 설치된 Node.js는 ${process.versions.node} 입니다. 22.13 이상이 필요합니다.`,
    'https://nodejs.org 에서 "LTS" 버전을 내려받아 설치한 뒤, 이 파일을 다시 실행해 주세요.',
  ]);
}
say(`  Node.js ${process.versions.node} — 사용할 수 있습니다.`);

/** npm 을 실행한다 (윈도우에서는 npm.cmd 이므로 셸을 거친다) */
function npm(argv, label) {
  const r = spawnSync('npm', argv, { cwd: ROOT, stdio: 'inherit', shell: WIN });
  if (r.error || r.status !== 0) {
    fail([
      `${label} 중에 문제가 생겼습니다.`,
      '인터넷 연결을 확인하고 이 파일을 다시 실행해 주세요.',
      '계속 안 되면 위에 나온 빨간 글씨(오류 내용)를 복사해 개발 도우미에게 보여 주세요.',
    ]);
  }
}

// ── 2) 필요한 프로그램
step(2, '필요한 프로그램 확인');
const needInstall = !fs.existsSync(path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'))
  || !fs.existsSync(path.join(ROOT, 'node_modules', 'vite'))
  || !fs.existsSync(path.join(ROOT, 'node_modules', 'express'));
if (needInstall) {
  say('  처음 실행입니다. 필요한 프로그램을 내려받습니다 (인터넷 필요, 1~3분).');
  npm(['install', '--no-fund', '--no-audit'], '프로그램 설치');
} else say('  이미 설치되어 있습니다.');

// ── 3) 화면 파일
step(3, '화면 파일 확인');
function newest(p) {
  let t = 0;
  let st;
  try { st = fs.statSync(p); } catch { return 0; }
  if (!st.isDirectory()) return st.mtimeMs;
  for (const name of fs.readdirSync(p)) t = Math.max(t, newest(path.join(p, name)));
  return t;
}
const distIndex = path.join(ROOT, 'dist', 'index.html');
const builtAt = fs.existsSync(distIndex) ? fs.statSync(distIndex).mtimeMs : 0;
const sourceAt = Math.max(...['src', 'shared', 'public', 'index.html', 'vite.config.ts'].map((p) => newest(path.join(ROOT, p))));
if (!builtAt || sourceAt > builtAt) {
  say(builtAt ? '  소스가 바뀌었습니다. 화면 파일을 다시 만듭니다 (약 10초).' : '  화면 파일을 만듭니다 (약 10초).');
  npm(['run', 'build'], '화면 파일 만들기');
} else say('  최신입니다.');

if (args.has('--check')) { say('\n준비가 끝났습니다. (--check: 서버는 시작하지 않았습니다)'); process.exit(0); }

// ── 4) 서버
step(4, '서버 시작');
function envPort() {
  if (process.env.PORT) return Number(process.env.PORT);
  try {
    const m = /^\s*PORT\s*=\s*(\d+)/m.exec(fs.readFileSync(path.join(ROOT, '.env'), 'utf8'));
    if (m) return Number(m[1]);
  } catch { /* .env 없음 */ }
  return 8787;
}
async function health(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1500) });
    const j = await r.json();
    return j && j.ok === true && ('liveAvailable' in j || j.authRequired === true);
  } catch { return false; }
}
const portFree = (port) => new Promise((res) => {
  const s = net.createServer();
  s.once('error', () => res(false));
  s.once('listening', () => s.close(() => res(true)));
  s.listen(port);
});
function openBrowser(url) {
  if (args.has('--no-open') || process.env.ADO_NO_OPEN) return;
  try {
    const [cmd, argv] = WIN ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
    const c = spawn(cmd, argv, { stdio: 'ignore', detached: true });
    c.on('error', () => {});
    c.unref();
  } catch { /* 브라우저를 못 열어도 주소는 화면에 나온다 */ }
}
function banner(url, extra) {
  say('\n══════════════════════════════════════════════════════════');
  say('  AI DIGITAL OFFICE 가 켜졌습니다.');
  say(`  브라우저 주소:  ${url}`);
  say('  사용 설명서:    ' + url + '/manual.html');
  say('  처음이라면:     위쪽 메뉴 [강의 시연] → [DEMO A 시작]');
  for (const l of extra) say('  ' + l);
  say('══════════════════════════════════════════════════════════\n');
}

let port = envPort();
if (await health(port)) {
  const url = `http://localhost:${port}`;
  banner(url, ['(이미 켜져 있어서 새로 켜지 않고 브라우저만 엽니다)']);
  openBrowser(url);
  process.exit(0);
}
if (!(await portFree(port))) {
  const wanted = port;
  let found = 0;
  for (let p = wanted + 1; p <= wanted + 12 && !found; p++) if (await portFree(p)) found = p;
  if (!found) fail([`${wanted}번 포트를 다른 프로그램이 쓰고 있고, 빈 포트를 찾지 못했습니다.`, '컴퓨터를 다시 켠 뒤 실행해 주세요.']);
  say(`  ${wanted}번 포트를 다른 프로그램이 쓰고 있어 ${found}번으로 켭니다.`);
  port = found;
}

const server = spawn(process.execPath, [path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'), 'server/index.ts'], {
  cwd: ROOT, stdio: 'inherit', env: { ...process.env, PORT: String(port) },
});
let stopping = false;
const stop = () => { if (stopping) return; stopping = true; say('\n서버를 끕니다…'); server.kill(); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
server.on('exit', (code) => {
  if (!stopping && code) fail(['서버가 멈췄습니다. 위에 나온 오류 내용을 확인해 주세요.']);
  process.exit(stopping ? 0 : code ?? 0);
});

const url = `http://localhost:${port}`;
let ready = false;
for (let i = 0; i < 80 && !ready && server.exitCode === null; i++) {
  await new Promise((r) => setTimeout(r, 500));
  ready = await health(port);
}
if (!ready) { stopping = true; server.kill(); fail(['서버가 40초 안에 준비되지 않았습니다.', '이 창을 닫고 다시 실행해 주세요.']); }
const hasKey = (() => { try { return /^\s*ANTHROPIC_API_KEY\s*=\s*\S+/m.test(fs.readFileSync(path.join(ROOT, '.env'), 'utf8')); } catch { return false; } })();
banner(url, [
  hasKey ? 'LIVE 모드: .env 에 API 키가 있습니다 (실제 AI 사용 · 비용 발생).' : 'API 키 없음: DEMO(시뮬레이션)와 REPLAY만 됩니다. 비용 0원.',
  '끄는 방법:      이 창에서 Ctrl + C  (또는 이 창 닫기)',
]);
openBrowser(url);
