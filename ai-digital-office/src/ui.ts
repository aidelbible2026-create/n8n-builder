import type { EventType, RunMode } from '../shared/types';

export const EVENT_LABEL_KO: Record<EventType, string> = {
  TASK_RECEIVED: '업무 접수', PLANNING_STARTED: '계획 수립 시작', PLAN_CREATED: '계획 확정', TASK_ASSIGNED: '업무 배정',
  RESEARCH_STARTED: '조사 시작', DOCUMENT_WRITING: '문서 작성', DEVELOPMENT_STARTED: '개발 시작', CONTENT_GENERATION_STARTED: '콘텐츠 제작',
  TOOL_CALL_STARTED: '도구 호출', TOOL_CALL_FINISHED: '도구 완료', COLLABORATION_REQUESTED: '협업 요청', AGENT_MESSAGE: '메시지',
  MEETING_STARTED: '회의 시작', MEETING_ENDED: '회의 종료', SUBTASK_COMPLETED: '하위업무 완료', REVIEW_STARTED: '검토 시작',
  REVIEW_COMPLETED: '검토 완료', REVISION_REQUESTED: '수정 요청', INTEGRATION_STARTED: '통합 시작', APPROVAL_REQUIRED: '승인 요청',
  APPROVAL_RESOLVED: '승인 결정', TASK_COMPLETED: '업무 완료', TASK_FAILED: '실패', RUN_PAUSED: '일시정지', RUN_RESUMED: '재개',
  CEO_DIRECTIVE: '대표 지시', AGENT_IDLE: '대기',
};

export const MODE_INFO: Record<RunMode, { label: string; desc: string; cls: string }> = {
  live: { label: 'LIVE', desc: '실제 Claude API로 AI 직원이 일하는 중', cls: 'mode-live' },
  demo: { label: 'DEMO · 시뮬레이션', desc: '오프라인 시뮬레이션 — 실제 AI가 생성한 결과가 아닙니다', cls: 'mode-demo' },
  replay: { label: 'REPLAY · 기록 재생', desc: '과거 LIVE 실행 기록을 재생 중 — 지금 실행되는 작업이 아닙니다', cls: 'mode-replay' },
};

/** LIVE against a mock/test endpoint must never read as "real Claude API". */
export const LIVE_MOCK_INFO = { label: 'LIVE · 모의 엔드포인트', desc: '테스트용 모의 서버에 연결됨 — 실제 Claude(AI) 응답이 아닙니다', cls: 'mode-live mode-mock' };
export const modeInfo = (mode: RunMode, mock: boolean) => (mode === 'live' && mock ? LIVE_MOCK_INFO : MODE_INFO[mode]);

export const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString('ko-KR', { hour12: false });
export const fmtDate = (iso: string) => new Date(iso).toLocaleString('ko-KR', { hour12: false });
export const fmtUsd = (n: number) => `$${(n ?? 0).toFixed(n > 0 && n < 0.01 ? 4 : 3)}`;
export const fmtKrw = (usd: number, rate = 1400) => `약 ${Math.round((usd ?? 0) * rate).toLocaleString('ko-KR')}원`;
export const fmtNum = (n: number) => (n ?? 0).toLocaleString('ko-KR');
export const elapsed = (iso: string | null) => {
  if (!iso) return '';
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  return s < 60 ? `${s}초` : `${Math.floor(s / 60)}분 ${s % 60}초`;
};
