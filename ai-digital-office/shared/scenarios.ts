import type { AgentId } from './types';

/**
 * Lecture scenarios. In LIVE mode only `instruction` is sent to ATLAS (the real
 * plan comes from the model). In DEMO mode the `demo` block is used to drive a
 * pre-scripted, clearly-labelled simulation.
 */
export interface DemoSubtask {
  id: string;
  agent: AgentId;
  title: string;
  depends_on: string[];
  tool: string | null;
  toolDetail?: string;
  output: string; // sample markdown (labelled DEMO)
  revision?: { issue: string; fixed: string };
}

export interface Scenario {
  id: 'A' | 'B' | 'C' | 'D';
  title: string;
  subtitle: string;
  instruction: string;
  deliverables: string[];
  demo: {
    goal: string;
    meeting: { agenda: string; participants: AgentId[]; lines: { agent: AgentId; text: string }[]; decisions: string[] } | null;
    subtasks: DemoSubtask[];
    review: string;
    final: string;
  };
}

const DEMO_BANNER = '> ⚠️ **[DEMO 예시 결과물]** 사전에 작성된 교육용 샘플입니다. 실제 AI가 이번에 생성한 결과가 아닙니다.\n\n';

export const SCENARIOS: Scenario[] = [
  {
    id: 'A',
    title: '대학생을 위한 AI 교육 프로그램 기획',
    subtitle: 'AI Education Program for Undergraduates',
    instruction:
      '우리 대학 학부생을 대상으로 한 8주 과정의 "AI 활용 실무 교육 프로그램"을 기획해 주세요. 교육 수요 조사, 프로그램 기획서, 참여 신청·운영 자동화 설계안, 홍보 콘텐츠(포스터·PPT·쇼츠) 기획, 품질 검증 보고서가 필요합니다. 예산과 학생 정보는 가상의 교육용 데이터로 작성하세요.',
    deliverables: ['교육 프로그램 기획서', '자료 조사 보고서', '자동화 워크플로 설계안', '홍보 콘텐츠', '품질 검증 보고서'],
    demo: {
      goal: '학부생 대상 8주 AI 활용 실무 교육 프로그램의 기획·운영·홍보 패키지 완성',
      meeting: {
        agenda: '교육 대상과 핵심 메시지 정의',
        participants: ['ATLAS', 'LUMI', 'NOAH', 'PIXEL'],
        lines: [
          { agent: 'ATLAS', text: '대상은 비전공 학부생 전체로 보고, 핵심 메시지와 운영 방식을 정하겠습니다.' },
          { agent: 'LUMI', text: '공개 조사에서도 비전공생의 실습형 교육 수요가 높게 나타납니다. 이론보다 실습 비중을 70% 이상으로 제안합니다.' },
          { agent: 'NOAH', text: '8주 과정이면 주 1회 2시간, 마지막 주 성과 발표회로 행정 일정을 잡겠습니다.' },
          { agent: 'PIXEL', text: '홍보 메시지는 "AI를 쓰는 사람에서 설계하는 사람으로"로 통일하겠습니다.' },
          { agent: 'ATLAS', text: '합의: 실습 70%, 8주+발표회, 통일 슬로건. 각자 업무 진행하세요.' },
        ],
        decisions: ['실습 비중 70% 이상', '8주 + 성과 발표회', '슬로건 통일'],
      },
      subtasks: [
        {
          id: 'A1', agent: 'LUMI', title: 'AI 교육 수요 및 사례 조사', depends_on: [], tool: 'web_search', toolDetail: '대학생 AI 교육 수요 / 대학 AI 리터러시 교육 사례',
          output: `# AI 교육 수요 조사 보고서\n\n## 핵심 요약\n- 비전공 학부생의 생성형 AI 실습 교육 수요가 높음(교육용 가상 설문 기준)\n- 국내외 대학은 "교양 필수 + 실습형 비교과" 병행 추세\n- 프롬프트 활용을 넘어 에이전트·자동화 설계 역량이 다음 단계\n\n## 조사 결과\n| 항목 | 내용 |\n|---|---|\n| 가상 설문(n=200) | 실습형 선호 78%, 주 1회 선호 64% |\n| 교육 사례 | 교양 AI 리터러시, 전공 연계 프로젝트형 |\n\n## 시사점\n실습 중심·프로젝트 기반 설계가 필요하다.\n\n## 참고문헌\n- (확인 필요) 공공기관 AI 교육 실태 보고서`,
        },
        {
          id: 'A2', agent: 'NOAH', title: '교육 프로그램 기획서 작성', depends_on: ['A1'], tool: 'artifact_store',
          output: `# 「AI 활용 실무 교육 프로그램」 기획서\n\n## 1. 목적\n학부생이 AI를 업무 도구로 설계·활용하는 역량을 기른다.\n\n## 2. 운영 개요\n- 대상: 학부생 40명(가상) / 기간: 8주, 주 1회 2시간\n- 방식: 실습 70%, 이론 30%, 8주차 성과 발표회\n\n## 3. 주차별 내용\n1. AI 챗봇과 에이전트 2. 프롬프트 구조화 3. 자료조사와 출처 검증 4. 문서 자동화\n5. 노코드 자동화(n8n) 6. 멀티모달 콘텐츠 7. 팀 프로젝트 8. 성과 발표회\n\n## 4. 예산(가상)\n강사료·실습 API 비용 등 총 300만 원(교육용 가상 수치)\n\n## 5. 기대 효과\nAI 리터러시에서 AI 설계 역량으로의 전환`,
          revision: { issue: '주차별 학습 성과 평가 방법이 누락됨', fixed: '\n\n## 6. 평가 방법(보완)\n주차별 실습 과제 60%, 최종 프로젝트 40%, 출석 기준 80% 이상 수료' },
        },
        {
          id: 'A3', agent: 'CODE', title: '참여 신청·운영 자동화 설계', depends_on: [], tool: 'json_validator', toolDetail: 'n8n 워크플로 JSON 검증',
          output: `# 참여 신청·운영 자동화 설계안 (n8n)\n\n## 흐름\n1. 신청 폼 제출(Webhook 트리거)\n2. 중복 신청 확인(Google Sheets 조회)\n3. 신청자 시트 저장\n4. 접수 확인 메일 **초안** 생성 → 대표 승인 후 발송\n\n## 승인 지점\n- 메일 외부 발송 전 대표 승인\n\n\`\`\`json\n{"name":"AI교육 신청 접수","nodes":[{"name":"Webhook","type":"n8n-nodes-base.webhook"},{"name":"중복확인","type":"n8n-nodes-base.googleSheets"},{"name":"저장","type":"n8n-nodes-base.googleSheets"}],"connections":{"Webhook":{"main":[[{"node":"중복확인"}]]},"중복확인":{"main":[[{"node":"저장"}]]}}}\n\`\`\``,
        },
        {
          id: 'A4', agent: 'PIXEL', title: '홍보 포스터·PPT·쇼츠 기획', depends_on: ['A1'], tool: 'image_prompt', toolDetail: '포스터 이미지 생성 프롬프트 작성',
          output: `# 홍보 콘텐츠 기획\n\n## 포스터\n- 헤드카피: AI를 쓰는 사람을 넘어, AI를 설계하는 사람으로\n- 서브카피: 8주 실습형 AI 실무 교육 · 비전공 환영\n- 이미지 프롬프트(EN): "modern university classroom, students collaborating with holographic AI assistants, warm natural light, photorealistic"\n\n## PPT(설명회 10장)\n1. 표지 2. 왜 지금 AI인가 3. 챗봇 vs 에이전트 … 10. 신청 방법\n\n## 쇼츠(30초)\n0-5초: "과제, AI가 대신 해줄까?" / 5-20초: 실습 장면 / 20-30초: 신청 안내`,
        },
      ],
      review: `# 품질 검증 보고서\n\n| 결과물 | 판정 | 의견 |\n|---|---|---|\n| 수요 조사 | 통과 | 가상 설문임을 명시함. 참고문헌 1건 확인 필요 |\n| 기획서 | 수정 요청 → 보완 완료 | 평가 방법 누락 → 보완됨 |\n| 자동화 설계 | 통과 | JSON 형식 유효, 발송 전 승인 지점 포함 |\n| 홍보 콘텐츠 | 통과 | 슬로건 일관성 확인 |`,
      final: `# 최종 보고: AI 교육 프로그램 기획 패키지\n\n대표님, 5종 결과물을 취합했습니다.\n1. 교육 수요 조사 보고서\n2. 프로그램 기획서(평가 방법 보완)\n3. 신청·운영 자동화 설계안(n8n)\n4. 홍보 콘텐츠 기획\n5. 품질 검증 보고서\n\n**승인 요청:** 기획안 확정 및 자동화 설계 착수 승인을 요청드립니다.`,
    },
  },
  {
    id: 'B',
    title: 'AI 스타트업 신규 서비스 출시',
    subtitle: 'New AI Service Launch',
    instruction:
      '대학생을 위한 "AI 학습 코치" 서비스를 출시하려는 가상의 AI 스타트업으로서, 시장 및 경쟁 서비스 조사, 사업계획서, 서비스 프로토타입 설계, 브랜드 및 홍보 콘텐츠 기획, 품질 검증 보고서를 준비해 주세요. 수치는 가상의 교육용 데이터로 작성하세요.',
    deliverables: ['시장조사 보고서', '사업계획서', '서비스 프로토타입', '브랜드 기획안', '품질 검증 보고서'],
    demo: {
      goal: '대학생 대상 AI 학습 코치 서비스의 출시 준비 패키지',
      meeting: null,
      subtasks: [
        { id: 'B1', agent: 'LUMI', title: '시장 및 경쟁 서비스 조사', depends_on: [], tool: 'web_search', toolDetail: 'AI 학습 코치 서비스 시장 동향',
          output: `# 시장조사 보고서\n\n## 핵심 요약\n- AI 튜터·학습 코치 시장은 성장 중(구체 수치는 출처 확인 필요)\n- 경쟁: 범용 챗봇, 강의 플랫폼 내장 AI, 문제풀이 앱\n- 차별화 기회: "학습 계획 + 출처 검증 + 메타인지 코칭"\n\n## 경쟁 비교(가상)\n| 유형 | 강점 | 약점 |\n|---|---|---|\n| 범용 챗봇 | 범용성 | 학습 관리 부재 |\n| 문제풀이 앱 | 즉답 | 의존도 증가 |` },
        { id: 'B2', agent: 'NOAH', title: '사업계획서 작성', depends_on: ['B1'], tool: 'artifact_store',
          output: `# 사업계획서: AI 학습 코치 "STUDY ATLAS"(가상)\n\n## 1. 문제 정의\n대학생은 학습 계획과 자기 점검에 어려움을 겪는다.\n## 2. 솔루션\n주간 학습 계획, 출처 기반 설명, 복습 알림\n## 3. 수익 모델(가상)\n프리미엄 월 9,900원 / 대학 B2B 라이선스\n## 4. 실행 일정\nM1 프로토타입 → M3 베타 → M6 정식 출시`,
          revision: { issue: '리스크 및 개인정보 보호 계획 누락', fixed: '\n## 5. 리스크·개인정보(보완)\n학습 데이터 최소 수집, 익명화, 동의 기반 처리' } },
        { id: 'B3', agent: 'CODE', title: '서비스 프로토타입 설계', depends_on: ['B1'], tool: 'json_validator', toolDetail: 'API 스키마 검증',
          output: `# 프로토타입 설계\n\n## 구조\n- 웹 프론트엔드(React) → 백엔드(Node.js) → Claude API\n- 기능: 학습 목표 입력 → 주간 계획 생성 → 체크인\n\n## API\n\`\`\`json\n{"POST /plan":{"input":{"goal":"string","weeks":"number"},"output":{"weeks":[{"week":1,"tasks":["..."]}]}}}\n\`\`\`\n\n## 키 관리\nANTHROPIC_API_KEY는 서버 환경변수에만 저장` },
        { id: 'B4', agent: 'PIXEL', title: '브랜드 및 홍보 콘텐츠 기획', depends_on: ['B1'], tool: 'image_prompt', toolDetail: '브랜드 무드보드 프롬프트',
          output: `# 브랜드 기획안\n\n- 네이밍: STUDY ATLAS(가상)\n- 톤: 신뢰·차분·지적\n- 컬러: 딥네이비 #1E293B, 스카이 #38BDF8\n- 태그라인: "공부의 지도를 함께 그리다"\n\n## 런칭 쇼츠(20초)\n시험기간 혼란 → 계획 생성 화면 → 태그라인` },
      ],
      review: `# 품질 검증 보고서\n\n| 결과물 | 판정 | 의견 |\n|---|---|---|\n| 시장조사 | 통과 | 시장 수치는 "출처 확인 필요" 표시 유지 |\n| 사업계획서 | 수정 요청 → 보완 완료 | 개인정보 계획 추가 |\n| 프로토타입 | 통과 | 키 관리 원칙 적합 |\n| 브랜드 | 통과 | 상표 검색은 대표 확인 필요 |`,
      final: `# 최종 보고: AI 학습 코치 출시 준비 패키지\n\n대표님, 출시 준비 5종 결과물을 취합했습니다. 상표권 확인과 베타 테스트 착수 여부에 대한 결정이 필요합니다.`,
    },
  },
  {
    id: 'C',
    title: '친환경 캠퍼스 캠페인 기획',
    subtitle: 'Green Campus Campaign',
    instruction:
      '한 학기 동안 진행할 "친환경 캠퍼스 캠페인"을 기획해 주세요. 환경 문제 및 대학 우수 사례 조사, 캠페인 운영계획서, 참여 신청 및 데이터 관리 자동화 설계안, 홍보 포스터와 쇼츠 기획, 품질 검증 보고서가 필요합니다. 참여자 데이터는 가상의 교육용 데이터로 작성하세요.',
    deliverables: ['캠페인 운영계획서', '환경 관련 조사 보고서', '참여 관리 자동화 설계안', '홍보 콘텐츠', '품질 검증 보고서'],
    demo: {
      goal: '한 학기 친환경 캠퍼스 캠페인 기획·운영·홍보 패키지',
      meeting: {
        agenda: '캠페인 핵심 행동 1가지 선정',
        participants: ['ATLAS', 'LUMI', 'PIXEL', 'CODE'],
        lines: [
          { agent: 'ATLAS', text: '캠페인에서 학생들이 실천할 핵심 행동을 하나로 좁히겠습니다.' },
          { agent: 'LUMI', text: '일회용 컵 줄이기가 측정과 참여 모두 쉬워 우수 사례가 많습니다.' },
          { agent: 'CODE', text: '텀블러 인증을 폼으로 받으면 주간 참여 데이터를 자동 집계할 수 있습니다.' },
          { agent: 'PIXEL', text: '"오늘 컵 하나, 캠퍼스 하나"를 카피 후보로 제안합니다.' },
          { agent: 'ATLAS', text: '합의: 핵심 행동은 텀블러 사용, 주간 인증 집계로 진행합니다.' },
        ],
        decisions: ['핵심 행동: 텀블러 사용', '주간 인증 자동 집계'],
      },
      subtasks: [
        { id: 'C1', agent: 'LUMI', title: '환경 문제 및 우수 사례 조사', depends_on: [], tool: 'web_search', toolDetail: '대학 일회용컵 감축 캠페인 사례',
          output: `# 환경 조사 보고서\n\n## 핵심 요약\n- 캠퍼스 일회용 컵 사용은 측정 가능한 대표 지표\n- 우수 사례: 텀블러 할인, 다회용 컵 대여, 인증 챌린지\n\n## 시사점\n참여의 가시화(주간 랭킹, 누적 절감량)가 지속 참여를 이끈다.\n\n## 참고문헌\n- (확인 필요) 환경부 일회용품 관련 자료` },
        { id: 'C2', agent: 'NOAH', title: '캠페인 운영계획서 작성', depends_on: ['C1'], tool: 'artifact_store',
          output: `# 친환경 캠퍼스 캠페인 운영계획서\n\n## 개요\n- 기간: 1학기(15주) / 핵심 행동: 텀블러 사용 인증\n## 추진 일정\n1-2주 준비 · 3-14주 운영 · 15주 시상\n## 운영 조직\n학생 서포터즈 10명(가상)\n## 예산(가상)\n텀블러 기념품 등 150만 원` },
        { id: 'C3', agent: 'CODE', title: '참여 신청·데이터 관리 자동화 설계', depends_on: [], tool: 'json_validator', toolDetail: 'n8n 워크플로 JSON 검증',
          output: `# 참여 관리 자동화 설계안\n\n1. 인증 폼(Webhook) → 2. 사진 메타 확인 → 3. 시트 기록 → 4. 주간 집계(Schedule)\n\n\`\`\`json\n{"name":"텀블러 인증 집계","nodes":[{"name":"Webhook","type":"n8n-nodes-base.webhook"},{"name":"기록","type":"n8n-nodes-base.googleSheets"},{"name":"주간집계","type":"n8n-nodes-base.scheduleTrigger"}],"connections":{"Webhook":{"main":[[{"node":"기록"}]]}}}\n\`\`\``,
          revision: { issue: '개인정보(학번) 수집 최소화 방안 누락', fixed: '\n\n## 개인정보(보완)\n학번 대신 익명 참여 코드 사용, 학기 종료 후 30일 내 삭제(삭제는 대표 승인)' } },
        { id: 'C4', agent: 'PIXEL', title: '홍보 포스터·쇼츠 기획', depends_on: ['C1'], tool: 'image_prompt', toolDetail: '캠페인 포스터 프롬프트',
          output: `# 홍보 콘텐츠\n\n## 포스터\n- 카피: 오늘 컵 하나, 캠퍼스 하나\n- 프롬프트(EN): "green university campus, students holding reusable tumblers, morning sunlight, photorealistic"\n\n## 쇼츠(15초)\n버려진 컵 더미 → 텀블러로 전환 → 누적 절감 카운터` },
      ],
      review: `# 품질 검증 보고서\n\n| 결과물 | 판정 | 의견 |\n|---|---|---|\n| 환경 조사 | 통과 | 참고문헌 확인 필요 표시 |\n| 운영계획서 | 통과 | |\n| 자동화 설계 | 수정 요청 → 보완 완료 | 개인정보 최소화 반영 |\n| 홍보 콘텐츠 | 통과 | |`,
      final: `# 최종 보고: 친환경 캠퍼스 캠페인 패키지\n\n대표님, 5종 결과물을 취합했습니다. 서포터즈 모집 공지 게시는 외부 게시 작업이므로 별도 승인이 필요합니다.`,
    },
  },
];

