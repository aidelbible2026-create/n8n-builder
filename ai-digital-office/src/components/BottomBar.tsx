import { useEffect, useRef, useState } from 'react';
import { useNames, useStore } from '../state/store';
import { api } from '../state/engine';
import { AGENT_IDS } from '../../shared/types';
import { AGENTS, agentLabel, withAgentNames } from '../../shared/agents';
import { DESKS, FLOOR, FURNITURE, ROOMS, WALLS } from '../office3d/layout';
import { STATUS_COLOR } from '../office3d/world';
import { EVENT_LABEL_KO, fmtKrw, fmtNum, fmtTime, fmtUsd } from '../ui';
import { getWorld, selectAgent } from './OfficeView';
import { CommandDock } from './CommandDock';

export function BottomBar() {
  return (
    <footer className="bottom-bar">
      <MiniMap />
      <EventLog />
      <UsagePanel />
    </footer>
  );
}

function MiniMap() {
  const cv = useRef<HTMLCanvasElement>(null);
  const selected = useStore((s) => s.selected);
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const c = cv.current, w = getWorld();
      if (!c) return;
      const W = c.clientWidth, H = c.clientHeight;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (c.width !== W * dpr) { c.width = W * dpr; c.height = H * dpr; }
      const g = c.getContext('2d')!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const sx = W / (FLOOR.maxX - FLOOR.minX), sz = H / (FLOOR.maxZ - FLOOR.minZ);
      const s = Math.min(sx, sz);
      const ox = (W - (FLOOR.maxX - FLOOR.minX) * s) / 2, oz = (H - (FLOOR.maxZ - FLOOR.minZ) * s) / 2;
      const X = (x: number) => ox + (x - FLOOR.minX) * s, Z = (z: number) => oz + (z - FLOOR.minZ) * s;
      g.clearRect(0, 0, W, H);
      g.fillStyle = '#0f172a'; g.fillRect(X(FLOOR.minX), Z(FLOOR.minZ), (FLOOR.maxX - FLOOR.minX) * s, (FLOOR.maxZ - FLOOR.minZ) * s);
      for (const r of ROOMS) {
        g.fillStyle = r.color + '30'; g.fillRect(X(r.rect.x0), Z(r.rect.z0), (r.rect.x1 - r.rect.x0) * s, (r.rect.z1 - r.rect.z0) * s);
        g.fillStyle = '#cbd5e1'; g.font = `600 ${Math.max(9, s * 0.62)}px sans-serif`; g.textAlign = 'center';
        g.fillText(r.label, X((r.rect.x0 + r.rect.x1) / 2), Z(r.id === 'OPEN' ? 0.9 : (r.rect.z0 + r.rect.z1) / 2 + 2.3));
      }
      g.fillStyle = '#334155';
      for (const f of FURNITURE) g.fillRect(X(f.rect.x0), Z(f.rect.z0), (f.rect.x1 - f.rect.x0) * s, (f.rect.z1 - f.rect.z0) * s);
      for (const wl of WALLS) {
        g.strokeStyle = wl.kind === 'glass' ? '#7dd3fc' : wl.kind === 'window' ? '#93c5fd' : '#e2e8f0';
        g.lineWidth = wl.kind === 'solid' ? 2 : 1.4;
        g.beginPath(); g.moveTo(X(wl.a[0]), Z(wl.a[1])); g.lineTo(X(wl.b[0]), Z(wl.b[1])); g.stroke();
      }
      for (const d of DESKS) {
        g.fillStyle = AGENTS[d.agent].appearance.accent + '66';
        g.fillRect(X(d.cx - 0.8), Z(d.cz - 0.4), 1.6 * s, 0.8 * s);
      }
      if (!w) return;
      const pos = w.positions();
      const S = useStore.getState();
      for (const id of AGENT_IDS) {
        const p = pos[id];
        const x = X(p.x), z = Z(p.z);
        g.fillStyle = STATUS_COLOR[S.agents[id].status];
        g.beginPath(); g.arc(x, z, Math.max(4, s * 0.38), 0, Math.PI * 2); g.fill();
        g.strokeStyle = S.selected === id ? '#fff' : AGENTS[id].appearance.accent; g.lineWidth = S.selected === id ? 2.5 : 1.5; g.stroke();
        g.strokeStyle = '#fff'; g.lineWidth = 1.5;
        g.beginPath(); g.moveTo(x, z); g.lineTo(x + Math.sin(p.yaw) * s * 0.7, z + Math.cos(p.yaw) * s * 0.7); g.stroke();
        g.fillStyle = '#f8fafc'; g.font = `700 ${Math.max(9, s * 0.55)}px sans-serif`; g.textAlign = 'center';
        g.fillText(AGENTS[id].name, x, z - Math.max(6, s * 0.55));
      }
      // the 대표 (the user's avatar) — gold square, not an AI employee
      {
        const p = w.ceoPosition();
        const x = X(p.x), z = Z(p.z), r = Math.max(3.5, s * 0.32);
        g.fillStyle = '#eab308'; g.fillRect(x - r, z - r, r * 2, r * 2);
        g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.strokeRect(x - r, z - r, r * 2, r * 2);
        g.fillStyle = '#fde68a'; g.font = `700 ${Math.max(9, s * 0.55)}px sans-serif`; g.textAlign = 'center';
        g.fillText('대표', x, z - Math.max(6, s * 0.55));
      }
      // camera position marker
      const cam = w.camera.position;
      g.fillStyle = '#facc15'; g.beginPath(); g.arc(X(Math.max(FLOOR.minX, Math.min(FLOOR.maxX, cam.x))), Z(Math.max(FLOOR.minZ, Math.min(FLOOR.maxZ, cam.z))), 3, 0, Math.PI * 2); g.fill();
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [selected]);
  const onClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const w = getWorld(); const c = cv.current;
    if (!w || !c) return;
    const r = c.getBoundingClientRect();
    const W = r.width, H = r.height;
    const s = Math.min(W / (FLOOR.maxX - FLOOR.minX), H / (FLOOR.maxZ - FLOOR.minZ));
    const ox = (W - (FLOOR.maxX - FLOOR.minX) * s) / 2, oz = (H - (FLOOR.maxZ - FLOOR.minZ) * s) / 2;
    const x = (e.clientX - r.left - ox) / s + FLOOR.minX, z = (e.clientY - r.top - oz) / s + FLOOR.minZ;
    const pos = w.positions();
    let best: string | null = null, bd = 1.2;
    for (const id of AGENT_IDS) { const d = Math.hypot(pos[id].x - x, pos[id].z - z); if (d < bd) { bd = d; best = id; } }
    if (best) selectAgent(best);
  };
  return (
    <div className="minimap panel">
      <div className="panel-title">사무실 미니맵 <small>● 직원 클릭 → 이동</small></div>
      <canvas ref={cv} onClick={onClick} aria-label="사무실 평면도와 직원 위치" />
    </div>
  );
}

