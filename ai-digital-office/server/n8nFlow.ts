import { config } from './config';

/**
 * n8n workflow JSON: static check (no network, no tokens), a safe test copy, and the n8n public REST API calls.
 * Everything that talks to n8n here is called only after a 대표 approval (server/studio.ts).
 */

export interface WfNode { id?: string; name: string; type: string; typeVersion?: number; position?: [number, number]; parameters?: Record<string, unknown>; credentials?: Record<string, unknown>; disabled?: boolean; webhookId?: string; [k: string]: unknown }
export interface Workflow { name?: string; nodes: WfNode[]; connections: Record<string, Record<string, { node: string; type?: string; index?: number }[][]>>; settings?: Record<string, unknown> }

export interface WfCheck {
  ok: boolean;
  errors: string[];
  warnings: string[];
  nodeCount: number;
  triggers: string[];
  /** nodes that reach outside the workflow (mail, sheets, HTTP, AI …) — switched off in a safe test */
  external: string[];
  blocked: string[];
  /** credential types the 대표 has to connect in n8n before a real run */
  credentialTypes: string[];
}

// may run commands, read files or change the n8n instance itself → never saved or run from this app
const BLOCKED = ['executeCommand', 'ssh', 'readWriteFile', 'readBinaryFile', 'readBinaryFiles', 'writeBinaryFile', 'localFileTrigger', 'n8n', 'git', 'executeWorkflow'];
// stays inside the workflow: logic, data shaping, triggers
const INTERNAL = ['set', 'if', 'switch', 'merge', 'code', 'function', 'functionItem', 'noOp', 'wait', 'webhook', 'respondToWebhook', 'manualTrigger', 'scheduleTrigger', 'cron', 'interval', 'start', 'stickyNote', 'splitInBatches', 'filter', 'sort', 'limit', 'aggregate', 'itemLists', 'dateTime', 'html', 'markdown', 'xml', 'summarize', 'removeDuplicates', 'splitOut', 'compareDatasets', 'stopAndError', 'renameKeys', 'executeWorkflowTrigger', 'formTrigger', 'form', 'errorTrigger', 'crypto', 'convertToFile', 'extractFromFile'];
const base = (type: string) => String(type ?? '').split('.').pop() ?? '';
const isTrigger = (n: WfNode) => /trigger$/i.test(base(n.type)) || ['webhook', 'cron', 'interval', 'start'].includes(base(n.type));
const isNote = (n: WfNode) => base(n.type) === 'stickyNote';
const isExternal = (n: WfNode) => !INTERNAL.includes(base(n.type)) && !isNote(n);
const SECRET_RE = /\b(sk-[A-Za-z0-9_-]{16,}|sk-ant-[A-Za-z0-9_-]{10,}|xox[abp]-[A-Za-z0-9-]{10,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}|secret_[A-Za-z0-9]{20,}|ntn_[A-Za-z0-9]{20,}|Bearer\s+[A-Za-z0-9._-]{24,})/;

/** Pull the workflow out of an agent's answer (```json block) or a pasted text. */
export function extractWorkflowJson(text: string): { wf: Workflow | null; error: string } {
  const block = text.match(/```json\s*([\s\S]*?)```/);
  const raw = (block ? block[1] : text).trim();
  try {
    let j = JSON.parse(raw);
    if (Array.isArray(j)) j = j[0];
    if (!j || typeof j !== 'object') return { wf: null, error: 'JSON이 객체가 아닙니다.' };
    return { wf: j as Workflow, error: '' };
  } catch (e) {
    return { wf: null, error: `JSON 파싱 오류: ${(e as Error).message.slice(0, 160)}` };
  }
}