export function withDemoBanner(md: string) {
  return DEMO_BANNER + md;
}

/** Scenario D in DEMO mode: a generic simulated flow for free-text instructions. */
export function buildFreeDemo(instruction: string): Scenario {
  const short = instruction.length > 40 ? instruction.slice(0, 40) + '…' : instruction;
  return {
    id: 'D',
    title: '자유 업무 지시 (모의 실행)',
    subtitle: 'Free-form instruction — simulated',
    instruction,
    deliverables: ['조사 메모', '실행 문서', '검증 보고서'],
    demo: {
      goal: `"${short}" 업무의 모의 처리 흐름 시연`,
      meeting: null,
      subtasks: [
        { id: 'D1', agent: 'LUMI', title: '관련 자료 조사(모의)', depends_on: [], tool: 'web_search', toolDetail: short,
          output: `# 조사 메모(모의)\n\nDEMO 모드에서는 실제 조사를 수행하지 않습니다. LIVE 모드에서 이 단계는 LUMI가 실제 검색 도구로 자료를 찾습니다.\n\n지시: ${instruction}` },
        { id: 'D2', agent: 'NOAH', title: '실행 문서 초안(모의)', depends_on: ['D1'], tool: 'artifact_store',
          output: `# 실행 문서 초안(모의)\n\n지시 내용을 바탕으로 목적·세부 내용·일정을 정리하는 단계입니다. LIVE 모드에서 실제 문서가 생성됩니다.` },
      ],
      review: `# 검증 보고서(모의)\n\nDEMO 모드이므로 실제 검증은 수행되지 않았습니다.`,
      final: `# 최종 보고(모의)\n\n이 흐름은 모의 실행입니다. 실제 결과물이 필요하면 LIVE 모드로 다시 지시해 주세요.`,
    },
  };
}
