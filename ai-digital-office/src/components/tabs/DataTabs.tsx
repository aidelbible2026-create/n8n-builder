import { useEffect, useMemo, useState } from 'react';
import { useNames, useStore, type ArtifactItem } from '../../state/store';
import { api } from '../../state/engine';
import { AGENT_IDS, type AgentId } from '../../../shared/types';
import { AGENTS, TOOL_LABEL_KO, agentLabel, withAgentNames } from '../../../shared/agents';
import { fmtDate, fmtKrw, fmtNum, fmtUsd } from '../../ui';
import { notify } from '../TopBar';
import { Markdown } from '../markdown';

// ───────────────────────────── 도구 연동
interface Conn { id: string; name: string; category: string; status: string; detail: string; usedBy: string[]; approvalRequired: boolean; docs: string; env: string[] }
interface Approval { id: string; run_id: string; kind: string; title: string; detail: string; status: string; created_at: string }
const STATUS_KO: Record<string, { t: string; c: string }> = {
  connected: { t: '연결됨', c: 'ok' }, configured_unverified: { t: '설정됨(미검증)', c: 'warn' }, not_configured: { t: '미설정', c: 'off' },
  error: { t: '오류', c: 'err' }, manual: { t: '수동 모드', c: 'off' }, mock: { t: '모의(테스트)', c: 'warn' },
};
const ALL_TOOLS = ['planner', 'web_search', 'artifact_store', 'memory', 'skill_library', 'json_validator', 'n8n', 'calendar_draft', 'email_draft', 'image_prompt'];

