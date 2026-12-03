import type { EventType, SdailPhase } from './types';

export interface Concept {
  key: string;
  title: string;
  body: string;
}

export const CONCEPTS: Record<string, Concept> = {
  chatbot_vs_agent: {
    key: 'chatbot_vs_agent',
    title: 'AI 챗봇 vs AI 에이전트',
    body: '챗봇은 질문에 한 번 답하고 끝납니다. 에이전트는 목표를 받아 스스로 계획을 세우고, 도구를 사용하고, 결과를 확인하며 여러 단계를 실행합니다.',
  },
  goal: { key: 'goal', title: '목표 설정', body: '좋은 결과는 좋은 목표에서 시작합니다. 총괄이사 ATLAS가 대표의 지시를 "무엇을, 누구를 위해, 어떤 결과물로"로 다시 정의합니다.' },
  structuring: { key: 'structuring', title: '문제 구조화', body: '막연한 요청을 해결 가능한 작은 문제들로 나눕니다. 이것이 Task Decomposition(업무 분해)입니다.' },
  planning: { key: 'planning', title: '계획 수립', body: '어떤 순서로, 누가, 무엇을 할지 정합니다. 선행 결과가 필요한 업무는 순차로, 독립적인 업무는 병렬로 배치합니다.' },
  roles: { key: 'roles', title: '역할 분담', body: '각 AI 직원은 고유한 시스템 프롬프트, 권한, 도구를 가집니다. 필요한 직원만 호출해 비용을 줄입니다.' },
  sequential: { key: 'sequential', title: '순차 처리', body: '앞 단계의 결과물이 다음 단계의 입력이 됩니다. 예: 조사 보고서 → 기획서 작성.' },
  parallel: { key: 'parallel', title: '병렬 처리', body: '서로 의존하지 않는 업무는 동시에 실행해 전체 시간을 줄입니다.' },
  tool_use: { key: 'tool_use', title: '도구 사용 (Tool Use)', body: 'AI가 웹 검색, 파일 저장, 검증기 같은 외부 도구를 호출해 말만 하는 AI에서 일하는 AI가 됩니다.' },
  api: { key: 'api', title: 'API', body: '프로그램끼리 대화하는 약속된 창구입니다. 이 사무실의 직원들은 Claude API를 통해 생각하고 글을 씁니다.' },
  mcp: { key: 'mcp', title: 'MCP (Model Context Protocol)', body: 'AI가 Notion, Gmail, n8n 같은 외부 서비스를 표준 방식으로 연결해 쓰도록 하는 공개 프로토콜입니다.' },
  collaboration: { key: 'collaboration', title: '에이전트 간 협업', body: '한 직원의 결과물이 구조화되어 다른 직원에게 전달됩니다. 회의에서는 실제 에이전트 메시지가 교환됩니다.' },
  memory: { key: 'memory', title: '장기 메모리', body: '대표의 선호, 과거 수정 요청, 성공 사례를 요약 저장해 다음 업무에 반영합니다. 모델을 재학습하는 것이 아닙니다.' },
  skill: { key: 'skill', title: '스킬 재사용', body: '성공한 업무 절차를 "스킬"로 저장하면 다음에 같은 품질로 반복할 수 있습니다.' },
  verification: { key: 'verification', title: '결과물 검증', body: 'AI의 결과도 틀릴 수 있습니다. 품질관리팀장 CHECK가 사실관계, 출처, 논리, 형식을 점검합니다.' },
  revision: { key: 'revision', title: '수정 및 보완 (Reflection)', body: '검증에서 발견된 문제를 담당 직원이 고칩니다. 무한 반복을 막기 위해 수정 횟수에 상한을 둡니다.' },
  human_approval: { key: 'human_approval', title: '인간의 최종 승인', body: 'AI는 제안하고, 인간이 결정합니다. 최종 결과물과 외부 작업은 반드시 대표가 승인합니다.' },
};

export const SDAIL: Record<SdailPhase, { name: string; ko: string; desc: string }> = {
  S: { name: 'STRUCTURE', ko: '구조화', desc: '문제를 구조화하고 목표를 정의한다.' },
  D: { name: 'DESIGN', ko: '설계', desc: '업무 절차와 인간-AI 역할을 설계한다.' },
  A: { name: 'ACT', ko: '실행', desc: 'AI 에이전트와 도구로 실제 업무를 수행한다.' },
  I: { name: 'INTEGRATE', ko: '통합', desc: '결과물을 검증·수정·재구성하여 통합한다.' },
  L: { name: 'LEAD', ko: '주도', desc: '인간이 방향을 정하고 가치를 판단하며 최종 결정한다.' },
};

export const EVENT_EDU: Partial<Record<EventType, { concept: string; sdail: SdailPhase }>> = {
  TASK_RECEIVED: { concept: 'goal', sdail: 'S' },
  PLANNING_STARTED: { concept: 'structuring', sdail: 'S' },
  PLAN_CREATED: { concept: 'planning', sdail: 'D' },
  TASK_ASSIGNED: { concept: 'roles', sdail: 'D' },
  RESEARCH_STARTED: { concept: 'parallel', sdail: 'A' },
  DOCUMENT_WRITING: { concept: 'sequential', sdail: 'A' },
  DEVELOPMENT_STARTED: { concept: 'api', sdail: 'A' },
  CONTENT_GENERATION_STARTED: { concept: 'parallel', sdail: 'A' },
  TOOL_CALL_STARTED: { concept: 'tool_use', sdail: 'A' },
  COLLABORATION_REQUESTED: { concept: 'collaboration', sdail: 'A' },
  MEETING_STARTED: { concept: 'collaboration', sdail: 'D' },
  REVIEW_STARTED: { concept: 'verification', sdail: 'I' },
  REVISION_REQUESTED: { concept: 'revision', sdail: 'I' },
  INTEGRATION_STARTED: { concept: 'verification', sdail: 'I' },
  APPROVAL_REQUIRED: { concept: 'human_approval', sdail: 'L' },
  TASK_COMPLETED: { concept: 'skill', sdail: 'L' },
  TASK_FAILED: { concept: 'revision', sdail: 'L' },
};

export const HOMO_ARCHITECTUS = {
  quote1: 'AI 시대의 경쟁력은 AI를 얼마나 많이 사용하는가에 있지 않다.\nAI에게 어떤 역할을 부여하고, 어떻게 협업하도록 설계하며,\n어떤 가치를 만들어 내는가에 있다.',
  quote2: 'AI를 쓰는 사람을 넘어, AI를 설계하는 사람으로.',
  title: 'HOMO ARCHITECTUS',
  desc: '인문학적 사고를 바탕으로 지식과 기술, 인간과 AI의 관계를 구조화하고 새로운 가치를 설계하는 인간상. 인간은 AI 시스템의 목표와 가치를 설정하고 결과에 책임을 지는 주체이다.',
};
