import type { AgentId } from '../shared/types';
import { db, newId, nowIso } from './db';

/**
 * Reusable work skills. Export format is compatible with Claude Agent Skills:
 * a SKILL.md file with YAML front-matter (`name`, `description`) followed by
 * Markdown instructions. Extra fields live in the body sections.
 */

export interface Skill {
  id: string;
  name: string; // kebab-case (Claude skill naming)
  title: string;
  description: string;
  purpose: string;
  inputs: string[];
  procedure: string[];
  tools: string[];
  output_format: string;
  quality_criteria: string[];
  permissions: AgentId[];
  version: number;
  history: { version: number; at: string; note: string }[];
}

const SEED: Omit<Skill, 'id' | 'version' | 'history'>[] = [
  { name: 'syllabus-writer', title: '대학 강의계획서 작성', description: '대학 교양/전공 강의계획서를 주차별 구조로 작성한다. 강의계획서, 수업계획서 요청 시 사용.', purpose: '학습목표-주차-평가가 정렬된 강의계획서', inputs: ['과목명', '대상', '주차 수', '학습목표'], procedure: ['학습목표 3~5개 정의', '주차별 주제·활동·과제 배치', '평가 방법과 비율 정리', '참고문헌 정리(확인 필요 표시)'], tools: ['artifact_store'], output_format: 'Markdown 표(주차/주제/활동/과제)', quality_criteria: ['학습목표와 평가 정렬', '주차 수 일치'], permissions: ['NOAH', 'LUMI'] },
  { name: 'lecture-ppt-planner', title: '교수자용 PPT 제작', description: '강의용 슬라이드 구성안을 만든다. PPT, 슬라이드, 발표자료 요청 시 사용.', purpose: '슬라이드별 제목·핵심 문장·시각자료 지시', inputs: ['주제', '청중', '슬라이드 수'], procedure: ['핵심 메시지 1문장 정의', '도입-전개-정리 구조', '슬라이드별 시각자료 지시'], tools: ['image_prompt'], output_format: '슬라이드 번호별 목록', quality_criteria: ['슬라이드당 메시지 1개', '시각자료 지시 포함'], permissions: ['PIXEL'] },
  { name: 'paper-analysis', title: '연구논문 분석', description: '논문의 문제·방법·결과·한계를 구조적으로 요약한다. 논문 요약/분석 요청 시 사용.', purpose: '연구논문 구조 분석 보고서', inputs: ['논문 제목 또는 링크'], procedure: ['연구 질문', '방법', '주요 결과', '한계', '시사점'], tools: ['web_search'], output_format: '섹션별 Markdown', quality_criteria: ['출처 명시', '과장 금지'], permissions: ['LUMI'] },
  { name: 'official-letter', title: '공문 작성', description: '대학/기관 공문 형식의 문서를 작성한다. 공문, 협조 요청 문서 작성 시 사용.', purpose: '형식에 맞는 공문 초안', inputs: ['수신', '제목', '요지'], procedure: ['관련 근거', '목적', '세부 내용', '붙임'], tools: ['artifact_store'], output_format: '공문 양식', quality_criteria: ['수신/발신/제목 포함', '개조식'], permissions: ['NOAH'] },
  { name: 'meeting-minutes', title: '회의록 작성', description: '회의 발언을 안건·논의·결정·후속조치로 정리한다. 회의록 요청 시 사용.', purpose: '실행 가능한 회의록', inputs: ['회의 발언 기록'], procedure: ['안건', '발언 요약', '합의사항', '담당자별 후속업무'], tools: ['artifact_store'], output_format: '회의록 표준 양식', quality_criteria: ['결정과 담당자 명확'], permissions: ['NOAH', 'ATLAS'] },
  { name: 'n8n-automation-design', title: 'n8n 자동화 설계', description: '반복 업무를 n8n 워크플로로 설계하고 JSON을 제공한다. 자동화, n8n, 워크플로 요청 시 사용.', purpose: '가져오기 가능한 n8n 워크플로 설계', inputs: ['업무 흐름', '사용 서비스'], procedure: ['트리거 선택', '노드 흐름 설계', '오류 처리', '승인 지점', 'JSON 작성 및 검증'], tools: ['json_validator', 'n8n'], output_format: '설명 + ```json 워크플로', quality_criteria: ['JSON 유효', '자격증명 값 미포함', '외부 발송 전 승인'], permissions: ['CODE'] },
  { name: 'shorts-planner', title: '유튜브 쇼츠 기획', description: '15~60초 쇼츠의 장면별 대본·자막을 기획한다. 쇼츠, 릴스, 숏폼 요청 시 사용.', purpose: '촬영/편집 가능한 쇼츠 기획안', inputs: ['메시지', '길이'], procedure: ['3초 훅', '장면별 대본', '자막', 'CTA'], tools: ['image_prompt'], output_format: '초 단위 표', quality_criteria: ['첫 3초 훅', '길이 준수'], permissions: ['PIXEL'] },
  { name: 'manuscript-polish', title: '출판 원고 윤문', description: '출판 원고의 문장을 다듬고 일관성을 맞춘다. 윤문, 교정 요청 시 사용.', purpose: '의미를 유지한 윤문', inputs: ['원고'], procedure: ['맞춤법', '문장 길이 조정', '용어 통일', '변경 사유 표기'], tools: ['artifact_store'], output_format: '수정본 + 변경 요약', quality_criteria: ['의미 변경 금지'], permissions: ['NOAH', 'PIXEL'] },
  { name: 'quality-verification', title: '결과물 품질 검증', description: '결과물의 사실·출처·논리·형식을 검증한다. 검수, 검증, 리뷰 요청 시 사용.', purpose: '판정과 수정 요청이 포함된 검증 보고서', inputs: ['결과물', '원래 지시'], procedure: ['지시 충족도', '사실·출처', '논리', '형식', '개인정보·보안'], tools: ['json_validator'], output_format: '판정 표 + 수정 요청', quality_criteria: ['수정 요청은 구체적', '사소한 지적 지양'], permissions: ['CHECK'] },
];

