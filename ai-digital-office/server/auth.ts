import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { audit } from './db';

/**
 * 온라인 공개 모드의 로그인.
 *
 * 기본(내 PC에서 실행)은 로그인이 없다. 서버 환경변수 ADMIN_PASSWORD 를 넣으면 "로그인 필수"가 되어
 * 화면 파일과 모든 API가 로그인한 사람에게만 열린다.
 *
 *   대표(관리자)  ADMIN_PASSWORD 로 로그인 — 모든 기능
 *   회원          이름 + MEMBER_CODE(대표가 알려 주는 회원 코드)로 로그인 — 보기, DEMO·REPLAY 시연
 *                 (서버 기록을 바꾸는 일과 비용이 드는 LIVE는 대표만. MEMBER_CAN_LIVE=1 이면 회원도 LIVE 시작 가능)
 *
 * 로그인 상태는 서명된 쿠키에만 담는다(서버에 저장하지 않음). 무료 서버는 잠들 때 디스크가 지워지므로
 * 회원 목록을 DB에 두면 매번 사라진다 — 그래서 "회원 코드" 방식이다. 비밀번호·코드는 쿠키·로그·응답에 넣지 않는다.
 */
export type Role = 'admin' | 'member';
export interface SessionUser { name: string; role: Role }

const env = (k: string) => (process.env[k] ?? '').trim();
const ADMIN_PASSWORD = env('ADMIN_PASSWORD');
const MEMBER_CODE = env('MEMBER_CODE');
const onPublicHost = /^(1|true)$/i.test(env('PUBLIC_MODE')) || !!env('RENDER') || !!env('KOYEB_APP_NAME') || !!env('RAILWAY_ENVIRONMENT') || !!env('FLY_APP_NAME') || !!env('SPACE_ID');

export const auth = {
  required: !!ADMIN_PASSWORD,
  memberLogin: !!ADMIN_PASSWORD && !!MEMBER_CODE,
  memberCanLive: /^(1|true|yes|on)$/i.test(env('MEMBER_CAN_LIVE')),
  onPublicHost,
};

/** Refuse to run in an unsafe way: never open on a public host without a login, never with a guessable password. */
export function authStartupProblem(): string | null {
  if (onPublicHost && !ADMIN_PASSWORD) return '공개 서버에서는 로그인이 꼭 필요합니다. 서버 환경변수 ADMIN_PASSWORD(대표 비밀번호, 10자 이상)를 설정해 주세요.';
  if (ADMIN_PASSWORD && ADMIN_PASSWORD.length < 10) return 'ADMIN_PASSWORD(대표 비밀번호)는 10자 이상이어야 합니다.';
  if (ADMIN_PASSWORD && MEMBER_CODE && MEMBER_CODE.length < 6) return 'MEMBER_CODE(회원 코드)는 6자 이상이어야 합니다.';
  if (ADMIN_PASSWORD && MEMBER_CODE && MEMBER_CODE === ADMIN_PASSWORD) return 'MEMBER_CODE(회원 코드)는 대표 비밀번호와 달라야 합니다.';
  return null;
}

// Sessions survive a restart only when SESSION_SECRET is set; otherwise everyone simply logs in again.
// The signing key also depends on the two secrets, so changing the 대표 password or the member code logs everyone out at once.
const SECRET = crypto.createHmac('sha256', env('SESSION_SECRET') || crypto.randomBytes(32).toString('hex'))
  .update(`${ADMIN_PASSWORD}\n${MEMBER_CODE}`).digest('hex');
const COOKIE = 'ado_session';
const HOURS = 12;

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
const sign = (payload: string) => crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
/** constant-time comparison that does not leak the length either */
function same(a: string, b: string) {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function makeToken(u: SessionUser) {
  const payload = b64(JSON.stringify({ n: u.name, r: u.role, e: Date.now() + HOURS * 3600_000 }));
  return `${payload}.${sign(payload)}`;
}
function readToken(token: string | undefined): SessionUser | null {
  if (!token) return null;
  const [payload, mac] = token.split('.');
  if (!payload || !mac || !same(mac, sign(payload))) return null;
  try {
    const j = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { n: string; r: Role; e: number };
    if (typeof j.e !== 'number' || j.e < Date.now() || (j.r !== 'admin' && j.r !== 'member') || typeof j.n !== 'string') return null;
    return { name: j.n, role: j.r };
  } catch { return null; }
}
function cookieOf(req: Request) {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
  }
  return undefined;
}
const isHttps = (req: Request) => req.secure || req.headers['x-forwarded-proto'] === 'https';
function setCookie(req: Request, res: Response, value: string, maxAgeSec: number) {
  res.setHeader('Set-Cookie', `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${isHttps(req) ? '; Secure' : ''}`);
}

