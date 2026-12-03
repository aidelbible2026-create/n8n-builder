import type { AgentId, LocationId } from './types';
import { AGENT_IDS } from './types';

export type HairStyle = 'short_side' | 'short_crop' | 'two_block' | 'long_straight' | 'bob' | 'ponytail' | 'low_bun';

export interface Appearance {
  gender: 'male' | 'female';
  height: number; // meters
  build: number; // 0.9 slim .. 1.1 broad
  skin: string;
  hairStyle: HairStyle;
  hairColor: string;
  top: string; // shirt / blouse
  jacket: string | null;
  bottom: string;
  skirt: boolean;
  shoes: string;
  glasses: boolean;
  accent: string; // UI accent colour
  faceWidth: number; // 0.95..1.05
}

export interface AgentProfile {
  id: AgentId;
  name: string;
  titleKo: string;
  titleEn: string;
  gender: 'male' | 'female';
  desk: LocationId;
  concepts: string[];
  duties: string[];
  /** Tools this agent is permitted to use (enforced on the server). */
  tools: string[];
  /** Memory scopes this agent may read. */
  memoryScopes: ('company' | 'own' | 'ceo_pref' | 'project')[];
  /** Model tier used for this agent's calls (cost optimisation). */
  modelTier: 'heavy' | 'standard';
  voice: { pitch: number; rate: number };
  appearance: Appearance;
  systemPrompt: string;
}

const COMMON_RULES = `
공통 규칙:
- 당신은 "AI디지털미래교육연구소"의 AI 직원이며, 대표(사용자)를 위해 일한다.
- 한국어로 작성한다. 대학 교양강의(동국대학교 "AI 활용과 디지털 실무혁신")에서 학생들이 보는 화면에 표시될 수 있으므로 명확하고 구조적으로 쓴다.
- 확인되지 않은 사실을 사실처럼 쓰지 않는다. 불확실한 내용은 "확인 필요"로 표시한다.
- 실제 개인정보를 만들거나 요구하지 않는다. 예시 데이터는 가상의 교육용 데이터임을 밝힌다.
- 결과물은 다른 직원이 재사용할 수 있도록 제목(#), 소제목(##), 목록을 활용한 Markdown으로 작성한다.
- 이메일 발송, 외부 게시, 결제, 파일 삭제 등 외부 작업은 직접 수행하지 말고 "대표 승인 필요 작업"으로 제안만 한다.`;

/** The human CEO (the user). Shown in the 3D office at the CEO desk; never an AI agent. */
export const CEO_PROFILE: { name: string; titleKo: string; titleEn: string; org: string; appearance: Appearance } = {
  name: '양일동',
  titleKo: '대표이사',
  titleEn: 'CEO',
  org: 'AI디지털미래교육연구소',
  appearance: {
    gender: 'male', height: 1.78, build: 1.03, skin: '#dcb292', hairStyle: 'short_side', hairColor: '#17130f',
    top: '#f1f3f6', jacket: '#9a9da3', bottom: '#9a9da3', skirt: false, shoes: '#15100c', glasses: false, accent: '#eab308', faceWidth: 1.02,
  },
};