export function seedSkills() {
  const n = (db.prepare('SELECT COUNT(*) as c FROM skills').get() as { c: number }).c;
  if (n > 0) return;
  for (const s of SEED) saveSkill({ ...s, id: '', version: 0, history: [] }, '초기 등록');
}

export function listSkills(): Skill[] {
  return (db.prepare('SELECT json FROM skills ORDER BY name').all() as { json: string }[]).map((r) => JSON.parse(r.json));
}
export function getSkill(id: string): Skill | null {
  const r = db.prepare('SELECT json FROM skills WHERE id = ? OR name = ?').get(id, id) as { json: string } | undefined;
  return r ? JSON.parse(r.json) : null;
}

export function saveSkill(s: Skill, note: string) {
  const existing = s.id ? getSkill(s.id) : getSkill(s.name);
  const t = nowIso();
  const version = (existing?.version ?? 0) + 1;
  const id = existing?.id ?? newId('skill');
  const full: Skill = { ...s, id, version, history: [...(existing?.history ?? []), { version, at: t, note }] };
  full.name = toKebab(full.name);
  db.prepare('INSERT OR REPLACE INTO skills (id, name, description, json, version, created_at, updated_at) VALUES (?,?,?,?,?,COALESCE((SELECT created_at FROM skills WHERE id = ?),?),?)')
    .run(id, full.name, full.description, JSON.stringify(full), version, id, t, t);
  return full;
}
export function deleteSkill(id: string) { db.prepare('DELETE FROM skills WHERE id = ?').run(id); }

function toKebab(s: string) {
  const k = s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return k || `skill-${Date.now().toString(36)}`;
}

/** Export as a Claude-compatible SKILL.md */
export function toSkillMd(s: Skill) {
  const esc = (x: string) => x.replace(/\n/g, ' ').replace(/"/g, '\\"');
  return `---
name: ${s.name}
description: "${esc(s.description)}"
---

# ${s.title}

## 목적 (Purpose)
${s.purpose}

## 입력값 (Inputs)
${s.inputs.map((x) => `- ${x}`).join('\n')}

## 처리 절차 (Procedure)
${s.procedure.map((x, i) => `${i + 1}. ${x}`).join('\n')}

## 사용 도구 (Tools)
${s.tools.map((x) => `- ${x}`).join('\n')}

## 출력 형식 (Output format)
${s.output_format}

## 품질 검증 기준 (Quality criteria)
${s.quality_criteria.map((x) => `- ${x}`).join('\n')}

## 권한 (Permissions)
${s.permissions.join(', ')}

## 버전 (Version)
v${s.version}
${s.history.map((h) => `- v${h.version} (${h.at.slice(0, 10)}): ${h.note}`).join('\n')}
`;
}

export function fromSkillMd(md: string): Omit<Skill, 'id' | 'version' | 'history'> {
  const fm = md.match(/^---\s*\n([\s\S]*?)\n---/);
  const meta: Record<string, string> = {};
  if (fm) for (const line of fm[1].split('\n')) { const m = line.match(/^(\w+):\s*"?(.*?)"?\s*$/); if (m) meta[m[1]] = m[2]; }
  const body = fm ? md.slice(fm[0].length) : md;
  const section = (h: string) => { const m = body.match(new RegExp(`##\\s*${h}[^\\n]*\\n([\\s\\S]*?)(?=\\n##\\s|$)`)); return m ? m[1].trim() : ''; };
  const list = (t: string) => t.split('\n').map((l) => l.replace(/^\s*(?:[-*]|\d+\.)\s*/, '').trim()).filter(Boolean);
  const title = (body.match(/^#\s+(.+)$/m)?.[1] ?? meta.name ?? 'imported-skill').trim();
  if (!meta.name || !meta.description) throw new Error('SKILL.md에는 front-matter의 name과 description이 필요합니다.');
  return {
    name: meta.name,
    title,
    description: meta.description,
    purpose: section('목적') || section('Purpose') || meta.description,
    inputs: list(section('입력값') || section('Inputs')),
    procedure: list(section('처리 절차') || section('Procedure') || body),
    tools: list(section('사용 도구') || section('Tools')),
    output_format: section('출력 형식') || section('Output') || 'Markdown',
    quality_criteria: list(section('품질 검증 기준') || section('Quality')),
    permissions: (section('권한') || section('Permissions')).split(/[,\s]+/).filter((x) => ['ATLAS', 'LUMI', 'NOAH', 'CODE', 'PIXEL', 'CHECK'].includes(x)) as AgentId[],
  };
}
