import { useEffect, useMemo, useState } from 'react';
import { useNames, useStore } from '../../state/store';
import { api, engine } from '../../state/engine';
import { agentLabel, withAgentNames } from '../../../shared/agents';
import { STUDIO_INFO, STUDIO_TYPES, VIDEO_ASPECTS, VIDEO_SECONDS, WORKFLOW_TESTS, normalizeStudioJob, studioNeeds, type StudioJob, type StudioType } from '../../../shared/studio';
import { notify } from '../TopBar';
import { setCamera } from '../OfficeView';

interface StudioInfo {
  connections: { claude: boolean; hub: boolean; n8n: boolean };
  endpointIsMock: boolean;
  limits: { maxVideoCredits: number; videoModel: string; videoResolution: string; perRunUsd: number };
}

const ICON: Record<StudioType, string> = { video: '🎬', case: '🗂', workflow: '⚙', music: '🎵' };

/**
 * 실무 스튜디오 — the 대표 hands the AI employees real work that reaches outside services.
 * Pressing the button here only SENDS the request: the work starts when the 대표 approves it in the approval window.
 */
export function StudioTab() {
  useNames();
  const online = useStore((s) => s.serverOnline);
  const member = useStore((s) => s.user?.role === 'member');
  const run = useStore((s) => s.run);
  const [info, setInfo] = useState<StudioInfo | null>(null);
  const [type, setType] = useState<StudioType>('video');
  const [title, setTitle] = useState('');
  const [brief, setBrief] = useState('');
  const [seconds, setSeconds] = useState<5 | 10>(5);
  const [aspect, setAspect] = useState<StudioJob['video']['aspect']>('9:16');
  const [source, setSource] = useState<'design' | 'paste'>('design');
  const [json, setJson] = useState('');
  const [save, setSave] = useState(true);
  const [test, setTest] = useState<StudioJob['workflow']['test']>('safe');
  const [testInput, setTestInput] = useState('');
  const [music, setMusic] = useState({ genre: 'K-pop 발라드', language: '한국어', vocal: '여성 보컬', length: '약 2분' });
  const [record, setRecord] = useState({ notion: true, sheet: true, gmail: false });
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (online) api<StudioInfo>('/api/studio').then(setInfo).catch(() => setInfo(null)); }, [online, run?.status]);

  const conn = info?.connections ?? { claude: false, hub: false, n8n: false };
  const meta = STUDIO_INFO[type];
  const raw = useMemo(() => ({ type, title, brief, video: { seconds, aspect }, workflow: { source, json, save, test, testInput }, music, record: { notion: record.notion && conn.hub, sheet: record.sheet && conn.hub, gmail: record.gmail && conn.hub } }), [type, title, brief, seconds, aspect, source, json, save, test, testInput, music, record, conn.hub]);
  const parsed = useMemo(() => normalizeStudioJob(raw), [raw]);
  const needs = 'job' in parsed ? studioNeeds(parsed.job, conn) : { missing: [], skipped: [] };
  const running = !!run && run.mode === 'live' && !['completed', 'failed'].includes(run.status);
  const pasted = type === 'workflow' && source === 'paste';

  const start = async () => {
    if ('error' in parsed) { notify(parsed.error); return; }
    setBusy(true);
    try {
      await engine.startStudio(parsed.job);
      useStore.getState().set({ tab: 'monitor' });
      if (useStore.getState().autoCamera) setCamera('cinematic');
      notify('요청을 접수했습니다. 곧 뜨는 승인 창에서 [승인]을 눌러야 작업이 시작됩니다.');
    } catch (e) { notify((e as Error).message); } finally { setBusy(false); }
  };

  if (!online) return <p className="note">서버 오프라인 — 실무 스튜디오는 서버가 실제 서비스를 호출하므로 서버 연결이 필요합니다.</p>;
  return (
    <div className="studio">
      <p className="lead">AI 직원에게 <b>실제 업무</b>를 맡깁니다. Claude·Higgsfield·n8n·노션·구글시트·지메일을 실제로 사용하며, <b>대표가 승인 창에서 [승인]을 누르기 전에는 아무것도 실행하지 않습니다</b> (AI 토큰 0 · 크레딧 0).</p>
      <div className="chips" aria-label="연결 상태">
        <span className={`chip ${conn.claude ? (info?.endpointIsMock ? 'warn' : 'ok') : 'err'}`}>Claude API {conn.claude ? (info?.endpointIsMock ? '· 모의 서버(실제 AI 아님)' : '· 연결됨') : '· 키 없음'}</span>
        <span className={`chip ${conn.hub ? 'ok' : 'off'}`}>연결 허브(Higgsfield·노션·시트·지메일·ChatGPT) {conn.hub ? '· 설정됨' : '· 미설정'}</span>
        <span className={`chip ${conn.n8n ? 'ok' : 'off'}`}>n8n API {conn.n8n ? '· 설정됨' : '· 미설정'}</span>
        <button className="ghost" onClick={() => useStore.getState().set({ tab: 'tools' })}>도구 연동에서 실제 연결 확인 →</button>
      </div>

      <div className="scenario-grid">
        {STUDIO_TYPES.map((t) => (
          <button key={t} className={`scenario ${type === t ? 'on' : ''}`} onClick={() => setType(t)}>
            <span className="sc-id">{ICON[t]}</span>
            <b>{STUDIO_INFO[t].label}</b>
            <small>담당: {agentLabel(STUDIO_INFO[t].who)}</small>
            <ul><li>{withAgentNames(STUDIO_INFO[t].summary)}</li></ul>
          </button>
        ))}
      </div>

      <div className="form-grid studio-form">
        <label className="full">제목 (비우면 내용 앞부분을 씁니다)
          <input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} placeholder="예) 2학기 AI 특강 모집 홍보" />
        </label>
        {type === 'workflow' && (
          <label className="full">워크플로를 어떻게 준비할까요?
            <select value={source} onChange={(e) => setSource(e.target.value as 'design' | 'paste')}>
              <option value="design">{withAgentNames('CODE가 Claude로 JSON을 설계 (Claude 1회)')}</option>
              <option value="paste">내가 가진 n8n JSON 붙여 넣기 (AI 호출 0회)</option>
            </select>
          </label>
        )}
        {pasted ? (
          <label className="full">n8n 워크플로 JSON
            <textarea rows={8} value={json} onChange={(e) => setJson(e.target.value)} placeholder='{ "name": "…", "nodes": [ … ], "connections": { … } }' spellCheck={false} />
          </label>
        ) : (
          <label className="full">{meta.briefLabel}
            <textarea rows={5} value={brief} maxLength={4000} onChange={(e) => setBrief(e.target.value)} placeholder={meta.briefHint} />
          </label>
        )}

        {type === 'video' && (<>
          <label>길이
            <select value={seconds} onChange={(e) => setSeconds(Number(e.target.value) as 5 | 10)}>{VIDEO_SECONDS.map((s) => <option key={s} value={s}>{s}초</option>)}</select>
          </label>
          <label>화면비
            <select value={aspect} onChange={(e) => setAspect(e.target.value as StudioJob['video']['aspect'])}>{VIDEO_ASPECTS.map((a) => <option key={a} value={a}>{a}{a === '9:16' ? ' (쇼츠·릴스)' : a === '16:9' ? ' (가로)' : ' (정사각)'}</option>)}</select>
          </label>
          <p className="note full">모델 {info?.limits.videoModel} · {info?.limits.videoResolution} · 1회 한도 {info?.limits.maxVideoCredits} 크레딧. 정확한 크레딧은 견적(무료)을 받은 뒤 2차 승인 창에 표시됩니다.</p>
        </>)}

        {type === 'workflow' && (<>
          <label>n8n에 저장
            <select value={save ? 'y' : 'n'} onChange={(e) => setSave(e.target.value === 'y')}>
              <option value="y">저장 (항상 꺼진 상태로)</option>
              <option value="n">저장 안 함</option>
            </select>
          </label>
          <label>시험 실행
            <select value={test} onChange={(e) => setTest(e.target.value as StudioJob['workflow']['test'])}>{WORKFLOW_TESTS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select>
          </label>
          <p className="note full">{WORKFLOW_TESTS.find((t) => t.id === test)?.note}</p>
          {test !== 'none' && (
            <label className="full">시험 입력값 (JSON · 비우면 빈 값)
              <textarea rows={2} value={testInput} onChange={(e) => setTestInput(e.target.value)} placeholder='{ "name": "홍길동(가상)", "email": "test@example.com", "message": "수강 문의" }' spellCheck={false} />
            </label>
          )}
        </>)}

        {type === 'music' && (<>
          <label>장르 · 분위기<input value={music.genre} maxLength={60} onChange={(e) => setMusic({ ...music, genre: e.target.value })} /></label>
          <label>가사 언어<input value={music.language} maxLength={30} onChange={(e) => setMusic({ ...music, language: e.target.value })} /></label>
          <label>보컬<input value={music.vocal} maxLength={30} onChange={(e) => setMusic({ ...music, vocal: e.target.value })} /></label>
          <label>길이<input value={music.length} maxLength={30} onChange={(e) => setMusic({ ...music, length: e.target.value })} /></label>
        </>)}

        <fieldset className="full studio-record">
          <legend>끝나면 어디에 기록할까요? {!conn.hub && <small>(연결 허브가 없어 선택할 수 없습니다 — 결과는 이 앱의 결과물 보관함에 저장됩니다)</small>}</legend>
          <label><input type="checkbox" disabled={!conn.hub} checked={record.notion && conn.hub} onChange={(e) => setRecord({ ...record, notion: e.target.checked })} /> 노션 콘텐츠 캘린더</label>
          <label><input type="checkbox" disabled={!conn.hub} checked={record.sheet && conn.hub} onChange={(e) => setRecord({ ...record, sheet: e.target.checked })} /> 구글시트 작업대장</label>
          {type === 'music' && <label><input type="checkbox" disabled={!conn.hub} checked={record.gmail && conn.hub} onChange={(e) => setRecord({ ...record, gmail: e.target.checked })} /> 지메일 초안 (발송 안 함)</label>}
        </fieldset>
      </div>

      <div className="instruction-preview">
        <b>진행 순서</b>
        <ol className="studio-steps">{meta.steps.map((s) => <li key={s} className={/승인|직접/.test(s) ? 'gate' : ''}>{withAgentNames(s)}</li>)}</ol>
      </div>
      {needs.missing.length > 0 && <div className="studio-warn err" role="alert"><b>아직 시작할 수 없습니다 — 서버에 연결이 필요합니다</b><ul>{needs.missing.map((m) => <li key={m}>{m}</li>)}</ul><small>값은 서버(호스팅 서비스의 환경변수 화면)에만 넣습니다. 방법은 환경설정 탭과 설명서를 보세요.</small></div>}
      {needs.skipped.length > 0 && <div className="studio-warn"><b>연결되지 않아 건너뛰는 단계</b><ul>{needs.skipped.map((m) => <li key={m}>{m}</li>)}</ul></div>}

      <div className="btn-row">
        <button className="primary big" disabled={busy || running || member || needs.missing.length > 0} onClick={start}>{running ? 'LIVE 업무 진행 중' : '① 승인 요청 보내기'}</button>
        <span className="note">{member ? '실무 스튜디오는 대표만 시작할 수 있습니다.' : '버튼을 눌러도 바로 실행되지 않습니다. 승인 창에서 내용을 확인하고 [승인]해야 시작합니다.'}</span>
      </div>
    </div>
  );
}
