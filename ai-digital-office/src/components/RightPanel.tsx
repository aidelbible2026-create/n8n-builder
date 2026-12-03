import { useEffect, useMemo, useState } from 'react';
import { useNames, useStore } from '../state/store';
import { api, engine } from '../state/engine';
import { AGENT_IDS, STATUS_LABEL_KO, type AgentId, type OfficeEvent } from '../../shared/types';
import { AGENTS, TOOL_LABEL_KO, withAgentNames } from '../../shared/agents';
import { STATUS_COLOR } from '../office3d/world';
import { EVENT_LABEL_KO, elapsed, fmtNum, fmtTime, fmtUsd } from '../ui';
import { selectAgent, setCamera } from './OfficeView';
import { notify } from './TopBar';

export function RightPanel() {
  const sel = useStore((s) => s.selected);
  return <aside className="right-panel">{sel ? <Inspector id={sel} /> : <AgentList />}</aside>;
}

function useTick(ms = 1000) {
  const [, set] = useState(0);
  useEffect(() => { const t = setInterval(() => set((x) => x + 1), ms); return () => clearInterval(t); }, [ms]);
}

function AgentList() {
  useNames();
  const agents = useStore((s) => s.agents);
  useTick();
  return (
    <div className="agent-list">
      <div className="panel-title">AI 직원 현황 <small>클릭하면 카메라 이동</small></div>
      {AGENT_IDS.map((id) => {
        const a = agents[id];
        const P = AGENTS[id];
        return (
          <button key={id} className="agent-card" style={{ ['--accent' as string]: P.appearance.accent }} onClick={() => selectAgent(id)}>
            <div className="ac-top">
              <span className="ac-avatar">{P.name[0]}</span>
              <span className="ac-name">{P.name}</span>
              <span className="ac-title">{P.titleKo}</span>
              <span className="ac-status" style={{ background: STATUS_COLOR[a.status] }}>{STATUS_LABEL_KO[a.status]}</span>
            </div>
            <div className="ac-task">{withAgentNames(a.task) || '진행 중인 업무 없음'}</div>
            <div className="ac-meta">
              <span>📍 {a.location}</span>
              {a.tool && <span>🔧 {a.tool}</span>}
              {a.taskStartedAt && a.status !== 'idle' && a.status !== 'done' && <span>⏱ {elapsed(a.taskStartedAt)}</span>}
              {a.collaborators.length > 0 && <span>🤝 {a.collaborators.map((c) => AGENTS[c]?.name ?? c).join(', ')}</span>}
            </div>
          </button>
        );
      })}
    </div>
  );
}

function subtaskState(events: OfficeEvent[], id: string) {
  let st = '대기';
  for (const e of events) {
    if (e.task_id !== id) continue;
    if (e.event_type === 'SUBTASK_COMPLETED') st = '완료';
    else if (e.event_type === 'TASK_FAILED') st = '실패';
    else if (e.event_type === 'REVISION_REQUESTED') st = '수정 중';
    else if (['RESEARCH_STARTED', 'DOCUMENT_WRITING', 'DEVELOPMENT_STARTED', 'CONTENT_GENERATION_STARTED', 'COLLABORATION_REQUESTED'].includes(e.event_type) && st !== '완료') st = '진행 중';
  }
  return st;
}

