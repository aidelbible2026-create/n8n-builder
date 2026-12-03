import type { AgentId } from '../../shared/types';
import { AGENT_IDS } from '../../shared/types';
import { AGENTS, agentNameProblem, agentNames, applyAgentNames, cleanAgentName, setAgentName } from '../../shared/agents';
import { useStore } from './store';

/**
 * Display names of the AI employees. The CEO can change them at any time.
 * Saved on the server (so LIVE prompts and other browsers use them) and in this browser (so the offline DEMO keeps them).
 * System IDs (ATLAS, LUMI, …) never change.
 */
const KEY = 'ado.agentNames.v1';
interface Saved { names: Record<string, string>; pending?: boolean }

function readLocal(): Saved | null {
  try { const j = JSON.parse(localStorage.getItem(KEY) ?? 'null'); return j && typeof j.names === 'object' ? j : null; } catch { return null; }
}
function writeLocal(pending: boolean) {
  try { localStorage.setItem(KEY, JSON.stringify({ names: agentNames(), pending })); } catch { /* private window: names simply last for this visit */ }
}
function publish() {
  const next = agentNames(), cur = useStore.getState().names;
  if (AGENT_IDS.some((id) => next[id] !== cur[id])) useStore.getState().set({ names: next });
}

/** Call once before the first render. */
export function initNames() {
  const saved = readLocal();
  if (saved) applyAgentNames(saved.names);
  publish();
}

const put = (id: AgentId, name: string) => fetch(`/api/agents/${id}/name`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });

/** Called whenever the server reports its name table (health check). The server wins, unless this browser has renames it could not send yet. */
export async function syncNamesFromServer(serverNames: Record<string, string> | undefined) {
  if (!serverNames) return;
  if (readLocal()?.pending) {
    try {
      for (const id of AGENT_IDS) if (AGENTS[id].name !== serverNames[id]) { const r = await put(id, AGENTS[id].name === id ? '' : AGENTS[id].name); if (!r.ok) throw new Error(); }
      writeLocal(false);
    } catch { /* keep pending; try again at the next health check */ }
    return;
  }
  if (AGENT_IDS.every((id) => serverNames[id] === AGENTS[id].name)) return;
  applyAgentNames(serverNames);
  writeLocal(false);
  publish();
}

/** Rename one employee. Empty name → back to the default. Throws an Error with a Korean message when the name cannot be used. */
export async function renameAgent(id: AgentId, raw: string): Promise<{ name: string; savedOn: 'server' | 'browser' }> {
  const problem = agentNameProblem(id, raw);
  if (problem) throw new Error(problem);
  let savedOn: 'server' | 'browser' = 'browser';
  try {
    const r = await put(id, cleanAgentName(raw));
    if (r.ok) savedOn = 'server';
    else if (r.status === 400 || r.status === 401 || r.status === 403) throw Object.assign(new Error((await r.json().catch(() => ({})))?.error ?? '이 이름은 쓸 수 없습니다.'), { rejected: true });
  } catch (e) {
    if ((e as { rejected?: boolean }).rejected) throw e;
    // server unreachable (offline DEMO): keep the name in this browser and send it when the server is back
  }
  const name = setAgentName(id, raw);
  writeLocal(savedOn === 'browser');
  publish();
  return { name, savedOn };
}
