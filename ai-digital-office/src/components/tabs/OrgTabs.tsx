import { useEffect, useState } from 'react';
import { useNames, useStore } from '../../state/store';
import { renameAgent } from '../../state/names';
import { api } from '../../state/engine';
import { AGENT_IDS, STATUS_LABEL_KO, type AgentId } from '../../../shared/types';
import { AGENTS, AGENT_NAME_MAX, DEFAULT_AGENT_NAMES, TOOL_LABEL_KO, agentLabel } from '../../../shared/agents';
import { fmtDate, fmtNum, fmtUsd } from '../../ui';
import { notify } from '../TopBar';
import { selectAgent } from '../OfficeView';

// ───────────────────────────── 직원 관리
interface AgentInfo { id: AgentId; model: string; systemPrompt: string }

export function StaffTab() {
  const agents = useStore((s) => s.agents);
  useNames();
  const kinds = useStore((s) => s.modelKinds);
  const [info, setInfo] = useState<AgentInfo[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => { api<AgentInfo[]>('/api/agents').then(setInfo).catch(() => {}); }, []);
  return (
    <div className="staff-grid">
      <div className="card staff-help">
        <b>직원 이름 바꾸기</b>
        <p className="muted small">각 직원 카드의 <b>이름</b> 칸에 새 이름을 쓰고 <b>이름 저장</b>(또는 Enter)을 누르면 3D 이름표·책상 명패·모니터·업무 로그·회의록 화면까지 바로 바뀝니다. 업무가 진행 중이어도 바꿀 수 있고, <b>기본 이름으로</b>를 누르면 처음 이름으로 돌아갑니다. 시스템 ID(ATLAS 등)는 기록을 잇는 열쇠라서 바뀌지 않으며, 이미 만들어진 문서 본문은 고치지 않습니다(새로 만드는 문서부터 새 이름 사용).</p>
      </div>
      {AGENT_IDS.map((id) => {
        const P = AGENTS[id], a = agents[id], i = info.find((x) => x.id === id);
        return (
          <div key={id} className="card staff" style={{ ['--accent' as string]: P.appearance.accent }}>
            <div className="row-between">
              <div><b className="staff-name">{P.name}</b> {P.titleKo} <small className="muted">{P.titleEn}</small></div>
              <span className="chip">{STATUS_LABEL_KO[a.status]}</span>
            </div>
            <NameEditor id={id} />
            <div className="muted small">{P.gender === 'male' ? '남성' : '여성'} · 3D 모델: {kinds[id] === 'glb' ? '실사형 GLB' : '임시 3D 모델(PROXY)'} · 모델 {i?.model ?? (P.modelTier === 'heavy' ? '고성능 등급' : '표준 등급')}</div>
            <h4>담당 업무</h4>
            <ul className="duties">{P.duties.map((d) => <li key={d}>{d}</li>)}</ul>
            <h4>도구 권한</h4>
            <div className="chips">{P.tools.map((t) => <span key={t} className="chip">{TOOL_LABEL_KO[t] ?? t}</span>)}</div>
            <h4>메모리 접근 범위</h4>
            <div className="chips">{P.memoryScopes.map((m) => <span key={m} className="chip">{{ company: '회사 공통', own: '개인 전문', ceo_pref: '대표 선호', project: '프로젝트' }[m]}</span>)}</div>
            <div className="muted small">누적(이번 세션): 입력 {fmtNum(a.tokensIn)} · 출력 {fmtNum(a.tokensOut)} 토큰 · {fmtUsd(a.cost)}</div>
            <div className="btn-row">
              <button onClick={() => { useStore.getState().set({ tab: 'monitor' }); selectAgent(id); }}>사무실에서 보기</button>
              <button onClick={() => setOpen(open === id ? null : id)}>{open === id ? '시스템 프롬프트 닫기' : '시스템 프롬프트 보기'}</button>
            </div>
            {open === id && <pre className="prompt">{i?.systemPrompt ?? P.systemPrompt}</pre>}
          </div>
        );
      })}
    </div>
  );
}

// ───────────────────────────── 지식베이스 (메모리)
interface Mem { id: string; scope: string; agent_id: string | null; project_id: string | null; kind: string; content: string; updated_at: string; source: string }
const SCOPE_KO: Record<string, string> = { company: '회사 공통', agent: '직원 전문', ceo_pref: '대표 선호', project: '프로젝트' };