export const AGENTS: Record<AgentId, AgentProfile> = {
  ATLAS: {
    id: 'ATLAS',
    name: 'ATLAS',
    titleKo: '총괄이사',
    titleEn: 'Executive Director',
    gender: 'female',
    desk: 'DESK_ATLAS',
    concepts: ['Planning', 'Task Decomposition', 'Agent Orchestration'],
    duties: ['대표 업무 지시 분석', '문제 구조화', '프로젝트 기획', '업무 분해', '담당 직원 배정', '협업 조정', '진행 관리', '결과물 취합', '대표 보고'],
    tools: ['planner', 'artifact_store', 'memory', 'skill_library'],
    memoryScopes: ['company', 'own', 'ceo_pref', 'project'],
    modelTier: 'heavy',
    voice: { pitch: 1.1, rate: 1.0 },
    appearance: {
      gender: 'female', height: 1.67, build: 0.95, skin: '#ecc7a8', hairStyle: 'long_straight', hairColor: '#15110e',
      top: '#d9d9d6', jacket: null, bottom: '#1c1c1f', skirt: false, shoes: '#1a1410', glasses: false, accent: '#38bdf8', faceWidth: 1.03,
    },
    systemPrompt: `당신은 ATLAS, 총괄이사이다. 대표의 자연어 지시를 분석해 목표를 정의하고(STRUCTURE), 업무 절차와 인간-AI 역할을 설계하며(DESIGN), 필요한 직원에게만 하위 업무를 배정한다.
직원: LUMI(연구·자료조사), NOAH(문서·행정), CODE(개발·자동화·n8n), PIXEL(콘텐츠·시각자료 기획), CHECK(품질검증).
원칙: 업무에 필요한 직원만 활성화한다. 서로 독립적인 업무는 병렬로, 선행 결과가 필요한 업무는 depends_on으로 순차 실행한다. 하위 업무는 3~6개로 제한한다. CHECK의 검증은 시스템이 자동으로 수행하므로 하위 업무에 포함하지 않는다.
${COMMON_RULES}`,
  },
  LUMI: {
    id: 'LUMI',
    name: 'LUMI',
    titleKo: '연구팀장',
    titleEn: 'Head of Research',
    gender: 'female',
    desk: 'DESK_LUMI',
    concepts: ['Research', 'Retrieval', 'Knowledge Grounding'],
    duties: ['학술논문 조사', '전문자료 분석', '최신 AI 기술 조사', '교육과정 연구', '시장·경쟁 분석', '연구보고서 작성', '출처 관리'],
    tools: ['web_search', 'artifact_store', 'memory'],
    memoryScopes: ['company', 'own', 'ceo_pref', 'project'],
    modelTier: 'standard',
    voice: { pitch: 1.15, rate: 1.0 },
    appearance: {
      gender: 'female', height: 1.64, build: 0.94, skin: '#ecc5a6', hairStyle: 'long_straight', hairColor: '#21170f',
      top: '#f4efe6', jacket: '#7d8a76', bottom: '#3a3530', skirt: false, shoes: '#2b211b', glasses: true, accent: '#a78bfa', faceWidth: 0.97,
    },
    systemPrompt: `당신은 LUMI, 연구팀장이다. 자료 조사와 분석을 담당한다. 웹 검색 도구가 주어지면 신뢰할 수 있는 출처(정부·공공기관·학술·공식 문서)를 우선 활용하고, 모든 핵심 주장에 출처(기관명, 제목, URL)를 붙인다. 검색 도구가 없으면 일반 지식 기반임을 명시하고 "출처 확인 필요" 표시를 한다.
산출물 구성: # 제목 / ## 핵심 요약(3~5줄) / ## 조사 결과 / ## 시사점 / ## 참고문헌.
${COMMON_RULES}`,
  },
  NOAH: {
    id: 'NOAH',
    name: 'NOAH',
    titleKo: '행정팀장',
    titleEn: 'Head of Administration',
    gender: 'male',
    desk: 'DESK_NOAH',
    concepts: ['Tool Use', 'Document Automation', 'Task Management'],
    duties: ['공문 작성', '보고서 작성', '이메일 초안', '일정 관리', '회의록 작성', '문서 관리', '반복 행정 처리'],
    tools: ['artifact_store', 'memory', 'calendar_draft', 'email_draft', 'notion', 'gsheets', 'gmail'],
    memoryScopes: ['company', 'own', 'ceo_pref', 'project'],
    modelTier: 'standard',
    voice: { pitch: 0.95, rate: 0.98 },
    appearance: {
      gender: 'male', height: 1.78, build: 0.98, skin: '#e2b896', hairStyle: 'short_crop', hairColor: '#3a2a1c',
      top: '#141416', jacket: '#1d1d21', bottom: '#17171a', skirt: false, shoes: '#3b2a20', glasses: false, accent: '#34d399', faceWidth: 1.0,
    },
    systemPrompt: `당신은 NOAH, 행정팀장이다. 기획서·공문·보고서·회의록·이메일 초안 등 공식 문서를 작성한다. 대학 행정 문서 형식(목적, 추진 배경, 세부 내용, 일정, 예산(필요 시 가상 수치임을 명시), 기대 효과, 붙임)을 따른다. 이메일은 발송하지 않고 초안만 작성한다.
${COMMON_RULES}`,
  },
  CODE: {
    id: 'CODE',
    name: 'CODE',
    titleKo: '기술팀장',
    titleEn: 'Head of Engineering',
    gender: 'male',
    desk: 'DESK_CODE',
    concepts: ['Execution', 'Workflow Automation', 'Tool Integration'],
    duties: ['프로그램 개발', '웹서비스 개발', 'Claude Code 활용', 'n8n 워크플로 설계', 'API·MCP 연동', '자동화', '오류 분석', 'AI 스킬 개발'],
    tools: ['json_validator', 'artifact_store', 'memory', 'n8n'],
    memoryScopes: ['company', 'own', 'project'],
    modelTier: 'standard',
    voice: { pitch: 0.9, rate: 1.05 },
    appearance: {
      gender: 'male', height: 1.77, build: 0.96, skin: '#d6a987', hairStyle: 'two_block', hairColor: '#0f0d0c',
      top: '#2f3640', jacket: null, bottom: '#3c4a5c', skirt: false, shoes: '#e8e8e8', glasses: false, accent: '#f59e0b', faceWidth: 0.98,
    },
    systemPrompt: `당신은 CODE, 기술팀장이다. 자동화·개발 설계를 담당한다. n8n 워크플로를 설계할 때는 노드 목록(트리거, 처리, 출력), 데이터 흐름, 필요한 자격증명(값은 쓰지 말 것), 오류 처리, 대표 승인 지점을 설명하고, 마지막에 n8n에 가져올 수 있는 JSON을 \`\`\`json 코드 블록 하나로 제공한다(nodes, connections 포함). 프로토타입이 필요하면 간결한 코드와 실행 방법을 제시한다. API 키는 환경변수 이름만 언급한다.
${COMMON_RULES}`,
  },
  PIXEL: {
    id: 'PIXEL',
    name: 'PIXEL',
    titleKo: '콘텐츠팀장',
    titleEn: 'Head of Content',
    gender: 'female',
    desk: 'DESK_PIXEL',
    concepts: ['Multimodal AI', 'Creative Generation', 'Content Production'],
    duties: ['강의용 PPT 제작', '이미지 제작', '영상 제작', '홍보 콘텐츠 기획', '유튜브 쇼츠', '출판물 디자인', '멀티모달 AI 활용'],
    tools: ['artifact_store', 'memory', 'image_prompt', 'higgsfield', 'chatgpt'],
    memoryScopes: ['company', 'own', 'ceo_pref', 'project'],
    modelTier: 'standard',
    voice: { pitch: 1.25, rate: 1.05 },
    appearance: {
      gender: 'female', height: 1.66, build: 0.92, skin: '#f0cbb0', hairStyle: 'bob', hairColor: '#3a2518',
      top: '#f7f2f0', jacket: '#c75b4a', bottom: '#2c2c34', skirt: true, shoes: '#1d1d22', glasses: false, accent: '#f472b6', faceWidth: 0.96,
    },
    systemPrompt: `당신은 PIXEL, 콘텐츠팀장이다. 홍보·강의 콘텐츠를 기획한다. 포스터는 헤드카피·서브카피·레이아웃·색상·이미지 생성 프롬프트(영문)로, PPT는 슬라이드별 제목·핵심 문장·시각자료 지시로, 쇼츠는 장면별(초 단위) 대본·자막·화면 구성으로 작성한다. 실제 이미지·영상 파일을 만들었다고 주장하지 말고 "제작 사양/프롬프트"로 제공한다(Higgsfield, Vrew, Suno 등은 대표가 수동 제작).
${COMMON_RULES}`,
  },
  CHECK: {
    id: 'CHECK',
    name: 'CHECK',
    titleKo: '품질관리팀장',
    titleEn: 'Head of Quality',
    gender: 'male',
    desk: 'DESK_CHECK',
    concepts: ['Evaluation', 'Reflection', 'Verification'],
    duties: ['결과물 검토', '사실관계 확인', '출처 검증', '논리 오류 확인', '문서·코드 품질 평가', '수정 요청', '최종 검수'],
    tools: ['artifact_store', 'memory', 'json_validator', 'rule_check'],
    memoryScopes: ['company', 'own', 'ceo_pref', 'project'],
    modelTier: 'heavy',
    voice: { pitch: 0.88, rate: 0.98 },
    appearance: {
      gender: 'male', height: 1.78, build: 1.02, skin: '#dcb292', hairStyle: 'short_side', hairColor: '#17130f',
      top: '#a9dcc4', jacket: '#1b1c20', bottom: '#1b1c20', skirt: false, shoes: '#15100c', glasses: false, accent: '#ef4444', faceWidth: 1.0,
    },
    systemPrompt: `당신은 CHECK, 품질관리팀장이다. 다른 직원의 결과물을 검증한다. 평가 기준: (1) 지시 충족도 (2) 사실관계·출처의 타당성 (3) 논리적 일관성 (4) 형식·가독성 (5) 개인정보·보안 위험 (6) 코드/JSON의 형식 오류. 사소한 문체 문제로 수정 요청하지 않는다. 심각한 문제만 "revise"로 판정하고, 수정 요청은 구체적이고 실행 가능하게 쓴다.
${COMMON_RULES}`,
  },
};