function EventLog() {
  const events = useStore((s) => s.events);
  useNames();
  const [filter, setFilter] = useState<'all' | 'work' | 'tool' | 'msg'>('all');
  const box = useRef<HTMLDivElement>(null);
  const list = events.filter((e) => filter === 'all' || (filter === 'tool' ? e.event_type.startsWith('TOOL_') : filter === 'msg' ? e.event_type === 'AGENT_MESSAGE' : !e.event_type.startsWith('TOOL_') && e.event_type !== 'AGENT_MESSAGE')).slice(-120);
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }); }, [list.length]);
  return (
    <div className="event-log panel">
      <div className="panel-title">대표 지시 창 · 실시간 업무 로그
        <span className="seg">
          {(['all', 'work', 'tool', 'msg'] as const).map((f) => <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>{{ all: '전체', work: '업무', tool: '도구', msg: '대화' }[f]}</button>)}
        </span>
      </div>
      <div className="log-box" ref={box} role="log" aria-live="polite">
        {list.length === 0 && <div className="note">아래 칸에 시킬 일을 적어 보내면, 직원들이 하는 일이 여기에 실시간으로 올라옵니다. (실제 업무 이벤트가 발생할 때만 기록됩니다)</div>}
        {list.map((e) => (
          <div key={e.event_id} className={`log-row ${e.event_type === 'TASK_FAILED' ? 'is-err' : ''}`}>
            <time>{fmtTime(e.timestamp)}</time>
            <span className={`mtag m-${e.mode}`}>{e.mode.toUpperCase()}</span>
            <b style={{ color: AGENTS[e.agent_id as keyof typeof AGENTS]?.appearance.accent ?? '#facc15' }}>{agentLabel(e.agent_id)}</b>
            <span className="etype">{EVENT_LABEL_KO[e.event_type]}</span>
            <span className="etext">{withAgentNames(e.event_type === 'AGENT_MESSAGE' ? `“${String(e.data?.text ?? '').slice(0, 160)}”` : e.current_action)}{e.error_message ? ` — ${e.error_message}` : ''}</span>
            {e.token_usage && <span className="tok">{fmtNum(e.token_usage.input_tokens + e.token_usage.output_tokens)} tok · {fmtUsd(e.cost ?? 0)}</span>}
          </div>
        ))}
      </div>
      <CommandDock />
    </div>
  );
}