export function ToolsTab() {
  useNames();
  const online = useStore((s) => s.serverOnline);
  const allArtifacts = useStore((s) => s.artifacts);
  const artifacts = useMemo(() => allArtifacts.filter((a) => a.mode === 'live'), [allArtifacts]);
  const [conns, setConns] = useState<Conn[]>([]);
  const [apprs, setApprs] = useState<Approval[]>([]);
  const [busy, setBusy] = useState(false);
  const [ext, setExt] = useState({ kind: 'notion_publish', artifact: '' });
  const member = useStore((s) => s.user?.role === 'member');
  const load = (refresh = false) => {
    // 연결 상태 새로 확인은 서버가 외부 서비스에 접속하는 일이라 대표만 할 수 있다
    api<Conn[]>(`/api/connectors${refresh && !member ? '?refresh=1' : ''}`).then(setConns).catch(() => setConns([]));
    api<Approval[]>('/api/approvals').then((r) => setApprs(r.filter((a) => a.kind === 'external_action'))).catch(() => {});
  };
  useEffect(() => { if (online) load(); }, [online]);
  const request = async () => {
    const a = artifacts.find((x) => x.id === ext.artifact);
    if (!a) { notify('LIVE 결과물을 선택하세요.'); return; }
    try {
      if (ext.kind === 'n8n_create_workflow') {
        await api('/api/external-actions', { method: 'POST', body: JSON.stringify({ kind: ext.kind, title: `n8n 워크플로 생성: ${a.title}`, runId: a.run_id, payload: { artifact_id: a.id } }) });
      } else {
        const full = await api<{ content: string }>(`/api/artifacts/${a.id}`);
        await api('/api/external-actions', { method: 'POST', body: JSON.stringify({ kind: ext.kind, title: `${ext.kind === 'notion_publish' ? 'Notion 게시' : 'Webhook 전송'}: ${a.title}`, runId: a.run_id, payload: ext.kind === 'notion_publish' ? { title: a.title, content: full.content } : { body: { title: a.title, content: full.content } } }) });
      }
      notify('승인 요청이 생성되었습니다. 아래에서 대표가 승인해야 실행됩니다.');
    } catch (e) { notify((e as Error).message); }
    load();
  };
  const decide = async (id: string, approved: boolean) => {
    setBusy(true);
    try { const r = await api<{ ok: boolean; error?: string }>(`/api/approvals/${id}`, { method: 'POST', body: JSON.stringify({ approved, comment: '' }) }); notify(approved ? (r.error ? `실행 실패: ${r.error}` : '승인 · 실행 완료') : '거절됨'); } catch (e) { notify((e as Error).message); } finally { setBusy(false); load(true); }
  };
  if (!online) return <p className="note">서버 오프라인 — 연결 상태는 서버에서 실제 확인합니다.</p>;
  const cats = [...new Set(conns.map((c) => c.category))];
  return (
    <div>
      <div className="row-between">
        <p className="lead">실제로 인증되고 상태 확인에 성공한 서비스만 <b>연결됨</b>으로 표시합니다. 자동 연동이 구현되지 않은 서비스는 <b>수동 모드</b>입니다.</p>
        <button onClick={() => load(true)}>상태 다시 확인</button>
      </div>
      {cats.map((cat) => (
        <div key={cat}>
          <h3>{cat}</h3>
          <div className="conn-grid">
            {conns.filter((c) => c.category === cat).map((c) => (
              <div key={c.id} className="card conn">
                <div className="row-between"><b>{c.name}</b><span className={`chip ${STATUS_KO[c.status]?.c}`}>{STATUS_KO[c.status]?.t ?? c.status}</span></div>
                <p className="small">{c.detail}</p>
                <div className="small muted">사용 직원: {c.usedBy.map(agentLabel).join(', ') || '-'}{c.approvalRequired ? ' · 외부 작업 시 대표 승인 필수' : ''}{c.env.length ? ` · 설정: ${c.env.join(', ')}` : ''}</div>
              </div>
            ))}
          </div>
        </div>
      ))}
      <h3>직원별 도구 권한</h3>
      <table className="tbl matrix">
        <thead><tr><th>도구</th>{AGENT_IDS.map((a) => <th key={a}>{AGENTS[a].name}</th>)}</tr></thead>
        <tbody>{ALL_TOOLS.map((t) => <tr key={t}><td>{TOOL_LABEL_KO[t] ?? t}</td>{AGENT_IDS.map((a) => <td key={a} className="c">{AGENTS[a].tools.includes(t) ? '●' : ''}</td>)}</tr>)}</tbody>
      </table>
      <p className="note small">{withAgentNames('웹 검색은 LUMI의 호출에만 붙고, n8n 워크플로 등록은 CODE의 결과물로만 요청할 수 있습니다(서버에서 검사, 대표 승인 후 실행).')}</p>
      <h3>외부 작업 (승인 후 실행)</h3>
      <div className="card add-mem">
        <select value={ext.kind} onChange={(e) => setExt({ ...ext, kind: e.target.value })}>
          <option value="notion_publish">Notion에 결과물 게시</option>
          <option value="webhook_post">Webhook으로 결과물 전송</option>
          <option value="n8n_create_workflow">{withAgentNames('n8n에 워크플로 생성 (CODE 결과물의 JSON · 비활성 상태로 등록)')}</option>
        </select>
        <select value={ext.artifact} onChange={(e) => setExt({ ...ext, artifact: e.target.value })}>
          <option value="">LIVE 결과물 선택…</option>
          {artifacts.map((a) => <option key={a.id} value={a.id}>{agentLabel(a.agent_id)} · {a.title}</option>)}
        </select>
        <button onClick={request}>승인 요청 만들기</button>
      </div>
      {apprs.length > 0 && (
        <table className="tbl">
          <thead><tr><th>요청</th><th>상태</th><th>시각</th><th></th></tr></thead>
          <tbody>{apprs.map((a) => (
            <tr key={a.id}><td>{a.title}</td><td>{a.status}</td><td>{fmtDate(a.created_at)}</td>
              <td className="btn-cell">{a.status === 'pending' && <><button className="primary" disabled={busy} onClick={() => decide(a.id, true)}>승인·실행</button><button disabled={busy} onClick={() => decide(a.id, false)}>거절</button></>}</td></tr>
          ))}</tbody>
        </table>
      )}
    </div>
  );
}

// ───────────────────────────── 결과물 보관함
interface ArtRow { id: string; run_id: string; agent_id: AgentId; title: string; kind: string; version: number; created_at: string; mode: string }