/** Rename box on each employee card. The CEO can use it at any time, also while a run is in progress. */
function NameEditor({ id }: { id: AgentId }) {
  const current = useStore((s) => s.names[id]);
  const [draft, setDraft] = useState(current);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setDraft(current); }, [current]);
  const save = async (value: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await renameAgent(id, value);
      setDraft(r.name);
      notify(`${AGENTS[id].titleKo} 이름: ${r.name}${r.savedOn === 'browser' ? ' — 서버에 연결되지 않아 이 브라우저에만 저장했습니다(서버가 켜지면 자동 반영)' : ' — 저장 완료'}`);
    } catch (e) { notify((e as Error).message); }
    setBusy(false);
  };
  const changed = draft.trim() !== current;
  return (
    <form className="name-editor" onSubmit={(e) => { e.preventDefault(); if (changed) save(draft); }}>
      <label htmlFor={`name-${id}`}>이름</label>
      <input id={`name-${id}`} value={draft} maxLength={AGENT_NAME_MAX} placeholder={DEFAULT_AGENT_NAMES[id]} onChange={(e) => setDraft(e.target.value)} aria-label={`${AGENTS[id].titleKo} 이름`} />
      <button type="submit" className="primary" disabled={busy || !changed}>이름 저장</button>
      <button type="button" disabled={busy || current === DEFAULT_AGENT_NAMES[id]} onClick={() => save('')}>기본 이름으로</button>
      <small className="muted">ID {id} · 최대 {AGENT_NAME_MAX}자</small>
    </form>
  );
}