export function checkWorkflow(wf: Workflow | null): WfCheck {
  const c: WfCheck = { ok: false, errors: [], warnings: [], nodeCount: 0, triggers: [], external: [], blocked: [], credentialTypes: [] };
  if (!wf || typeof wf !== 'object') { c.errors.push('워크플로 JSON이 없습니다.'); return c; }
  if (!Array.isArray(wf.nodes) || !wf.nodes.length) { c.errors.push('nodes(노드 목록)가 없거나 비어 있습니다.'); return c; }
  if (!wf.connections || typeof wf.connections !== 'object' || Array.isArray(wf.connections)) { c.errors.push('connections(노드 연결)가 없습니다.'); return c; }
  c.nodeCount = wf.nodes.filter((n) => !isNote(n)).length;
  if (wf.nodes.length > 80) c.errors.push(`노드가 ${wf.nodes.length}개로 너무 많습니다 (상한 80개).`);
  const names = new Set<string>();
  for (const [i, n] of wf.nodes.entries()) {
    if (!n || typeof n !== 'object') { c.errors.push(`${i + 1}번째 노드가 올바른 객체가 아닙니다.`); continue; }
    if (typeof n.name !== 'string' || !n.name.trim()) { c.errors.push(`${i + 1}번째 노드에 이름(name)이 없습니다.`); continue; }
    if (typeof n.type !== 'string' || !n.type.includes('.')) c.errors.push(`"${n.name}" 노드의 종류(type)가 올바르지 않습니다.`);
    if (names.has(n.name)) c.errors.push(`노드 이름이 겹칩니다: "${n.name}" — n8n은 이름으로 연결하므로 이름이 달라야 합니다.`);
    names.add(n.name);
    if (n.parameters !== undefined && (typeof n.parameters !== 'object' || n.parameters === null)) c.errors.push(`"${n.name}" 노드의 parameters가 객체가 아닙니다.`);
    if (typeof n.typeVersion !== 'number') c.warnings.push(`"${n.name}" 노드에 typeVersion이 없어 1로 저장됩니다.`);
    if (BLOCKED.includes(base(n.type))) c.blocked.push(`${n.name} (${base(n.type)})`);
    else if (isTrigger(n)) c.triggers.push(n.name);
    if (isExternal(n) && !BLOCKED.includes(base(n.type))) c.external.push(`${n.name} (${base(n.type)})`);
    for (const t of Object.keys((n.credentials as Record<string, unknown>) ?? {})) if (!c.credentialTypes.includes(t)) c.credentialTypes.push(t);
    if (SECRET_RE.test(JSON.stringify(n.parameters ?? {}))) c.errors.push(`"${n.name}" 노드에 비밀키로 보이는 글자가 직접 적혀 있습니다. 키는 n8n의 자격증명(Credentials)에 넣고 JSON에서는 지우세요.`);
    if (['wait', 'form'].includes(base(n.type))) c.warnings.push(`"${n.name}" 노드는 사람이나 시간을 기다립니다 — 시험 실행이 "대기 중"에서 멈출 수 있습니다.`);
  }
  const linked = new Set<string>();
  for (const [from, outs] of Object.entries(wf.connections)) {
    if (!names.has(from)) { c.errors.push(`연결의 출발 노드 "${from}" 이(가) 노드 목록에 없습니다.`); continue; }
    if (!outs || typeof outs !== 'object') { c.errors.push(`"${from}" 노드의 연결 형식이 올바르지 않습니다.`); continue; }
    for (const branches of Object.values(outs)) {
      if (!Array.isArray(branches)) { c.errors.push(`"${from}" 노드의 연결 형식이 올바르지 않습니다.`); continue; }
      for (const br of branches) for (const t of Array.isArray(br) ? br : []) {
        if (!t || !names.has(t.node)) c.errors.push(`"${from}" → "${t?.node}" 연결의 도착 노드가 노드 목록에 없습니다.`);
        else { linked.add(from); linked.add(t.node); }
      }
    }
  }
  if (c.blocked.length) c.errors.push(`보안상 이 앱에서 저장·실행하지 않는 노드가 있습니다: ${c.blocked.join(', ')} (명령 실행·파일 접근·n8n 자체 변경).`);
  if (!c.triggers.length) c.warnings.push('시작(트리거) 노드가 없습니다 — 저장은 되지만 스스로 실행되지 않습니다.');
  if (c.triggers.length > 1) c.warnings.push(`트리거가 ${c.triggers.length}개입니다 — 시험 실행은 첫 번째(${c.triggers[0]})로만 합니다.`);
  for (const n of wf.nodes) if (n?.name && !isNote(n) && wf.nodes.length > 1 && !linked.has(n.name)) c.warnings.push(`"${n.name}" 노드가 어디에도 연결되어 있지 않습니다.`);
  c.errors = [...new Set(c.errors)];
  c.warnings = [...new Set(c.warnings)].slice(0, 20);
  c.ok = c.errors.length === 0;
  return c;
}

