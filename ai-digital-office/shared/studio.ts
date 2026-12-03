// ─────────────────────────────────────────────────────────────
// 실무 스튜디오 — real work the AI employees carry out with outside services.
// Shared by the server (validation, pipeline) and the browser (form, labels).
//
// Rule of this feature: NOTHING runs before the 대표 approves.
//   1차 승인 (studio_start)  → only then is the first AI call made
//   2차 승인 (studio_action) → only then is a paid / external step executed
// ─────────────────────────────────────────────────────────────

export type StudioType = 'video' | 'case' | 'workflow' | 'music';
export const STUDIO_TYPES: StudioType[] = ['video', 'case', 'workflow', 'music'];

export interface StudioJob {
  type: StudioType;
  title: string;
  /** the real case / topic / description typed by the 대표 */
  brief: string;
  video: { seconds: 5 | 10; aspect: '9:16' | '16:9' | '1:1' };
  workflow: {
    /** design = CODE writes the n8n JSON with Claude · paste = the 대표 pastes a JSON (no AI call at all) */
    source: 'design' | 'paste';
    json: string;
    /** store the workflow in n8n (always switched off / inactive) */
    save: boolean;
    /** none = no run · safe = outside-facing nodes disabled · real = runs as designed (may really send things) */
    test: 'none' | 'safe' | 'real';
    testInput: string;
  };
  music: { genre: string; language: string; vocal: string; length: string };
  /** where the result is written when the work is done (each one is named in the approval text) */
  record: { notion: boolean; sheet: boolean; gmail: boolean };
}

export const STUDIO_INFO: Record<StudioType, { label: string; who: string; summary: string; steps: string[]; briefLabel: string; briefHint: string }> = {
  video: {
    label: '영상 제작',
    who: 'PIXEL',
    summary: 'PIXEL이 Claude로 기획·프롬프트를 쓰고, 승인 뒤 Higgsfield에서 실제 영상을 만들어 노션·구글시트에 기록합니다.',
    steps: ['1차 승인', '영상 기획·프롬프트 (Claude 1회)', '규칙 점검 (토큰 0)', '크레딧 견적 (무료)', '2차 승인 — 크레딧 사용', 'Higgsfield 영상 생성', '노션·시트 기록'],
    briefLabel: '어떤 영상인가요? (주제·사례)',
    briefHint: '예) 2학기 "AI 활용과 디지털 실무혁신" 특강 모집 홍보 쇼츠. 밝고 미래적인 강의실 분위기, 마지막에 "지금 신청하세요" 느낌.',
  },
  case: {
    label: '실제 사례 업무',
    who: 'ATLAS',
    summary: '실제 사례를 넣으면 ATLAS가 직원들에게 나눠 맡기고(Claude), 검증·통합한 최종 보고서를 승인 뒤 노션·구글시트에 기록합니다.',
    steps: ['1차 승인', '계획 → 배정 → 실행 → 검증 → 통합 (Claude)', '최종 승인', '노션·시트 기록'],
    briefLabel: '실제 사례 / 업무 지시',
    briefHint: '예) 다음 달 교수학습개발센터와 공동으로 여는 "AI 실무 워크숍" 운영계획서와 참가 안내문, 진행 체크리스트를 만들어 줘. 정원 40명, 3시간.',
  },
  workflow: {
    label: 'n8n 워크플로 구축',
    who: 'CODE',
    summary: 'CODE가 Claude로 n8n JSON을 설계(또는 붙여 넣은 JSON 사용)하고, 오류를 점검한 뒤 승인받아 n8n에 저장·시험 실행합니다.',
    steps: ['1차 승인', '워크플로 JSON 설계 (Claude 1회 · 붙여넣기는 0회)', 'JSON 정적 점검 (토큰 0)', '2차 승인 — n8n 저장·실행', 'n8n 저장 (꺼진 상태)', '시험 실행·오류 확인'],
    briefLabel: '무엇을 자동화할까요?',
    briefHint: '예) 웹훅으로 수강 문의(이름, 이메일, 문의내용)가 들어오면 문의 유형을 분류하고, 구글시트에 한 줄 추가한 뒤, 답장 초안을 만든다.',
  },
  music: {
    label: '음원 제작 (Suno)',
    who: 'PIXEL',
    summary: 'ChatGPT가 가사 초안을 쓰고 PIXEL이 Claude로 다듬어 Suno용 프롬프트를 완성합니다. Suno에서 만든 곡 링크를 넣으면 노션·지메일 초안으로 가져옵니다.',
    steps: ['1차 승인', '가사 초안 (ChatGPT 1회)', '검수·Suno 프롬프트 (Claude 1회)', '규칙 점검 (토큰 0)', 'Suno에서 곡 제작 (대표가 직접) → 링크 제출', '노션·지메일 초안·시트 기록'],
    briefLabel: '어떤 노래인가요? (주제·사례)',
    briefHint: '예) "AI 활용과 디지털 실무혁신" 수업 종강을 기념하는 응원가. 한 학기 동안 AI와 함께 성장한 학생들 이야기.',
  },
};

