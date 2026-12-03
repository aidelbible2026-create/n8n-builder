import { useEffect, useState } from 'react';
import { useStore } from '../../state/store';
import { api, engine } from '../../state/engine';
import { CONCEPTS, SDAIL, HOMO_ARCHITECTUS } from '../../../shared/education';
import { SCENARIOS } from '../../../shared/scenarios';
import { getWorld, setCamera } from '../OfficeView';
import { notify } from '../TopBar';
import { withAgentNames } from '../../../shared/agents';

// ───────────────────────────── 강의 시연
export function LectureTab() {
  useStore((s) => s.names);
  const live = useStore((s) => s.liveAvailable);
  const startDemo = (id: string) => { engine.startDemo(id); useStore.getState().set({ tab: 'monitor', eduMode: true }); setCamera('cinematic'); };
  return (
    <div className="lecture">
      <p className="lead">동국대학교 교양 「AI 활용과 디지털 실무혁신」 시연용 화면입니다. 큰 화면에서는 <b>전체화면(⛶)</b> + <b>교육 모드</b> + <b>자동 카메라</b>를 권장합니다.</p>
      <div className="card">
        <h3>1. 인트로</h3>
        <button className="primary" onClick={() => useStore.getState().set({ overlay: 'intro' })}>HOMO ARCHITECTUS 인트로 화면</button>
        <h3>2. 시나리오 시연</h3>
        <div className="btn-row wrap">
          {SCENARIOS.map((s) => <button key={s.id} onClick={() => startDemo(s.id)}>DEMO {s.id}. {s.title}</button>)}
        </div>
        <p className="note small">{live ? 'LIVE 시연은 업무 지시 탭에서 LIVE를 선택하세요. (실제 API 비용 발생)' : 'API 키가 없으므로 DEMO로 시연합니다. 화면 상단에 DEMO 표시가 항상 보입니다.'}</p>
        <h3>3. 진행 중 설명 포인트</h3>
        <ol>
          <li><b>{withAgentNames('ATLAS가 대표실로 와서 지시를 받는 장면')}</b> — 챗봇과 달리 에이전트는 목표를 받아 스스로 계획을 세웁니다.</li>
          <li><b>업무 배정 장면</b> — {withAgentNames('ATLAS가 각 직원 자리로 걸어가 업무를 전달합니다 (역할 분담·병렬 처리).')}</li>
          <li><b>회의 장면</b> — 회의실 디스플레이에 실제 발언과 결정 사항이 표시됩니다.</li>
          <li><b>{withAgentNames('CHECK의 검증·수정 요청')}</b> — AI 결과물도 검증이 필요합니다 (Reflection).</li>
          <li><b>대표 승인</b> — 최종 결정은 사람이 합니다 (Human-in-the-loop).</li>
        </ol>
        <h3>4. 아웃트로</h3>
        <button onClick={() => useStore.getState().set({ overlay: 'outro' })}>HOMO ARCHITECTUS 아웃트로 화면</button>
      </div>
      <h3>SDAIL 교육 모델</h3>
      <div className="sdail-cards">{(Object.keys(SDAIL) as (keyof typeof SDAIL)[]).map((k) => <div key={k} className="card"><b className="big-letter">{k}</b><b>{SDAIL[k].name} · {SDAIL[k].ko}</b><p>{SDAIL[k].desc}</p></div>)}</div>
      <h3>개념 카드 ({Object.keys(CONCEPTS).length})</h3>
      <div className="concept-grid">{Object.values(CONCEPTS).map((c) => <div key={c.key} className="card"><b>{c.title}</b><p>{c.body}</p></div>)}</div>
      <blockquote className="hq">{HOMO_ARCHITECTUS.quote2}</blockquote>
    </div>
  );
}

// ───────────────────────────── 환경설정
interface Health { auth?: { required: boolean }; liveAvailable: boolean; endpointIsMock: boolean; models: { heavy: string; standard: string }; effort: Record<string, string>; budgets: Record<string, number>; limits: Record<string, number>; webSearch: boolean }