const NODE_KEYS = ['id', 'name', 'type', 'typeVersion', 'position', 'parameters', 'credentials', 'disabled', 'notes', 'notesInFlow', 'webhookId', 'onError', 'continueOnFail', 'alwaysOutputData', 'executeOnce', 'retryOnFail', 'maxTries', 'waitBetweenTries'];

/** The body the n8n public API accepts (it rejects unknown top-level fields such as `active`, `id`, `tags`). */
export function toApiBody(wf: Workflow, name: string, opts: { dropCredentials?: boolean } = {}) {
  const nodes = wf.nodes.map((n, i) => {
    const o: Record<string, unknown> = {};
    for (const k of NODE_KEYS) if (n[k] !== undefined) o[k] = n[k];
    o.parameters = n.parameters ?? {};
    o.typeVersion = typeof n.typeVersion === 'number' ? n.typeVersion : 1;
    o.position = Array.isArray(n.position) && n.position.length === 2 ? n.position : [i * 220, 0];
    if (opts.dropCredentials) delete o.credentials;
    return o;
  });
  return { name: name.slice(0, 120), nodes, connections: wf.connections, settings: { executionOrder: 'v1', saveDataErrorExecution: 'all', saveDataSuccessExecution: 'all', executionTimeout: 300 } };
}

export const TEST_TRIGGER = '시험 트리거 (AI DIGITAL OFFICE)';

/**
 * A throw-away copy that can be started from outside: the first trigger is replaced by a webhook
 * (the trigger's name is kept so every connection stays valid). In `safe` mode every outside-facing
 * node is disabled — n8n passes the data straight through a disabled node, so only the flow is exercised.
 */
export function buildTestCopy(wf: Workflow, mode: 'safe' | 'real', path: string): { wf: Workflow; replaced: string | null; disabled: string[] } {
  const copy = JSON.parse(JSON.stringify(wf)) as Workflow;
  const disabled: string[] = [];
  const triggers = copy.nodes.filter((n) => isTrigger(n) && !n.disabled);
  const first = triggers[0] ?? null;
  const hook = (name: string, position: [number, number], responseMode: string): WfNode => ({ name, type: 'n8n-nodes-base.webhook', typeVersion: 2, position, webhookId: path, parameters: { httpMethod: 'POST', path, responseMode, options: {} } });
  const pos = (n: WfNode | null): [number, number] => (n && Array.isArray(n.position) ? n.position : [0, 0]);
  if (first && base(first.type) === 'webhook') {
    // already a webhook: keep its output shape (headers/query/body), only point it at the test address without auth
    const rm = String((first.parameters as Record<string, unknown> | undefined)?.responseMode ?? 'onReceived');
    Object.assign(first, hook(first.name, pos(first), rm), { credentials: undefined });
    delete first.credentials;
  } else if (first) {
    // another trigger (schedule, form, chat…): a webhook feeds a small pass-through that carries the trigger's name
    const i = copy.nodes.indexOf(first);
    copy.nodes[i] = { name: first.name, type: 'n8n-nodes-base.code', typeVersion: 2, position: pos(first), parameters: { jsCode: 'return [{ json: $input.first().json.body ?? {} }];' } };
    copy.nodes.push(hook(TEST_TRIGGER, [pos(first)[0] - 240, pos(first)[1]], 'onReceived'));
    copy.connections[TEST_TRIGGER] = { main: [[{ node: first.name, type: 'main', index: 0 }]] };
  } else {
    // no trigger at all: start every node that has no incoming main connection
    const incoming = new Set<string>();
    const subNodes = new Set<string>();
    for (const [from, outs] of Object.entries(copy.connections)) for (const [kind, branches] of Object.entries(outs ?? {})) {
      if (kind !== 'main') subNodes.add(from);
      for (const br of branches ?? []) for (const t of br ?? []) if (kind === 'main') incoming.add(t.node);
    }
    const starts = copy.nodes.filter((n) => !isNote(n) && !incoming.has(n.name) && !subNodes.has(n.name));
    copy.nodes.push(hook(TEST_TRIGGER, [pos(starts[0] ?? null)[0] - 240, pos(starts[0] ?? null)[1]], 'onReceived'));
    copy.connections[TEST_TRIGGER] = { main: [starts.map((n) => ({ node: n.name, type: 'main', index: 0 }))] };
  }
  for (const n of triggers.slice(1)) { n.disabled = true; disabled.push(n.name); }
  if (mode === 'safe') for (const n of copy.nodes) if (isExternal(n) && !n.disabled) { n.disabled = true; delete n.credentials; disabled.push(n.name); }
  return { wf: copy, replaced: first?.name ?? null, disabled };
}