export function userOf(req: Request): SessionUser | null {
  if (!auth.required) return { name: '대표', role: 'admin' }; // local mode: the person at the PC is the CEO
  return readToken(cookieOf(req));
}

/** a member's display name: plain text only, at most 20 characters */
export function cleanMemberName(raw: unknown) {
  const s = String(raw ?? '').replace(/[\u0000-\u001f\u007f<>"'`{}[\]\\|&]/g, '').replace(/\s+/g, ' ').trim();
  return [...s].slice(0, 20).join('');
}

// ── too many wrong passwords from one address → wait (stops guessing)
const tries = new Map<string, { n: number; until: number }>();
const WINDOW_MS = 10 * 60_000;
// Counted per role: a classroom often shares one address, and students mistyping the class code must not lock the 대표 out.
const MAX_TRIES: Record<Role, number> = { admin: 8, member: 30 };
const ipOf = (req: Request, role: Role) => `${role}|${req.ip ?? req.socket.remoteAddress ?? 'unknown'}`;
function blocked(ip: string) {
  const t = tries.get(ip);
  if (!t) return false;
  if (t.until < Date.now()) { tries.delete(ip); return false; }
  return t.n >= MAX_TRIES[ip.startsWith('admin|') ? 'admin' : 'member'];
}
function failed(ip: string) {
  const t = tries.get(ip);
  if (!t || t.until < Date.now()) tries.set(ip, { n: 1, until: Date.now() + WINDOW_MS });
  else t.n++;
  if (tries.size > 5000) for (const [k, v] of tries) if (v.until < Date.now()) tries.delete(k);
}

export function login(req: Request, res: Response) {
  if (!auth.required) return res.json({ ok: true, authRequired: false, user: userOf(req) });
  const body = (req.body ?? {}) as { role?: string; password?: unknown; name?: unknown; code?: unknown };
  const ip = ipOf(req, body.role === 'admin' ? 'admin' : 'member');
  if (blocked(ip)) return res.status(429).json({ error: '로그인을 여러 번 틀렸습니다. 10분 뒤에 다시 해 주세요.' });
  let user: SessionUser | null = null;
  if (body.role === 'admin') {
    if (typeof body.password === 'string' && same(body.password, ADMIN_PASSWORD)) user = { name: '대표', role: 'admin' };
  } else {
    const name = cleanMemberName(body.name);
    if (!auth.memberLogin) return res.status(403).json({ error: '회원 로그인이 아직 열려 있지 않습니다. 대표에게 문의해 주세요.' });
    if ([...name].length < 2) return res.status(400).json({ error: '이름을 2자 이상 적어 주세요.' });
    if (typeof body.code === 'string' && same(body.code.trim(), MEMBER_CODE)) user = { name, role: 'member' };
  }
  if (!user) {
    failed(ip);
    audit('SYSTEM', 'auth.login_failed', body.role === 'admin' ? 'admin' : 'member', '');
    return res.status(401).json({ error: body.role === 'admin' ? '대표 비밀번호가 맞지 않습니다.' : '회원 코드가 맞지 않습니다.' });
  }
  tries.delete(ip);
  setCookie(req, res, makeToken(user), HOURS * 3600);
  audit(user.role === 'admin' ? 'CEO' : 'SYSTEM', 'auth.login', user.role, user.role === 'member' ? user.name : '');
  res.json({ ok: true, authRequired: true, user });
}

export function logout(req: Request, res: Response) {
  setCookie(req, res, '', 0);
  res.json({ ok: true });
}

export function me(req: Request, res: Response) {
  res.json({ authRequired: auth.required, memberLogin: auth.memberLogin, user: userOf(req), memberCanLive: auth.memberCanLive });
}

/** what a member may do besides reading: nothing that changes the shared office, unless LIVE was opened to members */
function memberMay(req: Request) {
  if (req.method === 'GET' || req.method === 'HEAD') {
    if (req.path === '/api/audit') return false;                              // who logged in, what the 대표 did
    if (req.path === '/api/connectors' && req.query.refresh) return false;    // a refresh contacts external services
    return true;
  }
  if (auth.memberCanLive && req.method === 'POST' && req.path === '/api/runs') return true;
  return false;
}

/** Gate for everything except the login endpoints and the health check. */
export function guard(req: Request, res: Response, next: NextFunction) {
  if (!auth.required) return next();
  const p = req.path;
  if (p === '/api/health' || p.startsWith('/api/auth/')) return next();
  const user = userOf(req);
  if (!user) {
    if (p.startsWith('/api/')) return res.status(401).json({ error: '로그인이 필요합니다.', authRequired: true });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(p === '/' || p === '/index.html' ? 200 : 401).type('html').send(LOGIN_PAGE());
  }
  if (user.role === 'member' && p.startsWith('/api/') && !memberMay(req)) {
    return res.status(403).json({ error: '대표(관리자)만 할 수 있는 일입니다. 회원은 보기와 DEMO·REPLAY 시연을 할 수 있습니다.' });
  }
  next();
}

// ───────────────────────── login page (served instead of the app until someone has logged in)
const LOGIN_PAGE = () => `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>AI DIGITAL OFFICE — 로그인</title>
<style>
*{box-sizing:border-box}html,body{height:100%}
body{margin:0;background:#070d19;color:#e8edf5;font:16px/1.6 "Apple SD Gothic Neo","Malgun Gothic","Noto Sans KR",system-ui,sans-serif;display:grid;place-items:center;padding:16px}
main{width:100%;max-width:25rem;background:#101a2d;border:1px solid #26344d;border-radius:16px;padding:1.6rem 1.5rem 1.4rem}
h1{font-size:1.35rem;letter-spacing:.06em;margin:0}p.sub{margin:.2rem 0 1.2rem;color:#9eabc1;font-size:.95rem}
.tabs{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:1rem}
.tabs button{padding:.55rem;border-radius:10px;border:1px solid #26344d;background:transparent;color:#9eabc1;font:inherit;font-weight:700;cursor:pointer}
.tabs button[aria-selected=true]{background:#0b3a5c;border-color:#38bdf8;color:#fff}
label{display:block;font-size:.9rem;color:#c5cfdf;margin:.7rem 0 .25rem}
input{width:100%;padding:.65rem .75rem;border-radius:10px;border:1px solid #33435f;background:#0a1220;color:#fff;font:inherit}
input:focus-visible,button:focus-visible{outline:3px solid #38bdf8;outline-offset:2px}
button.go{width:100%;margin-top:1.1rem;padding:.75rem;border:0;border-radius:10px;background:#0369a1;color:#fff;font:inherit;font-weight:800;cursor:pointer}
button.go:disabled{opacity:.6;cursor:wait}
#msg{min-height:1.5rem;margin:.8rem 0 0;color:#fca5a5;font-size:.95rem}
small{display:block;margin-top:1rem;color:#7f8ca3;font-size:.85rem}
</style></head><body><main>
<h1>AI DIGITAL OFFICE</h1><p class="sub">로그인한 사람만 들어올 수 있습니다.</p>
<div class="tabs" role="tablist">
  <button type="button" role="tab" id="t-member" aria-selected="true">회원</button>
  <button type="button" role="tab" id="t-admin" aria-selected="false">대표</button>
</div>
<form id="f" autocomplete="on">
  <div id="member">
    <label for="name">이름</label><input id="name" name="name" maxlength="20" autocomplete="nickname" ${auth.memberLogin ? '' : 'disabled'}>
    <label for="code">회원 코드</label><input id="code" name="code" type="password" autocomplete="off" ${auth.memberLogin ? '' : 'disabled'}>
  </div>
  <div id="admin" hidden>
    <label for="password">대표 비밀번호</label><input id="password" name="password" type="password" autocomplete="current-password">
  </div>
  <button class="go" id="go">들어가기</button>
  <p id="msg" role="alert">${auth.memberLogin ? '' : '회원 로그인은 아직 열려 있지 않습니다. 대표만 들어올 수 있습니다.'}</p>
</form>
<small>회원 코드는 대표(담당 교수)에게 받으세요. 회원은 사무실 보기와 DEMO·REPLAY 시연을 할 수 있습니다.</small>
</main>
<script>
(function(){
  var role='member',$=function(i){return document.getElementById(i)};
  function pick(r){role=r;$('t-member').setAttribute('aria-selected',r==='member');$('t-admin').setAttribute('aria-selected',r==='admin');$('member').hidden=r!=='member';$('admin').hidden=r!=='admin';$('msg').textContent='';(r==='admin'?$('password'):$('name')).focus();}
  $('t-member').onclick=function(){pick('member')};$('t-admin').onclick=function(){pick('admin')};
  $('f').onsubmit=function(e){e.preventDefault();$('go').disabled=true;$('msg').textContent='';
    var body=role==='admin'?{role:'admin',password:$('password').value}:{role:'member',name:$('name').value,code:$('code').value};
    fetch('/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),credentials:'same-origin'})
      .then(function(r){return r.json().then(function(j){return{ok:r.ok,j:j}})})
      .then(function(x){if(x.ok){location.replace('/')}else{$('msg').textContent=x.j.error||'로그인하지 못했습니다.';$('go').disabled=false}})
      .catch(function(){$('msg').textContent='서버에 연결하지 못했습니다. 잠시 뒤 다시 해 주세요.';$('go').disabled=false});
  };
})();
</script></body></html>`;
