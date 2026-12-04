import { useEffect, useRef, useState } from 'react';
import { World } from '../office3d/world';
import { Director } from '../office3d/director';
import { engine } from '../state/engine';
import { useStore, type CameraMode } from '../state/store';
import { AGENT_IDS } from '../../shared/types';
import { CONCEPTS, SDAIL } from '../../shared/education';
import { withAgentNames } from '../../shared/agents';
import { modeInfo } from '../ui';
import * as layout from '../office3d/layout';

let worldRef: World | null = null;
export const getWorld = () => worldRef;

export function setCamera(mode: CameraMode, agent: string | null = null) {
  const S = useStore.getState();
  S.set({ cameraMode: mode, autoCamera: mode === 'cinematic' });
  worldRef?.setCameraMode(mode, (agent as never) ?? S.selected);
}

/** 추적 / 클로즈업 with nobody selected: pick the employee who is busiest right now (else the 총괄) so the buttons always work. */
function pickAgentToWatch(): string {
  const S = useStore.getState();
  const busy = (id: string) => !['idle', 'done'].includes(S.agents[id as keyof typeof S.agents].status);
  for (let i = S.events.length - 1; i >= 0; i--) { const a = S.events[i].agent_id; if ((AGENT_IDS as string[]).includes(a) && busy(a)) return a; }
  return AGENT_IDS.find(busy) ?? 'ATLAS';
}

export function selectAgent(id: string | null) {
  const S = useStore.getState();
  S.set({ selected: id as never, tab: S.tab });
  if (id) setCamera(S.cameraMode === 'closeup' ? 'closeup' : 'follow', id);
}

export function OfficeView() {
  const host = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    if (!host.current) return;
    let world: World;
    try {
      world = new World(host.current);
    } catch (e) {
      setFailed(String((e as Error).message ?? e));
      return;
    }
    const director = new Director(world);
    worldRef = world;
    engine.attach(world, director);
    world.onTick = (dt) => director.tick(dt);
    world.onPick = (id) => selectAgent(id);
    const S0 = useStore.getState();
    world.setQuality(S0.quality);
    world.setBubbles(S0.bubbles);
    if (S0.autoCamera) world.setCameraMode('cinematic');

    const updateLabels = () => {
      const S = useStore.getState();
      for (const id of AGENT_IDS) world.updateLabel(id, S.agents[id], S.selected === id, world.chars[id].rigKind);
    };
    updateLabels();
    const unsub = useStore.subscribe((s, p) => {
      if (s.agents !== p.agents || s.selected !== p.selected || s.modelKinds !== p.modelKinds) updateLabels();
      if (s.names !== p.names) { updateLabels(); world.refreshNames(); director.refreshNames(); }
      if (s.quality !== p.quality) world.setQuality(s.quality);
      if (s.bubbles !== p.bubbles) world.setBubbles(s.bubbles);
      if (s.paused !== p.paused) world.holdBubbles = s.paused;
    });
    const ro = new ResizeObserver(() => world.resize());
    ro.observe(host.current);
    // drop-in realistic GLB characters, if the user supplied them (public/assets/characters)
    world.loadRealisticModels().then((kinds) => { useStore.getState().set({ modelKinds: kinds }); updateLabels(); }).catch(() => {});
    (window as unknown as { __world: World; __director: Director }).__world = world;
    (window as unknown as { __world: World; __director: Director }).__director = director;
    (window as unknown as { __layout: typeof layout }).__layout = layout;
    return () => { unsub(); ro.disconnect(); world.dispose(); worldRef = null; };
  }, []);

  return (
    <div className="office-view">
      <div className="gl-host" ref={host} />
      {failed && <div className="gl-failed">3D 렌더링을 시작할 수 없습니다 (WebGL 2 필요): {failed}</div>}
      <RunHeader />
      <LectureBar />
      <CameraBar />
      <EduCard />
      <ModelNotice />
    </div>
  );
}