export function ArtifactsTab() {
  useNames();
  const local = useStore((s) => s.artifacts);
  const openId = useStore((s) => s.openArtifact);
  const online = useStore((s) => s.serverOnline);
  const [server, setServer] = useState<ArtRow[]>([]);
  const [cur, setCur] = useState<{ id: string; title: string; content: string; mode: string; agent_id: string; version: number; server: boolean } | null>(null);
  const [agent, setAgent] = useState('');
  useEffect(() => { if (online) api<ArtRow[]>('/api/artifacts').then(setServer).catch(() => {}); }, [online, local.length]);
  const all = useMemo(() => {
    const m = new Map<string, ArtifactItem & { server: boolean }>();
    for (const a of server) m.set(a.id, { ...a, mode: a.mode as ArtifactItem['mode'], server: true });
    for (const a of local) if (!m.has(a.id)) m.set(a.id, { ...a, server: a.mode !== 'demo' });
    return [...m.values()].sort((a, b) => b.created_at.localeCompare(a.created_at)).filter((a) => !agent || a.agent_id === agent);
  }, [server, local, agent]);
  const open = async (id: string) => {
    const l = local.find((a) => a.id === id);
    if (l?.content) { setCur({ id, title: l.title, content: l.content, mode: l.mode, agent_id: l.agent_id, version: l.version, server: l.mode !== 'demo' }); return; }
    try { const a = await api<{ id: string; title: string; content: string; mode: string; agent_id: string; version: number }>(`/api/artifacts/${id}`); setCur({ ...a, server: true }); } catch (e) { notify((e as Error).message); }
  };
  useEffect(() => { if (openId) { open(openId); useStore.getState().set({ openArtifact: null }); } }, [openId]);
  return (
    <div className="artifacts">
      <div className="art-list">
        <select value={agent} onChange={(e) => setAgent(e.target.value)}><option value="">전체 직원</option>{AGENT_IDS.map((a) => <option key={a} value={a}>{AGENTS[a].name}</option>)}</select>
        {all.length === 0 && <p className="note">결과물이 없습니다.</p>}
        {all.map((a) => (
          <button key={a.id} className={`art-item ${cur?.id === a.id ? 'on' : ''}`} onClick={() => open(a.id)}>
            <span className={`mtag m-${a.mode}`}>{a.mode.toUpperCase()}</span>
            <b>{a.title}</b>
            <small>{agentLabel(a.agent_id)} · v{a.version} · {fmtDate(a.created_at)}</small>
          </button>
        ))}
      </div>
      <div className="art-view">
        {!cur ? <p className="note">결과물을 선택하세요. LIVE 결과물은 서버의 <code>data/artifacts/</code>에 버전별로 저장됩니다. DEMO 결과물은 저장되지 않는 예시입니다.</p> : (
          <>
            <div className="row-between">
              <div><span className={`mtag m-${cur.mode}`}>{cur.mode.toUpperCase()}</span> <b>{cur.title}</b> <small className="muted">{agentLabel(cur.agent_id)} · v{cur.version}</small></div>
              <div className="btn-row">
                {cur.server ? <a className="btn" href={`/api/artifacts/${cur.id}/download`}>Markdown 다운로드</a> : <button onClick={() => { const b = new Blob([cur.content], { type: 'text/markdown' }); const u = URL.createObjectURL(b); const l = document.createElement('a'); l.href = u; l.download = `${cur.title}.md`; l.click(); URL.revokeObjectURL(u); }}>Markdown 다운로드</button>}
                <button onClick={() => navigator.clipboard?.writeText(cur.content).then(() => notify('복사됨'))}>복사</button>
              </div>
            </div>
            <div className="card doc"><Markdown text={cur.content} /></div>
          </>
        )}
      </div>
    </div>
  );
}

// ───────────────────────────── 비용 관리
interface Sum { c: number; i: number; o: number; n: number; cached: number; w: number }
interface Costs { pricingSourceDate: string; prices: Record<string, { input: number; output: number; cacheRead?: number; cacheWrite?: number }>; budgets: { perRunUsd: number; dailyUsd: number; monthlyUsd: number }; today: Sum; month: Sum; mockToday: Sum; byRun: { id: string; title: string; started_at: string; total_cost: number; input_tokens: number; output_tokens: number; endpoint_is_mock: number; status: string }[]; byAgent: { agent_id: string; model: string; cost: number; input: number; output: number; calls: number }[] }