export function KnowledgeTab() {
  useNames();
  const online = useStore((s) => s.serverOnline);
  const [rows, setRows] = useState<Mem[]>([]);
  const [scope, setScope] = useState('');
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [n, setN] = useState({ scope: 'company', agent_id: '', content: '' });
  const load = () => api<Mem[]>(`/api/memory${scope ? `?scope=${scope}` : ''}`).then(setRows).catch(() => setRows([]));
  useEffect(() => { if (online) load(); }, [online, scope]);
  if (!online) return <p className="note">서버 오프라인 — 메모리는 서버 데이터베이스에 저장됩니다.</p>;
  const add = async () => {
    if (!n.content.trim()) return;
    try { await api('/api/memory', { method: 'POST', body: JSON.stringify({ ...n, agent_id: n.scope === 'agent' ? n.agent_id || 'ATLAS' : null, kind: 'note' }) }); setN({ ...n, content: '' }); load(); } catch (e) { notify((e as Error).message); }
  };
  return (
    <div>
      <p className="lead">AI 직원이 다음 업무에 참고하는 <b>장기 메모리</b>입니다. 원본 대화 전체가 아니라 요약된 사실·선호·교훈만 저장하며, 대표가 언제든 확인·수정·삭제할 수 있습니다. (모델을 재학습시키는 것이 아닙니다)</p>
      <div className="row-between">
        <div className="seg">
          {['', 'company', 'agent', 'ceo_pref', 'project'].map((s) => <button key={s} className={scope === s ? 'on' : ''} onClick={() => setScope(s)}>{s ? SCOPE_KO[s] : '전체'}</button>)}
        </div>
        <span className="muted">{rows.length}개</span>
      </div>
      <div className="card add-mem">
        <select value={n.scope} onChange={(e) => setN({ ...n, scope: e.target.value })}>{Object.entries(SCOPE_KO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        {n.scope === 'agent' && <select value={n.agent_id} onChange={(e) => setN({ ...n, agent_id: e.target.value })}>{AGENT_IDS.map((a) => <option key={a} value={a}>{AGENTS[a].name}</option>)}</select>}
        <input value={n.content} onChange={(e) => setN({ ...n, content: e.target.value })} placeholder="새 메모리 (예: 대표는 결론을 먼저 제시하는 보고서를 선호한다)" />
        <button className="primary" onClick={add}>추가</button>
      </div>
      <table className="tbl">
        <thead><tr><th>범위</th><th>내용</th><th>출처</th><th>수정</th><th></th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.id}>
            <td>{SCOPE_KO[r.scope]}{r.agent_id ? ` · ${agentLabel(r.agent_id)}` : ''}</td>
            <td>{edit[r.id] !== undefined ? <textarea rows={2} value={edit[r.id]} onChange={(e) => setEdit({ ...edit, [r.id]: e.target.value })} /> : r.content}</td>
            <td className="small">{r.source}<br />{fmtDate(r.updated_at)}</td>
            <td className="btn-cell">
              {edit[r.id] !== undefined
                ? <button onClick={async () => { await api(`/api/memory/${r.id}`, { method: 'PUT', body: JSON.stringify({ content: edit[r.id] }) }); const e2 = { ...edit }; delete e2[r.id]; setEdit(e2); load(); }}>저장</button>
                : <button onClick={() => setEdit({ ...edit, [r.id]: r.content })}>수정</button>}
            </td>
            <td><button className="danger" onClick={async () => { if (confirm('이 메모리를 삭제할까요?')) { await api(`/api/memory/${r.id}`, { method: 'DELETE' }); load(); } }}>삭제</button></td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

// ───────────────────────────── 스킬 관리
interface Skill { id: string; name: string; title: string; description: string; purpose: string; inputs: string[]; procedure: string[]; tools: string[]; output_format: string; quality_criteria: string[]; permissions: AgentId[]; version: number; history: { version: number; at: string; note: string }[] }
const LIST_FIELDS = ['inputs', 'procedure', 'tools', 'quality_criteria', 'permissions'] as const;

export function SkillsTab() {
  const online = useStore((s) => s.serverOnline);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [cur, setCur] = useState<Skill | null>(null);
  const [importText, setImportText] = useState('');
  const load = () => api<Skill[]>('/api/skills').then(setSkills).catch(() => setSkills([]));
  useEffect(() => { if (online) load(); }, [online]);
  if (!online) return <p className="note">서버 오프라인 — 스킬은 서버 데이터베이스에 저장됩니다.</p>;
  const save = async () => {
    if (!cur) return;
    try { const s = await api<Skill>('/api/skills', { method: 'POST', body: JSON.stringify(cur) }); setCur(s); load(); notify(`저장됨 (v${s.version})`); } catch (e) { notify((e as Error).message); }
  };
  const doImport = async (md: string) => {
    try { const s = await api<Skill>('/api/skills/import', { method: 'POST', body: md, headers: { 'content-type': 'text/markdown' } }); setImportText(''); load(); setCur(s); notify(`가져오기 완료: ${s.name}`); } catch (e) { notify((e as Error).message); }
  };
  const blank: Skill = { id: '', name: 'new-skill', title: '새 스킬', description: '', purpose: '', inputs: [], procedure: [], tools: [], output_format: '', quality_criteria: [], permissions: [], version: 0, history: [] };
  return (
    <div className="skills">
      <div className="skills-list">
        <div className="row-between"><b>스킬 {skills.length}개</b><button onClick={() => setCur(blank)}>+ 새 스킬</button></div>
        {skills.map((s) => (
          <button key={s.id} className={`skill-item ${cur?.id === s.id ? 'on' : ''}`} onClick={() => setCur(s)}>
            <b>{s.title}</b><small>{s.name} · v{s.version}</small>
          </button>
        ))}
        <div className="card">
          <b>SKILL.md 가져오기</b>
          <p className="note small">Claude Agent Skills 형식(YAML front-matter: name, description)과 호환됩니다.</p>
          <input type="file" accept=".md,text/markdown" onChange={async (e) => { const f = e.target.files?.[0]; if (f) doImport(await f.text()); }} />
          <textarea rows={4} value={importText} onChange={(e) => setImportText(e.target.value)} placeholder={'---\nname: my-skill\ndescription: ...\n---\n# ...'} />
          <button disabled={!importText.trim()} onClick={() => doImport(importText)}>붙여넣은 내용 가져오기</button>
        </div>
      </div>
      <div className="skill-edit">
        {!cur ? <p className="note">왼쪽에서 스킬을 선택하세요. 승인 완료된 LIVE 업무는 <b>프로젝트 관리</b> 탭에서 스킬로 전환할 수 있습니다.</p> : (
          <div className="card">
            <div className="form-grid">
              <label>이름(name, 영문-하이픈)<input value={cur.name} onChange={(e) => setCur({ ...cur, name: e.target.value })} /></label>
              <label>제목<input value={cur.title} onChange={(e) => setCur({ ...cur, title: e.target.value })} /></label>
              <label className="full">설명(description — 언제 사용하는지)<textarea rows={2} value={cur.description} onChange={(e) => setCur({ ...cur, description: e.target.value })} /></label>
              <label className="full">목적<input value={cur.purpose} onChange={(e) => setCur({ ...cur, purpose: e.target.value })} /></label>
              {LIST_FIELDS.map((f) => (
                <label key={f} className="full">{{ inputs: '입력 정보', procedure: '작업 절차', tools: '사용 도구', quality_criteria: '품질 기준', permissions: '사용 권한(직원 ID)' }[f]} <small>(한 줄에 하나)</small>
                  <textarea rows={f === 'procedure' ? 5 : 2} value={(cur[f] as string[]).join('\n')} onChange={(e) => setCur({ ...cur, [f]: e.target.value.split('\n').map((x) => x.trim()).filter(Boolean) })} />
                </label>
              ))}
              <label className="full">결과물 형식<input value={cur.output_format} onChange={(e) => setCur({ ...cur, output_format: e.target.value })} /></label>
            </div>
            <div className="btn-row">
              <button className="primary" onClick={save}>저장 (새 버전)</button>
              {cur.id && <a className="btn" href={`/api/skills/${cur.id}/export`} download>SKILL.md 내보내기</a>}
              {cur.id && <button className="danger" onClick={async () => { if (confirm('스킬을 삭제할까요?')) { await api(`/api/skills/${cur.id}`, { method: 'DELETE' }); setCur(null); load(); } }}>삭제</button>}
            </div>
            {cur.history?.length > 0 && <><h4>버전 기록</h4><ul className="small">{cur.history.slice().reverse().map((h) => <li key={h.version}>v{h.version} · {fmtDate(h.at)} · {h.note}</li>)}</ul></>}
          </div>
        )}
      </div>
    </div>
  );
}