export interface ExecResult { status: 'success' | 'error' | 'waiting' | 'running' | 'none'; executed: string[]; failedNode: string | null; message: string; hints: string[]; executionId: string | null }

export function hintsFor(message: string): string[] {
  const h: string[] = [];
  if (/credential|자격증명/i.test(message)) h.push('노드에 계정(자격증명)이 연결되어 있지 않습니다. n8n에서 그 노드를 열어 계정을 고른 뒤 다시 실행하세요.');
  if (/expression|cannot read propert|undefined|is not defined|referenced node/i.test(message)) h.push('식({{ }})이 가리키는 값이 없습니다. 앞 노드가 넘기는 항목 이름과 식의 이름이 같은지, 시험 입력값에 그 항목이 있는지 확인하세요.');
  if (/\b401\b|\b403\b|unauthor|forbidden|permission/i.test(message)) h.push('바깥 서비스가 권한이 없다고 답했습니다. 연결한 계정의 권한(공유·범위)을 확인하세요.');
  if (/\b404\b|not found/i.test(message)) h.push('주소나 대상(시트·페이지·ID)을 찾지 못했습니다. ID와 주소를 확인하세요.');
  if (/\b429\b|rate limit|quota/i.test(message)) h.push('바깥 서비스의 사용 한도에 걸렸습니다. 잠시 뒤 다시 실행하세요.');
  if (/timeout|timed out|ETIMEDOUT|ECONN|ENOTFOUND/i.test(message)) h.push('바깥 서비스에 연결하지 못했습니다(네트워크·주소).');
  if (/json/i.test(message)) h.push('JSON 형식이 맞지 않습니다. 따옴표·쉼표·중괄호를 확인하세요.');
  if (/required|missing|is not set|parameter/i.test(message) && !h.length) h.push('노드의 필수 설정값이 비어 있습니다. n8n에서 그 노드를 열어 빨갛게 표시된 칸을 채우세요.');
  if (!h.length) h.push('n8n에서 이 실행 기록을 열면 실패한 노드와 입력·출력 값을 볼 수 있습니다.');
  return h;
}

/** Read what n8n recorded for one execution (GET /executions?includeData=true). */
export function analyzeExecution(ex: Record<string, any> | null): ExecResult {
  if (!ex) return { status: 'none', executed: [], failedNode: null, message: 'n8n에 실행 기록이 남지 않았습니다 (웹훅이 등록되지 않았거나 실행 기록 저장이 꺼져 있음).', hints: ['n8n의 Executions 화면에서 직접 확인하세요.'], executionId: null };
  const rd = ex.data?.resultData ?? {};
  const executed = Object.keys(rd.runData ?? {});
  const err = rd.error ?? null;
  let failedNode: string | null = err?.node?.name ?? null;
  let message = String(err?.message ?? err?.description ?? '');
  if (!err) for (const [name, runs] of Object.entries(rd.runData ?? {})) for (const r of runs as Record<string, any>[]) if (r?.error) { failedNode = failedNode ?? name; message = message || String(r.error.message ?? r.error.description ?? '노드 오류'); }
  const raw = String(ex.status ?? (ex.finished ? 'success' : 'running'));
  const status: ExecResult['status'] = message || ['error', 'crashed', 'failed', 'canceled'].includes(raw) ? 'error' : raw === 'waiting' ? 'waiting' : raw === 'success' || ex.finished ? 'success' : 'running';
  if (status === 'error' && !failedNode) failedNode = rd.lastNodeExecuted ?? null;
  if (status === 'error' && !message) message = '실행이 오류로 끝났습니다(자세한 메시지 없음).';
  return { status, executed, failedNode, message: message.slice(0, 500), hints: status === 'error' ? hintsFor(message) : [], executionId: ex.id != null ? String(ex.id) : null };
}

// ───────────────────────────── n8n public REST API (only after approval)
export const n8nConfigured = () => !!(config.n8n.baseUrl && config.n8n.apiKey);
const root = () => config.n8n.baseUrl.replace(/\/+$/, '');