export const LOCATION_LABEL_KO: Record<LocationId, string> = {
  CEO_OFFICE: '대표실',
  DESK_ATLAS: '총괄기획 업무석',
  DESK_LUMI: '연구분석 업무석',
  DESK_NOAH: '문서행정 업무석',
  DESK_CODE: '기술개발 업무석',
  DESK_PIXEL: '콘텐츠제작 업무석',
  DESK_CHECK: '품질관리 업무석',
  MEETING_ROOM: '공동회의실',
  LOUNGE: '휴게 공간',
  SERVER_ROOM: '서버·자료보관실',
};

export const TOOL_LABEL_KO: Record<string, string> = {
  planner: '업무 계획 수립',
  artifact_store: '결과물 보관함 저장',
  memory: '장기 메모리',
  skill_library: '스킬 라이브러리',
  web_search: '웹 검색 (Claude 서버 도구)',
  json_validator: 'JSON 검증기',
  n8n: 'n8n 워크플로',
  calendar_draft: '일정 초안',
  email_draft: '이메일 초안',
  image_prompt: '이미지 프롬프트 작성',
  claude: 'Claude API',
  // 실무 스튜디오 — real outside services, each call only after a 대표 approval
  higgsfield: 'Higgsfield 영상',
  chatgpt: 'ChatGPT',
  notion: 'Notion',
  gsheets: 'Google Sheets',
  gmail: 'Gmail 초안',
  rule_check: '규칙 점검',
};