export function CostsTab() {
  useNames();
  const online = useStore((s) => s.serverOnline);
  const health = useStore((s) => s.liveModels);
  const [c, setC] = useState<Costs | null>(null);
  useEffect(() => { if (online) api<Costs>('/api/costs').then(setC).catch(() => {}); }, [online]);
  if (!online) return <p className="note">서버 오프라인 — DEMO 모드는 비용이 발생하지 않습니다.</p>;
  if (!c) return <p className="note">불러오는 중…</p>;
  const bar = (v: number, max: number) => <div className="budget"><div style={{ width: `${Math.min(100, (v / max) * 100)}%`, background: v / max > 0.9 ? '#ef4444' : v / max > 0.6 ? '#f59e0b' : '#22c55e' }} /></div>;
  return (
    <div>
      <div className="cost-grid">
        <div className="card"><small>오늘 사용</small><b className="big-num">{fmtUsd(c.today.c)}</b><small>{fmtKrw(c.today.c)} · 일 예산 {fmtUsd(c.budgets.dailyUsd)}</small>{bar(c.today.c, c.budgets.dailyUsd)}<small>{c.today.n}회 호출 · 입력 {fmtNum(c.today.i)} / 출력 {fmtNum(c.today.o)} 토큰 · 웹검색 {c.today.w}회 · 캐시 재사용 {c.today.cached}회</small></div>
        <div className="card"><small>이번 달 사용</small><b className="big-num">{fmtUsd(c.month.c)}</b><small>{fmtKrw(c.month.c)} · 월 예산 {fmtUsd(c.budgets.monthlyUsd)}</small>{bar(c.month.c, c.budgets.monthlyUsd)}<small>{c.month.n}회 호출</small></div>
        <div className="card"><small>프로젝트(1회 업무) 예산</small><b className="big-num">{fmtUsd(c.budgets.perRunUsd)}</b><small>초과 예상 시 대표 승인 요청 후 진행</small></div>
      </div>
      {c.mockToday.n > 0 && <p className="note small">테스트용 모의 엔드포인트 호출 {c.mockToday.n}회는 실제 비용에서 제외했습니다.</p>}
      <h3>비용 절감 정책</h3>
      <ul>
        <li>난이도별 모델: 총괄·검증은 고성능 <code>{health?.heavy}</code>, 나머지는 표준 <code>{health?.standard}</code></li>
        <li>필요한 직원만 호출 · 회의는 업무당 최대 1회 · 수정 최대 2회 · 발언 길이 제한</li>
        <li>동일 요청 결과 캐시 재사용 · 웹 검색 호출당 최대 횟수 제한</li>
        <li>DEMO / REPLAY 모드는 API를 호출하지 않으므로 0원</li>
      </ul>
      <h3>직원·모델별 누적 (실제 API)</h3>
      <table className="tbl"><thead><tr><th>직원</th><th>모델</th><th>호출</th><th>입력</th><th>출력</th><th>비용</th></tr></thead>
        <tbody>{c.byAgent.length === 0 ? <tr><td colSpan={6} className="muted">기록 없음</td></tr> : c.byAgent.map((r) => <tr key={r.agent_id + r.model}><td>{agentLabel(r.agent_id)}</td><td><code>{r.model}</code></td><td>{r.calls}</td><td>{fmtNum(r.input)}</td><td>{fmtNum(r.output)}</td><td>{fmtUsd(r.cost)}</td></tr>)}</tbody></table>
      <h3>업무별</h3>
      <table className="tbl"><thead><tr><th>시작</th><th>업무</th><th>상태</th><th>토큰</th><th>비용</th></tr></thead>
        <tbody>{c.byRun.length === 0 ? <tr><td colSpan={5} className="muted">기록 없음</td></tr> : c.byRun.map((r) => <tr key={r.id}><td>{fmtDate(r.started_at)}</td><td>{r.title}{r.endpoint_is_mock ? <span className="chip warn">모의</span> : null}</td><td>{r.status}</td><td>{fmtNum(r.input_tokens + r.output_tokens)}</td><td>{fmtUsd(r.total_cost)}</td></tr>)}</tbody></table>
      <h3>적용 단가 (USD / 100만 토큰)</h3>
      <table className="tbl"><thead><tr><th>모델</th><th>입력</th><th>출력</th><th>캐시 읽기</th></tr></thead>
        <tbody>{Object.entries(c.prices).map(([m, p]) => <tr key={m}><td><code>{m}</code></td><td>${p.input}</td><td>${p.output}</td><td>{p.cacheRead !== undefined ? `$${p.cacheRead}` : '-'}</td></tr>)}</tbody></table>
      <p className="note small">단가 기준일 {c.pricingSourceDate}. 모든 비용은 API 응답의 실제 토큰 수로 계산한 <b>추정치</b>이며 환율 1,400원/USD 가정. 정확한 청구액은 Anthropic Console에서 확인하세요.</p>
    </div>
  );
}