function Inspector({ id }: { id: AgentId }) {
  useNames();
  const a = useStore((s) => s.agents[id]);
  const run = useStore((s) => s.run);
  const events = useStore((s) => s.events);
  const allArtifacts = useStore((s) => s.artifacts);
  const artifacts = useMemo(() => allArtifacts.filter((x) => x.agent_id === id), [allArtifacts, id]);
  const paused = useStore((s) => s.paused);
  const allApprovals = useStore((s) => s.approvals);
  const approvals = useMemo(() => allApprovals.filter((x) => x.status === 'pending'), [allApprovals]);
  const P = AGENTS[id];
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  useTick();
  const isLive = run?.mode === 'live' && run.status !== 'completed' && run.status !== 'failed';
  const mine = events.filter((e) => e.agent_id === id || e.target_agents?.includes(id)).slice(-25).reverse();
  const toolCalls = events.filter((e) => e.agent_id === id && (e.event_type === 'TOOL_CALL_STARTED' || e.event_type === 'TOOL_CALL_FINISHED')).slice(-8).reverse();
  const myTasks = run?.plan?.subtasks.filter((s) => s.agent === id) ?? [];
  const go = (f: () => Promise<unknown>, ok: string) => async () => {
    setBusy(true);
    try { await f(); notify(ok); } catch (e) { notify((e as Error).message); } finally { setBusy(false); }
  };
  const reassign = (subtaskId: string, to: string) => go(() => api(`/api/runs/${run!.id}/reassign`, { method: 'POST', body: JSON.stringify({ subtaskId, agent: to }) }), `${subtaskId} → ${to} 재배정 요청 완료`)();
  const openArtifact = (aid: string) => useStore.getState().set({ tab: 'artifacts', openArtifact: aid });

  return (
    <div className="inspector" style={{ ['--accent' as string]: P.appearance.accent }}>
      <div className="insp-head">
        <button className="back" onClick={() => { selectAgent(null); setCamera('overview'); }}>← 전체 직원</button>
        <div className="insp-cams">
          <button onClick={() => setCamera('follow', id)}>추적</button>
          <button onClick={() => setCamera('closeup', id)}>클로즈업</button>
        </div>
      </div>
      <div className="insp-id">
        <span className="ac-avatar big">{P.name[0]}</span>
        <div>
          <div className="insp-name">{P.name} <span>{P.titleKo}{P.name !== id ? ` · ID ${id}` : ''}</span></div>
          <div className="insp-en">{P.titleEn} · {P.gender === 'male' ? '남성' : '여성'} · 모델 등급 {P.modelTier === 'heavy' ? '고성능' : '표준'}</div>
        </div>
        <span className="ac-status" style={{ background: STATUS_COLOR[a.status] }}>{STATUS_LABEL_KO[a.status]}</span>
      </div>

      <section>
        <h4>현재 업무</h4>
        <div className="kv"><b>업무</b><span>{withAgentNames(a.task) || '없음'}</span></div>
        <div className="kv"><b>위치</b><span>{a.location}</span></div>
        <div className="kv"><b>도구</b><span>{a.tool ?? '사용 중인 도구 없음'}</span></div>
        <div className="kv"><b>경과</b><span>{a.taskStartedAt ? elapsed(a.taskStartedAt) : '-'}</span></div>
        <div className="kv"><b>협업</b><span>{a.collaborators.map((c) => AGENTS[c]?.name ?? c).join(', ') || '-'}</span></div>
        <div className="kv"><b>사용량</b><span>{a.tokensIn || a.tokensOut ? `입력 ${fmtNum(a.tokensIn)} · 출력 ${fmtNum(a.tokensOut)} 토큰 · ${fmtUsd(a.cost)}${a.model ? ` · ${a.model}` : ''}` : run?.mode === 'demo' ? 'DEMO — API 미사용(0원)' : '아직 없음'}</span></div>
      </section>

      {myTasks.length > 0 && (
        <section>
          <h4>배정된 하위 업무 (계획)</h4>
          {myTasks.map((s) => {
            const st = subtaskState(events, s.id);
            return (
              <div key={s.id} className="subtask">
                <span className={`st st-${st}`}>{st}</span> <span>{s.title}</span>
                {isLive && st === '대기' && (
                  <select disabled={busy} defaultValue="" onChange={(e) => e.target.value && reassign(s.id, e.target.value)} title="시작 전 하위 업무를 다른 직원에게 재배정">
                    <option value="">재배정…</option>
                    {AGENT_IDS.filter((x) => x !== id && x !== 'ATLAS').map((x) => <option key={x} value={x}>{AGENTS[x].name}</option>)}
                  </select>
                )}
              </div>
            );
          })}
        </section>
      )}

      <section>
        <h4>대표 지시 · 제어</h4>
        {!isLive && <p className="note">{run?.mode === 'demo' ? 'DEMO는 사전 작성된 시뮬레이션이므로 추가 지시·수정 요청이 실제 AI에 전달되지 않습니다.' : run?.mode === 'replay' ? 'REPLAY는 과거 기록 재생이므로 지시할 수 없습니다.' : '진행 중인 LIVE 업무가 없습니다.'}</p>}
        <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={`${P.name}에게 추가 지시 또는 수정 요청 (다음 작업 단계부터 반영)`} rows={3} disabled={!isLive} />
        <div className="btn-row">
          <button disabled={!isLive || !text.trim() || busy} onClick={go(async () => { await engine.directive(id, text); setText(''); }, '추가 지시 전달됨 — 다음 단계부터 반영')}>추가 지시</button>
          <button disabled={!isLive || !text.trim() || busy} onClick={go(async () => { await engine.directive(id, `[수정 요청] ${text}`); setText(''); }, '수정 요청 전달됨')}>수정 요청</button>
        </div>
        <div className="btn-row">
          <button disabled={!run || paused || busy} onClick={go(() => engine.pause(), '일시정지 요청됨 (LIVE: 진행 중인 API 호출 완료 후 정지)')}>업무 일시정지</button>
          <button disabled={!run || !paused || busy} onClick={go(() => engine.resume(), '재개')}>재개</button>
          <button className="danger" disabled={!isLive || busy} onClick={go(() => engine.stop(), '중단 요청됨')}>업무 중단</button>
        </div>
        {approvals.length > 0 && <button className="primary wide" onClick={() => useStore.getState().set({ toast: '승인 창을 확인하세요.' })}>승인 대기 {approvals.length}건 — 승인 창 열림</button>}
      </section>

      <section>
        <h4>결과물 ({artifacts.length})</h4>
        {artifacts.length === 0 && <p className="note">아직 결과물이 없습니다.</p>}
        {artifacts.slice(0, 6).map((r) => (
          <button key={r.id} className="link-row" onClick={() => openArtifact(r.id)}>📄 {r.title} <small>v{r.version} · {r.mode.toUpperCase()}</small></button>
        ))}
      </section>

      <section>
        <h4>도구 호출 기록</h4>
        {toolCalls.length === 0 && <p className="note">없음</p>}
        {toolCalls.map((e) => <div key={e.event_id} className="log-line"><time>{fmtTime(e.timestamp)}</time> {e.event_type === 'TOOL_CALL_STARTED' ? '▶' : '■'} {TOOL_LABEL_KO[e.tool_name ?? ''] ?? e.tool_name} — {withAgentNames(e.current_action)}{e.token_usage ? ` (${fmtNum(e.token_usage.input_tokens + e.token_usage.output_tokens)} tok, ${fmtUsd(e.cost ?? 0)})` : ''}</div>)}
      </section>

      <section>
        <h4>관찰 가능한 업무 기록</h4>
        <p className="note small">AI의 내부 추론은 표시하지 않습니다. 계획·이벤트·도구 호출·결과물만 표시합니다.</p>
        {mine.map((e) => <div key={e.event_id} className="log-line"><time>{fmtTime(e.timestamp)}</time> <b>{EVENT_LABEL_KO[e.event_type]}</b> {withAgentNames(e.current_action)}{e.error_message ? <em className="err"> · {e.error_message}</em> : null}</div>)}
      </section>

      <section>
        <h4>역할 · 권한</h4>
        <ul className="duties">{P.duties.map((d) => <li key={d}>{d}</li>)}</ul>
        <div className="chips">{P.tools.map((t) => <span key={t} className="chip">{TOOL_LABEL_KO[t] ?? t}</span>)}</div>
      </section>
    </div>
  );
}