function RunHeader() {
  const run = useStore((s) => s.run);
  const paused = useStore((s) => s.paused);
  const sdailDone = useStore((s) => s.sdailDone);
  const concept = useStore((s) => s.concept);
  const edu = useStore((s) => s.eduMode);
  const mock = useStore((s) => s.endpointIsMock);
  if (!run) {
    return (
      <div className="run-header idle">
        <div className="run-title">업무 대기 중 — 상단 <b>업무 지시</b> 또는 <b>강의 시연</b>에서 시작하세요</div>
      </div>
    );
  }
  const m = modeInfo(run.mode, mock);
  const p = run.progress;
  const pct = p && p.total ? Math.round((p.done / p.total) * 100) : 0;
  const statusKo: Record<string, string> = { in_progress: '진행 중', completed: '완료', failed: '실패', awaiting_approval: '대표 승인 대기', paused: '일시정지' };
  return (
    <div className="run-header">
      <div className={`mode-strip ${m.cls}`}>{m.label} — {m.desc}{run.replayOf && <> · 원본 실행 {new Date(run.replayOf.date).toLocaleString('ko-KR')}{run.replayOf.mock ? ' (모의 엔드포인트 기록)' : ''}</>}</div>
      <div className="run-row">
        <div className="run-title" title={run.instruction}>{run.title}</div>
        <div className="run-status">{paused ? '일시정지' : statusKo[run.status] ?? run.status}</div>
      </div>
      <div className="progress" aria-label="진행률">
        <div className="progress-bar" style={{ width: `${pct}%` }} />
        <span className="progress-text">{p ? `완료된 하위 업무 ${p.done} / ${p.total} (${pct}%)` : '계획 수립 전 — 진행률은 완료된 하위 업무 수로만 계산됩니다'}</span>
      </div>
      {edu && (
        <div className="sdail">
          {(Object.keys(SDAIL) as (keyof typeof SDAIL)[]).map((k) => (
            <div key={k} className={`sdail-step ${sdailDone.includes(k) ? 'done' : ''} ${concept?.sdail === k ? 'now' : ''}`} title={SDAIL[k].desc}>
              <b>{k}</b><span>{SDAIL[k].name}</span><small>{SDAIL[k].ko}</small>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function LectureBar() {
  const run = useStore((s) => s.run);
  const paused = useStore((s) => s.paused);
  const speed = useStore((s) => s.speed);
  const edu = useStore((s) => s.eduMode);
  const auto = useStore((s) => s.autoCamera);
  const voice = useStore((s) => s.voice);
  const bubbles = useStore((s) => s.bubbles);
  const stroll = useStore((s) => s.ceoStroll);
  const canStep = run && run.mode !== 'live';
  const toggleFs = () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.(); };
  const wrap = (f: () => unknown) => async () => { try { await f(); } catch (e) { useStore.getState().set({ toast: (e as Error).message }); } };
  return (
    <div className="lecture-bar" role="toolbar" aria-label="강의 시연 제어">
      <button className="primary" onClick={() => useStore.getState().set({ tab: 'command' })}>▶ 업무 시작</button>
      <button disabled={!run || paused} onClick={wrap(() => engine.pause())}>⏸ 일시정지</button>
      <button disabled={!run || !paused} onClick={wrap(() => engine.resume())}>⏵ 재개</button>
      <button disabled={!canStep} title={run?.mode === 'live' ? 'LIVE는 실제 API 작업이므로 단계 실행을 지원하지 않습니다' : '다음 이벤트 1개만 실행'} onClick={() => engine.step()}>⏭ 단계</button>
      <label className="speed" title={run?.mode === 'live' ? 'LIVE: 걷는 속도와 단계 사이 연출 간격이 빨라집니다. AI가 실제로 일하는 시간은 그대로입니다.' : '재생 속도 (걷는 속도도 함께, 최대 3배)'}>
        속도
        <select value={speed} onChange={(e) => engine.setSpeed(Number(e.target.value))}>
          {[0.5, 1, 1.5, 2, 3, 4].map((v) => <option key={v} value={v}>{v}×</option>)}
        </select>
      </label>
      <button disabled={!run} onClick={wrap(async () => { if (run?.mode === 'live' && run.status !== 'completed' && run.status !== 'failed') await engine.stop(); engine.reset(); })}>⟲ 초기화</button>
      <span className="sep" />
      <button className={auto ? 'on' : ''} onClick={() => setCamera(auto ? 'overview' : 'cinematic')}>🎥 자동 카메라</button>
      <button className={edu ? 'on' : ''} onClick={() => useStore.getState().set({ eduMode: !edu })}>🎓 교육 모드</button>
      <button className={bubbles ? 'on' : ''} title="직원끼리 주고받는 짧은 말을 말풍선으로 보여 줍니다. 업무 제목·지적 내용은 실제 이벤트에서 가져오고, 인사말은 화면 연출용 정형 문구입니다." onClick={() => useStore.getState().set({ bubbles: !bubbles })}>💬 말풍선</button>
      <button className={stroll ? 'on' : ''} title="대표가 자리에만 앉아 있지 않고 사무실을 돌아다니며 직원들과 인사·잡담·커피 타임을 가집니다. 화면 연출이며(말풍선에 '잡담' 표시) 업무·AI 호출이 아닙니다. 지시·보고·승인이 생기면 바로 자리로 돌아옵니다." onClick={() => useStore.getState().set({ ceoStroll: !stroll })}>🚶 산책</button>
      <button className={voice ? 'on' : ''} title="브라우저 내장 음성 합성(TTS)으로 회의 발언을 읽습니다" onClick={() => useStore.getState().set({ voice: !voice })}>🔊 음성</button>
      <button onClick={toggleFs}>⛶ 전체화면</button>
    </div>
  );
}

const CAMS: { id: CameraMode; label: string; needsAgent?: boolean }[] = [
  { id: 'overview', label: '전체' }, { id: 'free', label: '자유' }, { id: 'follow', label: '추적', needsAgent: true },
  { id: 'closeup', label: '클로즈업', needsAgent: true }, { id: 'meeting', label: '회의실' }, { id: 'ceo_office', label: '대표실' },
  { id: 'ceo_fp', label: '대표 시점' }, { id: 'ceo_follow', label: '대표 추적' }, { id: 'cinematic', label: '시네마틱' },
];

function CameraBar() {
  const mode = useStore((s) => s.cameraMode);
  const sel = useStore((s) => s.selected);
  return (
    <div className="camera-bar" role="toolbar" aria-label="카메라">
      <span className="cam-label">카메라</span>
      {CAMS.map((c) => (
        <button key={c.id} className={mode === c.id ? 'on' : ''}
          title={c.needsAgent ? (sel ? '선택한 직원을 따라갑니다' : '직원을 고르지 않았으면 지금 가장 바쁜 직원(없으면 총괄)을 따라갑니다 — 다른 직원은 클릭해서 바꾸세요') : c.id === 'ceo_follow' ? '돌아다니는 대표를 따라갑니다' : ''}
          onClick={() => {
            if (!c.needsAgent) { setCamera(c.id, sel); return; }
            const who = sel ?? pickAgentToWatch();
            if (!sel) useStore.getState().set({ selected: who as never });
            setCamera(c.id, who);
          }}>{c.label}</button>
      ))}
    </div>
  );
}

function EduCard() {
  const edu = useStore((s) => s.eduMode);
  const concept = useStore((s) => s.concept);
  useStore((s) => s.names);
  const [hidden, setHidden] = useState<number | null>(null);
  if (!edu || !concept || hidden === concept.at) return null;
  const c = CONCEPTS[concept.key];
  if (!c) return null;
  return (
    <div className="edu-card" key={concept.at}>
      <div className="edu-head"><span className="edu-tag">지금 일어나는 일 · {SDAIL[concept.sdail].name}</span><button className="x" aria-label="닫기" onClick={() => setHidden(concept.at)}>×</button></div>
      <div className="edu-title">{withAgentNames(c.title)}</div>
      <div className="edu-body">{withAgentNames(c.body)}</div>
    </div>
  );
}

/** Always-visible honesty label: the characters are temporary procedural models until real GLB assets are supplied. */
function ModelNotice() {
  const kinds = useStore((s) => s.modelKinds);
  const proxies = AGENT_IDS.filter((id) => kinds[id] !== 'glb').length;
  if (!proxies) return null;
  return (
    <button className="model-notice" title="코드로 생성한 임시 사람 모델입니다. 실사형 GLB를 public/assets/characters 에 넣으면 자동 교체됩니다. (환경설정 탭 참고)" onClick={() => useStore.getState().set({ tab: 'settings' })}>
      임시 3D 모델(PROXY) {proxies}명 · 실사형 캐릭터 미탑재
    </button>
  );
}