async function n8n<T = Record<string, any>>(method: string, path: string, body?: unknown): Promise<T> {
  if (!n8nConfigured()) throw new Error('n8n이 설정되지 않았습니다 (N8N_BASE_URL · N8N_API_KEY).');
  let r: Response;
  try {
    r = await fetch(`${root()}/api/v1${path}`, { method, headers: { 'X-N8N-API-KEY': config.n8n.apiKey, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  } catch (e) { throw new Error(`n8n에 연결하지 못했습니다 (${String((e as Error).message).slice(0, 100)})`); }
  const text = await r.text();
  let j: any = null;
  try { j = text ? JSON.parse(text) : {}; } catch { j = null; }
  if (r.status === 401) throw new Error('n8n 인증 실패 (N8N_API_KEY를 확인하세요).');
  if (!r.ok) throw new Error(`n8n 오류 HTTP ${r.status}: ${String(j?.message ?? text).slice(0, 300)}`);
  return (j ?? {}) as T;
}

export const n8nApi = {
  link: (id: string) => `${root()}/workflow/${id}`,
  create: (body: unknown) => n8n<{ id: string }>('POST', '/workflows', body),
  update: (id: string, body: unknown) => n8n<{ id: string }>('PUT', `/workflows/${encodeURIComponent(id)}`, body),
  activate: (id: string) => n8n('POST', `/workflows/${encodeURIComponent(id)}/activate`),
  deactivate: (id: string) => n8n('POST', `/workflows/${encodeURIComponent(id)}/deactivate`),
  remove: (id: string) => n8n('DELETE', `/workflows/${encodeURIComponent(id)}`),
  async lastExecution(workflowId: string) {
    const r = await n8n<{ data?: Record<string, any>[] }>('GET', `/executions?workflowId=${encodeURIComponent(workflowId)}&limit=1&includeData=true`);
    return r.data?.[0] ?? null;
  },
  /** Start the test copy through its production webhook address. The answer itself is not needed — the execution record is. */
  async callWebhook(path: string, input: unknown) {
    try {
      const r = await fetch(`${root()}/webhook/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input ?? {}), signal: AbortSignal.timeout(60_000) });
      return { status: r.status };
    } catch (e) { return { status: 0, error: String((e as Error).message).slice(0, 120) }; }
  },
};

export interface TestRun { result: ExecResult; replaced: string | null; disabled: string[]; webhookStatus: number; cleanup: string }

/**
 * Create a throw-away copy → switch it on → call it once → read the execution → switch it off → delete it.
 * The copy is ALWAYS switched off and deleted again, also when something fails in between.
 */
export async function runWorkflowTest(wf: Workflow, mode: 'safe' | 'real', name: string, input: unknown, path: string, sleep: (ms: number) => Promise<unknown>, onStep: (text: string) => void): Promise<TestRun> {
  const t = buildTestCopy(wf, mode, path);
  onStep('시험용 사본 만들기');
  const created = await n8nApi.create(toApiBody(t.wf, `[시험용·자동삭제] ${name}`, { dropCredentials: false }));
  const id = String(created.id);
  let result: ExecResult = analyzeExecution(null);
  let webhookStatus = 0;
  let cleanup = '';
  try {
    onStep('시험용 사본 켜기');
    await n8nApi.activate(id);
    await sleep(1500);
    onStep('시험 입력값으로 실행');
    webhookStatus = (await n8nApi.callWebhook(path, input)).status;
    const until = Date.now() + config.studio.n8nTestWaitSec * 1000;
    for (;;) {
      await sleep(2000);
      result = analyzeExecution(await n8nApi.lastExecution(id));
      if (['success', 'error', 'waiting'].includes(result.status) || Date.now() > until) break;
    }
    if (result.status === 'none' && webhookStatus === 404) result = { ...result, message: '시험용 웹훅이 등록되지 않았습니다 (n8n이 사본을 켜지 못함).', hints: ['n8n에서 워크플로를 직접 열어 오류 표시(빨간 노드)를 확인하세요.'] };
  } finally {
    try { await n8nApi.deactivate(id); } catch { /* it may never have been switched on */ }
    try { await n8nApi.remove(id); cleanup = '시험용 사본을 끄고 삭제했습니다.'; }
    catch (e) { cleanup = `시험용 사본(${id})을 삭제하지 못했습니다 — n8n에서 "[시험용·자동삭제]" 워크플로를 직접 지워 주세요. (${(e as Error).message.slice(0, 80)})`; }
  }
  return { result, replaced: t.replaced, disabled: t.disabled, webhookStatus, cleanup };
}