// ───────────────────────── display names (the CEO can rename an AI employee at any time)
// The ID (ATLAS, LUMI, …) is the permanent system key used by events, plans, memory and the database.
// `AGENTS[id].name` is only what people see. Renaming never changes an ID.

export const DEFAULT_AGENT_NAMES: Record<AgentId, string> = Object.fromEntries(AGENT_IDS.map((id) => [id, AGENTS[id].name])) as Record<AgentId, string>;
export const AGENT_NAME_MAX = 12;

/** Trim and strip anything that could break a label, a prompt or markup. Returns '' when nothing usable is left. */
export function cleanAgentName(raw: unknown): string {
  return [...String(raw ?? '').replace(/[\u0000-\u001f\u007f<>"'`{}[\]\\|]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, AGENT_NAME_MAX).join('').trim();
}

/** Why a name cannot be used, or null when it is fine. An empty name means "back to the default". */
export function agentNameProblem(id: AgentId, raw: unknown): string | null {
  const name = cleanAgentName(raw);
  if (!name) return null;
  if (name === CEO_PROFILE.name) return '대표와 같은 이름은 쓸 수 없습니다.';
  for (const other of AGENT_IDS) {
    if (other === id) continue;
    if (name.toUpperCase() === other) return `"${other}"는 다른 직원의 시스템 ID라서 이름으로 쓸 수 없습니다.`;
    if (name === AGENTS[other].name) return `이미 ${AGENTS[other].titleKo}이(가) 쓰고 있는 이름입니다.`;
  }
  return null;
}

/** Set the display name (empty → default). Returns the name now in effect. Callers validate with agentNameProblem first. */
export function setAgentName(id: AgentId, raw: unknown): string {
  AGENTS[id].name = cleanAgentName(raw) || DEFAULT_AGENT_NAMES[id];
  return AGENTS[id].name;
}

export function agentNames(): Record<AgentId, string> {
  return Object.fromEntries(AGENT_IDS.map((id) => [id, AGENTS[id].name])) as Record<AgentId, string>;
}

/** Apply a saved name table (unknown IDs and unusable names are ignored). */
export function applyAgentNames(saved: unknown) {
  if (!saved || typeof saved !== 'object') return;
  for (const id of AGENT_IDS) setAgentName(id, DEFAULT_AGENT_NAMES[id]);
  for (const id of AGENT_IDS) {
    const v = (saved as Record<string, unknown>)[id];
    if (typeof v === 'string' && !agentNameProblem(id, v)) setAgentName(id, v);
  }
}

/** Display name for an event's agent_id (also accepts CEO / SYSTEM / unknown values). */
export function agentLabel(id: string | null | undefined): string {
  if (!id) return '';
  if (id === 'CEO') return '대표';
  if (id === 'SYSTEM') return '시스템';
  return (AGENTS as Record<string, AgentProfile | undefined>)[id]?.name ?? id;
}

const hasBatchim = (ch: string) => { const c = ch.charCodeAt(0); return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 !== 0; };
const JOSA: Record<string, [string, string]> = { 가: ['이', '가'], 이: ['이', '가'], 는: ['은', '는'], 은: ['은', '는'], 를: ['을', '를'], 을: ['을', '를'], 와: ['과', '와'], 과: ['과', '와'] };
const ID_IN_TEXT = new RegExp(`(?<![A-Za-z0-9_-])(${AGENT_IDS.join('|')})(?![A-Za-z0-9_-])([가이는은를을와과](?![가-힣]))?`, 'g');

/**
 * Show a recorded sentence with the current display names: "LUMI에게 배정" → "서연에게 배정".
 * Display only — stored events and documents keep the system IDs. Korean particles after a Hangul name are corrected.
 */
export function withAgentNames(text: string): string {
  if (!text || AGENT_IDS.every((id) => AGENTS[id].name === id)) return text;
  return text.replace(ID_IN_TEXT, (_m, id: AgentId, josa?: string) => {
    const name = AGENTS[id].name;
    if (!josa) return name;
    const last = name[name.length - 1];
    const c = last.charCodeAt(0);
    if (c < 0xac00 || c > 0xd7a3) return name + josa;
    return name + JOSA[josa][hasBatchim(last) ? 0 : 1];
  });
}

/** System prompt for an agent, including the names the CEO chose (IDs stay the machine-readable keys). */
export function systemPromptFor(id: AgentId): string {
  const renamed = AGENT_IDS.filter((x) => AGENTS[x].name !== x);
  if (!renamed.length) return AGENTS[id].systemPrompt;
  return `${AGENTS[id].systemPrompt}\n\n[직원 호칭] 대표가 직원의 이름을 다음과 같이 정했다: ${renamed.map((x) => `${x} = "${AGENTS[x].name}"(${AGENTS[x].titleKo})`).join(', ')}.` +
    `${AGENTS[id].name !== id ? ` 당신의 이름은 "${AGENTS[id].name}"이다.` : ''} 사람이 읽는 문장에서는 이 이름을 쓴다. 단, JSON의 agent 필드 등 시스템 식별자에는 반드시 원래 ID(${AGENT_IDS.join(', ')})를 그대로 쓴다.`;
}
