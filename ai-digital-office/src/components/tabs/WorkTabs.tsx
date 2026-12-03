import { useEffect, useMemo, useState } from 'react';
import { useNames, useStore } from '../../state/store';
import { api, engine } from '../../state/engine';
import { SCENARIOS } from '../../../shared/scenarios';
import { AGENTS, agentLabel, withAgentNames } from '../../../shared/agents';
import type { AgentId, OfficeEvent } from '../../../shared/types';
import { fmtDate, fmtKrw, fmtUsd } from '../../ui';
import { notify } from '../TopBar';
import { setCamera } from '../OfficeView';
import { Markdown } from '../markdown';

// ───────────────────────────── 업무 지시
export function CommandTab() {
  useNames();
  const live = useStore((s) => s.liveAvailable);
  const online = useStore((s) => s.serverOnline);
  const member = useStore((s) => s.user?.role === 'member');
  const run = useStore((s) => s.run);
  const [scenario, setScenario] = useState<'A' | 'B' | 'C' | 'D'>('A');
  const [mode, setMode] = useState<'demo' | 'live'>(live ? 'live' : 'demo');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const sc = SCENARIOS.find((s) => s.id === scenario);
  const instruction = scenario === 'D' ? text : sc?.instruction ?? '';
  const running = run && run.mode === 'live' && !['completed', 'failed'].includes(run.status);

  const start = async () => {
    if (scenario === 'D' && text.trim().length < 5) { notify('업무 지시를 5자 이상 입력하세요.'); return; }
    setBusy(true);
    try {
      if (mode === 'demo') engine.startDemo(scenario, text.trim());
      else await engine.startLive(instruction, scenario === 'D' ? text.trim().slice(0, 60) : sc!.title, scenario);
      useStore.getState().set({ tab: 'monitor' });
      if (useStore.getState().autoCamera) setCamera('cinematic');
    } catch (e) { notify((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="command">
      <p className="lead">대표로서 AI 직원들에게 업무를 지시합니다. 지시를 받은 <b>{AGENTS.ATLAS.name} 총괄이사</b>가 목표를 정의하고, 업무를 나누고, 필요한 직원에게 배정합니다.</p>
      <div className="scenario-grid">
        {SCENARIOS.map((s) => (
          <button key={s.id} className={`scenario ${scenario === s.id ? 'on' : ''}`} onClick={() => setScenario(s.id)}>
            <span className="sc-id">{s.id}</span>
            <b>{s.title}</b>
            <small>{s.subtitle}</small>
            <ul>{s.deliverables.slice(0, 4).map((d) => <li key={d}>{d}</li>)}</ul>
          </button>
        ))}
        <button className={`scenario ${scenario === 'D' ? 'on' : ''}`} onClick={() => setScenario('D')}>
          <span className="sc-id">D</span>
          <b>자유 업무 지시</b>
          <small>Free Instruction</small>
          <ul><li>대표가 직접 입력한 업무</li><li>{withAgentNames('ATLAS가 필요한 직원만 호출')}</li></ul>
        </button>
      </div>
      {scenario === 'D' ? (
        <textarea className="instruction" rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="예) 다음 주 교양 강의에서 쓸 'AI 에이전트 협업' 실습 활동지와 평가 루브릭을 만들어 줘." />
      ) : (
        <div className="instruction-preview"><b>지시문</b><p>{sc?.instruction}</p></div>
      )}
      <div className="mode-pick">
        <label className={mode === 'live' ? 'on' : ''}>
          <input type="radio" name="mode" checked={mode === 'live'} disabled={!live} onChange={() => setMode('live')} />
          <b>LIVE</b> 실제 Claude API로 실행
          <small>{!online ? '서버 오프라인' : !live ? (member ? '회원은 LIVE를 시작할 수 없습니다 (비용이 드는 실제 AI 실행은 대표만) — 대표가 시작한 LIVE는 이 화면에서 함께 볼 수 있습니다' : '서버에 Claude API 키(ANTHROPIC_API_KEY)가 아직 없습니다 — 환경설정 탭의 "LIVE 켜는 방법"을 따라 하세요') : '예상 비용: 1회 약 $0.3~0.8 (약 400~1,100원, 추정) · 예산 상한 초과 시 대표 승인 필요'}</small>
        </label>
        <label className={mode === 'demo' ? 'on' : ''}>
          <input type="radio" name="mode" checked={mode === 'demo'} onChange={() => setMode('demo')} />
          <b>DEMO</b> 오프라인 시뮬레이션
          <small>API 키·인터넷 없이 강의 시연 가능 · 비용 0원 · 화면과 결과물에 "DEMO"로 명확히 표시{scenario === 'D' ? ' · 자유 지시는 일반 업무 흐름의 예시로만 시연' : ''}</small>
        </label>
      </div>
      <div className="btn-row">
        <button className="primary big" disabled={busy || !!running} onClick={start}>{running ? 'LIVE 업무 진행 중' : mode === 'live' ? '▶ LIVE 업무 지시' : '▶ DEMO 시연 시작'}</button>
        <button onClick={() => useStore.getState().set({ overlay: 'intro' })}>인트로 화면 보기</button>
      </div>
    </div>
  );
}

// ───────────────────────────── 프로젝트 관리
interface RunRow { id: string; title: string; status: string; started_at: string; finished_at: string | null; total_cost: number; input_tokens: number; output_tokens: number; endpoint_is_mock: number; scenario_id: string | null }

function stState(events: OfficeEvent[], id: string) {
  let st = '대기';
  for (const e of events) {
    if (e.task_id !== id) continue;
    if (e.event_type === 'SUBTASK_COMPLETED') st = '완료';
    else if (e.event_type === 'TASK_FAILED') st = '실패';
    else if (e.event_type === 'REVISION_REQUESTED') st = '수정 중';
    else if (e.event_type === 'TASK_ASSIGNED' && st === '대기') st = '배정됨';
    else if (['RESEARCH_STARTED', 'DOCUMENT_WRITING', 'DEVELOPMENT_STARTED', 'CONTENT_GENERATION_STARTED', 'COLLABORATION_REQUESTED'].includes(e.event_type) && st !== '완료') st = '진행 중';
  }
  return st;
}

export function ProjectsTab() {
  useNames();
  const run = useStore((s) => s.run);
  const events = useStore((s) => s.events);
  const online = useStore((s) => s.serverOnline);
  const [runs, setRuns] = useState<RunRow[]>([]);
  const load = () => api<RunRow[]>('/api/runs').then(setRuns).catch(() => setRuns([]));
  useEffect(() => { if (online) load(); }, [online, run?.status]);
  const toSkill = async (r: RunRow) => {
    const name = prompt('스킬 이름(영문 소문자-하이픈, 예: ai-course-planning)', `run-${r.id.slice(-6)}`);
    if (!name) return;
    try { await api(`/api/skills/from-run/${r.id}`, { method: 'POST', body: JSON.stringify({ name, title: r.title }) }); notify('스킬로 저장했습니다. 스킬 관리 탭에서 확인하세요.'); } catch (e) { notify((e as Error).message); }
  };
  return (
    <div>
      <h3>현재 프로젝트</h3>
      {!run ? <p className="note">진행 중인 프로젝트가 없습니다.</p> : (
        <div className="card">
          <div className="row-between"><b>{run.title}</b><span className="chip">{run.mode.toUpperCase()}</span></div>
          <p className="muted">{run.instruction}</p>
          {run.plan ? (
            <>
              <p><b>목표</b> {run.plan.goal}</p>
              <table className="tbl">
                <thead><tr><th>ID</th><th>담당</th><th>하위 업무</th><th>선행</th><th>상태</th></tr></thead>
                <tbody>{run.plan.subtasks.map((s) => <tr key={s.id}><td>{s.id}</td><td style={{ color: AGENTS[s.agent as AgentId]?.appearance.accent }}>{agentLabel(s.agent)}</td><td>{withAgentNames(s.title)}</td><td>{s.depends_on.join(', ') || '-'}</td><td><span className={`st st-${stState(events, s.id)}`}>{stState(events, s.id)}</span></td></tr>)}</tbody>
              </table>
              <p className="note small">병렬: 선행 업무가 없는 하위 업무는 동시에 진행됩니다. 진행률 = 완료된 하위 업무 수 / 전체.</p>
            </>
          ) : <p className="note">{withAgentNames('ATLAS가 계획을 수립하는 중입니다.')}</p>}
        </div>
      )}
      <div className="row-between"><h3>LIVE 실행 기록 (REPLAY 가능)</h3><button onClick={load} disabled={!online}>새로고침</button></div>
      {!online && <p className="note">서버 오프라인 — 기록을 불러올 수 없습니다.</p>}
      {online && runs.length === 0 && <p className="note">저장된 LIVE 실행 기록이 없습니다. (DEMO 실행은 저장되지 않습니다)</p>}
      {runs.length > 0 && (
        <table className="tbl">
          <thead><tr><th>시작</th><th>제목</th><th>상태</th><th>토큰(입/출)</th><th>비용</th><th></th></tr></thead>
          <tbody>{runs.map((r) => (
            <tr key={r.id}>
              <td>{fmtDate(r.started_at)}</td>
              <td>{r.title}{r.endpoint_is_mock ? <span className="chip warn">모의 엔드포인트</span> : null}</td>
              <td>{r.status}</td>
              <td>{r.input_tokens?.toLocaleString()} / {r.output_tokens?.toLocaleString()}</td>
              <td>{fmtUsd(r.total_cost)}<br /><small>{fmtKrw(r.total_cost)}</small></td>
              <td className="btn-cell">
                <button onClick={async () => { try { await engine.startReplay(r.id); useStore.getState().set({ tab: 'monitor' }); } catch (e) { notify((e as Error).message); } }}>▶ 재생</button>
                {r.status === 'completed' && <button onClick={() => toSkill(r)}>스킬로 저장</button>}
              </td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </div>
  );
}

// ───────────────────────────── 회의실
export function MeetingTab() {
  useNames();
  const meeting = useStore((s) => s.meeting);
  const run = useStore((s) => s.run);
  const allArtifacts = useStore((s) => s.artifacts);
  const artifacts = useMemo(() => allArtifacts.filter((a) => /회의록/.test(a.title)), [allArtifacts]);
  return (
    <div>
      <div className="row-between">
        <h3>{meeting.active ? '🔴 회의 진행 중' : meeting.lines.length ? '최근 회의' : '진행 중인 회의 없음'}</h3>
        <button onClick={() => { useStore.getState().set({ tab: 'monitor' }); setCamera('meeting'); }}>회의실 카메라로 보기</button>
      </div>
      {meeting.agenda && <p><b>안건</b> {meeting.agenda}</p>}
      {meeting.participants.length > 0 && <p><b>참석</b> {meeting.participants.map((p) => `${AGENTS[p].name} ${AGENTS[p].titleKo}`).join(' · ')}</p>}
      <div className="transcript">
        {meeting.lines.length === 0 && <p className="note">{withAgentNames('회의는 ATLAS가 필요하다고 판단할 때만 열립니다(1회 업무당 최대 1회, 발언 길이 제한).')} {run?.mode === 'live' ? 'LIVE에서는 각 발언이 실제 에이전트 API 응답입니다.' : ''}</p>}
        {meeting.lines.map((l, i) => (
          <div key={i} className="t-line" style={{ ['--accent' as string]: AGENTS[l.agent as AgentId]?.appearance.accent ?? '#999' }}>
            <b>{agentLabel(l.agent)}</b><p>{withAgentNames(l.text)}</p>
          </div>
        ))}
      </div>
      {meeting.decisions.length > 0 && (<><h4>결정 사항</h4><ul>{meeting.decisions.map((d) => <li key={d}>{d}</li>)}</ul></>)}
      {artifacts.length > 0 && (<><h4>회의록</h4>{artifacts.map((a) => a.content ? <div key={a.id} className="card"><Markdown text={a.content} /></div> : null)}</>)}
    </div>
  );
}