export const VIDEO_SECONDS = [5, 10] as const;
export const VIDEO_ASPECTS = ['9:16', '16:9', '1:1'] as const;
export const WORKFLOW_TESTS: { id: StudioJob['workflow']['test']; label: string; note: string }[] = [
  { id: 'safe', label: '안전 시험 실행', note: '메일·시트·AI 같은 바깥 노드는 꺼 둔 시험용 사본으로 흐름만 확인 (권장)' },
  { id: 'real', label: '실제 시험 실행', note: '설계 그대로 실행 — 연결된 계정이 있으면 실제로 전송·기록될 수 있음' },
  { id: 'none', label: '실행 안 함', note: '점검(과 저장)만 합니다' },
];

const str = (v: unknown, max: number) => (typeof v === 'string' ? v : '').replace(/\u0000/g, '').trim().slice(0, max);
const pick = <T extends string | number>(v: unknown, allowed: readonly T[], d: T): T => (allowed.includes(v as T) ? (v as T) : d);

/** Validate and normalise what the browser sent. Returns the job or a Korean error message. */
export function normalizeStudioJob(raw: unknown): { job: StudioJob } | { error: string } {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  if (!STUDIO_TYPES.includes(b.type)) return { error: '작업 종류를 고르세요 (영상 제작 / 실제 사례 업무 / n8n 워크플로 구축 / 음원 제작).' };
  const type = b.type as StudioType;
  const brief = str(b.brief, 4000);
  const wf = b.workflow ?? {};
  const source = pick(wf.source, ['design', 'paste'] as const, 'design');
  const json = str(wf.json, 400_000);
  if (type === 'workflow' && source === 'paste') {
    if (json.length < 20) return { error: '붙여 넣을 n8n 워크플로 JSON을 입력하세요.' };
  } else if (brief.length < 5) return { error: '내용을 5자 이상 입력하세요.' };
  const title = str(b.title, 80) || (brief || 'n8n 워크플로').replace(/\s+/g, ' ').slice(0, 40);
  const rec = b.record ?? {};
  const job: StudioJob = {
    type, title, brief,
    video: { seconds: pick(Number(b.video?.seconds), VIDEO_SECONDS, 5), aspect: pick(b.video?.aspect, VIDEO_ASPECTS, '9:16') },
    workflow: { source, json: source === 'paste' ? json : '', save: wf.save !== false, test: pick(wf.test, ['none', 'safe', 'real'] as const, 'safe'), testInput: str(wf.testInput, 4000) },
    music: { genre: str(b.music?.genre, 60) || 'K-pop 발라드', language: str(b.music?.language, 30) || '한국어', vocal: str(b.music?.vocal, 30) || '여성 보컬', length: str(b.music?.length, 30) || '약 2분' },
    record: { notion: !!rec.notion, sheet: !!rec.sheet, gmail: type === 'music' && !!rec.gmail },
  };
  if (type === 'workflow' && job.workflow.testInput) {
    try { const t = JSON.parse(job.workflow.testInput); if (!t || typeof t !== 'object' || Array.isArray(t)) throw new Error('x'); }
    catch { return { error: '시험 입력값은 { "이름": "값" } 모양의 JSON이어야 합니다. 비워 두면 빈 값으로 시험합니다.' }; }
  }
  return { job };
}

/** Which connections a job needs. `missing` blocks the start; `skipped` are optional steps that will be left out (and said so). */
export function studioNeeds(job: StudioJob, conn: { claude: boolean; hub: boolean; n8n: boolean }) {
  const missing: string[] = [];
  const skipped: string[] = [];
  const needClaude = !(job.type === 'workflow' && job.workflow.source === 'paste');
  if (needClaude && !conn.claude) missing.push('Claude API 키 (ANTHROPIC_API_KEY)');
  if (job.type === 'video' && !conn.hub) missing.push('연결 허브 (HUB_URL · HUB_SECRET) — Higgsfield 영상 생성에 필요');
  if (job.type === 'workflow' && (job.workflow.save || job.workflow.test !== 'none') && !conn.n8n) missing.push('n8n API (N8N_BASE_URL · N8N_API_KEY) — 저장·시험 실행에 필요. "저장 안 함 + 실행 안 함"으로 바꾸면 점검만 할 수 있습니다');
  if (!conn.hub) {
    if (job.type === 'music') skipped.push('ChatGPT 가사 초안 (연결 허브 없음 → Claude가 처음부터 작성)');
    if (job.record.notion) skipped.push('노션 기록');
    if (job.record.sheet) skipped.push('구글시트 기록');
    if (job.record.gmail) skipped.push('지메일 초안');
  }
  return { missing, skipped };
}

/** A Suno song link the 대표 pastes back. Only Suno's own addresses are accepted. */
export function parseSunoLinks(text: string): string[] {
  const out: string[] = [];
  for (const m of String(text ?? '').matchAll(/https:\/\/[^\s<>"')]+/g)) {
    try {
      const u = new URL(m[0]);
      if (/^(www\.|app\.)?suno\.(com|ai)$/.test(u.hostname) && u.pathname.length > 1 && !out.includes(u.href)) out.push(u.href);
    } catch { /* not a URL */ }
  }
  return out.slice(0, 4);
}