export function SettingsTab() {
  const quality = useStore((s) => s.quality);
  const voice = useStore((s) => s.voice);
  const edu = useStore((s) => s.eduMode);
  const kinds = useStore((s) => s.modelKinds);
  const online = useStore((s) => s.serverOnline);
  const [h, setH] = useState<Health | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => { if (online) api<Health>('/api/health').then(setH).catch(() => {}); }, [online]);
  const glbCount = Object.values(kinds).filter((k) => k === 'glb').length;
  return (
    <div className="settings">
      <div className="card">
        <h3>화면</h3>
        <label className="row"><span>그래픽 품질</span>
          <select value={quality} onChange={(e) => useStore.getState().set({ quality: e.target.value as 'high' | 'low' })}>
            <option value="high">높음 (앰비언트 오클루전·고해상도 그림자)</option>
            <option value="low">낮음 (저사양 PC·노트북)</option>
          </select>
        </label>
        <label className="row"><span>교육 모드 (개념 카드·SDAIL)</span><input type="checkbox" checked={edu} onChange={(e) => useStore.getState().set({ eduMode: e.target.checked })} /></label>
        <label className="row"><span>음성 (브라우저 TTS로 회의 발언 낭독)</span><input type="checkbox" checked={voice} onChange={(e) => useStore.getState().set({ voice: e.target.checked })} /></label>
      </div>
      <div className="card">
        <h3>3D 직원 모델</h3>
        <p>현재: <b>{glbCount === 6 ? '실사형 GLB 6명' : glbCount ? `실사형 GLB ${glbCount}명 + 임시 모델 ${6 - glbCount}명` : '임시 3D 모델(PROXY) 6명'}</b></p>
        <p className="note small">임시 모델은 코드로 생성한 사람 형태 모델입니다. 실사형 캐릭터(Mixamo, Character Creator, Ready Player Me 등 Mixamo 표준 본 구조의 GLB)를 <code>public/assets/characters/ATLAS.glb</code> … <code>CHECK.glb</code>로 넣으면 자동으로 교체되며, 같은 애니메이션 시스템이 적용됩니다. 자세한 내용은 ASSET_LICENSES.md 참고.</p>
        <button disabled={loading} onClick={async () => { setLoading(true); const w = getWorld(); if (w) { const k = await w.loadRealisticModels(); useStore.getState().set({ modelKinds: k }); notify(`GLB 모델 ${Object.values(k).filter((x) => x === 'glb').length}명 로드`); } setLoading(false); }}>실사형 모델 다시 불러오기</button>
      </div>
      <div className="card">
        <h3>AI 연결 (서버 환경변수)</h3>
        {!online ? <p className="note">서버 오프라인</p> : !h ? <p>…</p> : (
          <>
            <p>LIVE 모드: <b>{h.liveAvailable ? (h.endpointIsMock ? '모의 엔드포인트(테스트용)' : '사용 가능') : '사용 불가 — ANTHROPIC_API_KEY 미설정'}</b></p>
            <p>모델: 고성능 <code>{h.models.heavy}</code> (effort {h.effort.heavy}) · 표준 <code>{h.models.standard}</code> (effort {h.effort.standard}) · 웹 검색 {h.webSearch ? '사용' : '미사용'}</p>
            <p>예산: 업무당 ${h.budgets.perRunUsd} · 일 ${h.budgets.dailyUsd} · 월 ${h.budgets.monthlyUsd}</p>
            <p>제한: 하위 업무 {h.limits.maxSubtasks}개 · 동시 실행 {h.limits.maxParallel} · 회의 {h.limits.maxMeetingsPerRun}회 · 수정 {h.limits.maxRevisionsPerRun}회 · 응답 최대 {h.limits.maxTokens} 토큰</p>
          </>
        )}
        {h && !h.liveAvailable && (
          <div className="studio-warn" role="note">
            <b>LIVE(실제 Claude) 켜는 방법 — {h.auth?.required ? '온라인 서버(Render 등)' : '내 PC'}</b>
            {h.auth?.required ? (
              <ol>
                <li><code>platform.claude.com</code> 에 로그인 → <b>API Keys</b> 에서 키를 만들고, <b>Billing</b> 에서 사용할 금액(크레딧)을 충전합니다. (Claude 앱 구독과는 별도 요금입니다)</li>
                <li>호스팅 서비스 대시보드(Render: 서비스 <b>ai-digital-office</b> → <b>Environment</b>) 에서 <b>Add Environment Variable</b> 을 누릅니다.</li>
                <li>이름 <code>ANTHROPIC_API_KEY</code>, 값에 방금 만든 키를 붙여 넣고 <b>Save, rebuild, and deploy</b> 를 누릅니다.</li>
                <li>배포가 끝나면(몇 분) 이 화면을 새로 고칩니다. 위쪽에 <b>LIVE 가능</b> 이 보이면 완료입니다. <b>도구 연동</b> 탭에서 실제 연결을 무료로 확인할 수 있습니다.</li>
              </ol>
            ) : (
              <ol>
                <li><code>platform.claude.com</code> 에서 API 키를 만들고 사용할 금액을 충전합니다.</li>
                <li>서버 폴더의 <code>.env</code> 파일에 <code>ANTHROPIC_API_KEY=...</code> 를 넣습니다(.env.example 참고).</li>
                <li>서버를 다시 시작합니다.</li>
              </ol>
            )}
          </div>
        )}
        <p className="note small">API 키는 보안을 위해 이 화면·채팅·메일에서 입력받지 않습니다. 서버 환경변수에만 넣으며, 브라우저·로그·저장소에 노출되지 않습니다. 과금은 사용한 만큼이고, 업무당·일·월 예산을 넘기 전에 대표 승인을 요청합니다.</p>
      </div>
    </div>
  );
}
