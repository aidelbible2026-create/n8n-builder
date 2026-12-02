import type { AgentId } from '../shared/types';
import { AGENTS } from '../shared/agents';
import { db, newId, nowIso } from './db';

/**
 * Long-term memory. Only structured, summarised facts are stored — never raw
 * full conversations. Scopes:
 *   company   — shared company facts / SOPs
 *   agent     — one employee's expertise notes & lessons (agent_id)
 *   ceo_pref  — the CEO's working preferences (from feedback / rejections)
 *   project   — per-project context (project_id)
 * Access is filtered by each agent's `memoryScopes` (shared/agents.ts).
 */

export type MemScope = 'company' | 'agent' | 'ceo_pref' | 'project';
export interface MemoryRow { id: string; scope: MemScope; agent_id: string | null; project_id: string | null; kind: string; content: string; created_at: string; updated_at: string; source: string }

export function listMemory(filter: { scope?: string; agent_id?: string; project_id?: string } = {}) {
  const where: string[] = [];
  const args: string[] = [];
  if (filter.scope) { where.push('scope = ?'); args.push(filter.scope); }
  if (filter.agent_id) { where.push('agent_id = ?'); args.push(filter.agent_id); }
  if (filter.project_id) { where.push('project_id = ?'); args.push(filter.project_id); }
  return db.prepare(`SELECT * FROM memory ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY updated_at DESC LIMIT 500`).all(...args) as unknown as MemoryRow[];
}

export function addMemory(m: { scope: MemScope; agent_id?: string | null; project_id?: string | null; kind: string; content: string; source: string }) {
  const id = newId('mem');
  const t = nowIso();
  // de-duplicate identical facts
  const dup = db.prepare("SELECT id FROM memory WHERE scope = ? AND IFNULL(agent_id,'') = ? AND content = ?").get(m.scope, m.agent_id ?? '', m.content) as { id: string } | undefined;
  if (dup) return dup.id;
  db.prepare('INSERT INTO memory (id, scope, agent_id, project_id, kind, content, created_at, updated_at, source) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(id, m.scope, m.agent_id ?? null, m.project_id ?? null, m.kind, m.content.slice(0, 1200), t, t, m.source);
  return id;
}

export function updateMemory(id: string, content: string) {
  db.prepare('UPDATE memory SET content = ?, updated_at = ? WHERE id = ?').run(content.slice(0, 1200), nowIso(), id);
}
export function deleteMemory(id: string) { db.prepare('DELETE FROM memory WHERE id = ?').run(id); }

/** Compact memory context for one agent's prompt (permission-filtered, size-capped). */
export function memoryContext(agent: AgentId, projectId: string | null, maxChars = 1600) {
  const scopes = AGENTS[agent].memoryScopes;
  const parts: string[] = [];
  const take = (title: string, rows: MemoryRow[], n: number) => {
    if (!rows.length) return;
    parts.push(`[${title}]\n` + rows.slice(0, n).map((r) => `- ${r.content}`).join('\n'));
  };
  if (scopes.includes('company')) take('회사 공통 메모리', listMemory({ scope: 'company' }), 5);
  if (scopes.includes('ceo_pref')) take('대표의 업무 선호', listMemory({ scope: 'ceo_pref' }), 6);
  if (scopes.includes('own')) take(`${agent} 전문 메모리·교훈`, listMemory({ scope: 'agent', agent_id: agent }), 5);
  if (scopes.includes('project') && projectId) take('프로젝트 메모리', listMemory({ scope: 'project', project_id: projectId }), 4);
  const s = parts.join('\n\n');
  return s.length > maxChars ? s.slice(0, maxChars) + '…' : s;
}

export function seedMemory() {
  const n = (db.prepare('SELECT COUNT(*) as c FROM memory').get() as { c: number }).c;
  if (n > 0) return;
  addMemory({ scope: 'company', kind: 'fact', content: '회사명: AI디지털미래교육연구소. 대표는 동국대학교 교양강의 "AI 활용과 디지털 실무혁신"을 담당한다.', source: 'seed' });
  addMemory({ scope: 'company', kind: 'sop', content: '강의 시연 자료에는 실제 학생 개인정보를 사용하지 않고 가상의 교육용 데이터임을 명시한다.', source: 'seed' });
  addMemory({ scope: 'company', kind: 'sop', content: '모든 결과물은 Markdown으로 작성하며 핵심 요약을 맨 앞에 둔다.', source: 'seed' });
  addMemory({ scope: 'ceo_pref', kind: 'preference', content: '대표는 구조화된 개조식 문체와 표를 선호한다.', source: 'seed' });
  addMemory({ scope: 'company', kind: 'model', content: '교육 모델 SDAIL(Structure·Design·Act·Integrate·Lead)과 인간상 HOMO ARCHITECTUS를 강의 메시지로 사용한다.', source: 'seed' });
}