interface Conn { id: string; name: string; status: string }

function UsagePanel() {
  const totals = useStore((s) => s.totals);
  const run = useStore((s) => s.run);
  const models = useStore((s) => s.liveModels);
  const online = useStore((s) => s.serverOnline);
  const [conns, setConns] = useState<Conn[]>([]);
  const [fps, setFps] = useState(0);
  useEffect(() => {
    const load = () => api<Conn[]>('/api/connectors').then(setConns).catch(() => setConns([]));
    if (online) load();
    const t = setInterval(() => { if (online) load(); }, 60000);
    const f = setInterval(() => setFps(getWorld()?.fps ?? 0), 1000);
    return () => { clearInterval(t); clearInterval(f); };
  }, [online]);
  const connected = conns.filter((c) => c.status === 'connected');
  const isDemo = run?.mode === 'demo';
  return (
    <div className="usage panel">
      <div className="panel-title">사용량 · 비용 <small>FPS {fps}</small></div>
      {isDemo ? (
        <div className="usage-demo">DEMO 시뮬레이션 — 실제 API 호출 0회 · 비용 0원</div>
      ) : (
        <div className="usage-grid">
          <div><small>입력 토큰</small><b>{fmtNum(totals.input)}</b></div>
          <div><small>출력 토큰</small><b>{fmtNum(totals.output)}</b></div>
          <div><small>API 호출</small><b>{totals.calls}{totals.cached ? ` (+캐시 ${totals.cached})` : ''}</b></div>
          <div><small>이번 업무 비용</small><b>{fmtUsd(totals.cost)}</b><small>{fmtKrw(totals.cost)}</small></div>
        </div>
      )}
      {run?.mode === 'replay' && <div className="note small">재생 중 표시되는 비용은 원본 실행 당시 기록입니다(지금 과금되지 않음).</div>}
      <div className="usage-row"><small>모델</small> {models ? <span>고성능 <code>{models.heavy}</code> · 표준 <code>{models.standard}</code></span> : <span className="muted">서버 오프라인</span>}</div>
      <div className="usage-row"><small>연결된 서비스</small>
        {connected.length ? connected.map((c) => <span key={c.id} className="chip ok">{c.name}</span>) : <span className="muted">{online ? '실제 연결 확인된 외부 서비스 없음' : '확인 불가'}</span>}
        {conns.some((c) => c.status === 'mock') && <span className="chip warn">모의 엔드포인트</span>}
      </div>
      <div className="note small">비용은 API가 반환한 실제 토큰 수 × 공개 단가로 계산한 추정치입니다. 정확한 청구액은 Anthropic 콘솔 기준.</div>
    </div>
  );
}
