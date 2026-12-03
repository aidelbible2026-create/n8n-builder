import { config } from './config';
import { audit } from './db';

/**
 * 연결 허브 (connection hub)
 *
 * One n8n webhook workflow ("AI DIGITAL OFFICE 연결 허브") that owns the 대표's connected accounts
 * (Higgsfield, Google Sheets, Notion, Gmail, OpenAI). This server never holds those accounts —
 * it only knows the hub's address and a shared secret, both from server environment variables.
 *
 * The hub accepts a fixed list of actions with fixed destinations (one sheet, one Notion database,
 * Gmail drafts only — never send). Every caller in this app sits behind a 대표 approval.
 *
 * Contract:  POST HUB_URL   header x-hub-secret: HUB_SECRET   body { action, ...params }
 *            → 200 { ok: true, ...result }  |  { ok: false, error: "..." }
 */

export type HubAction =
  | 'ping'
  | 'higgsfield_quote'      // { model, seconds, aspect, resolution }                 → { credits, balance }   (free)
  | 'higgsfield_generate'   // { model, prompt, seconds, aspect, resolution, max_credits } → { job_id }        (spends credits)
  | 'higgsfield_status'     // { job_id }                                              → { status, url?, error? } (free)
  | 'openai_chat'           // { system, user }                                        → { text }
  | 'notion_page'           // { title, kind, summary, body, link }                    → { url }
  | 'sheets_append'         // { row: { 요청ID, 접수시각, 작업유형, 제목, … } }          → {}
  | 'gmail_draft';          // { subject, html }                                       → { draft_id }            (draft only)

export const hubConfigured = () => !!(config.hub.url && config.hub.secret);

export class HubError extends Error {}

export async function hubCall<T = Record<string, unknown>>(action: HubAction, params: Record<string, unknown> = {}, opts: { timeoutMs?: number; actor?: string; approvedBy?: string | null } = {}): Promise<T> {
  if (!hubConfigured()) throw new HubError('연결 허브가 설정되지 않았습니다 (HUB_URL · HUB_SECRET).');
  let status = 0;
  try {
    const r = await fetch(config.hub.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-secret': config.hub.secret },
      body: JSON.stringify({ action, ...params }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 120_000),
    });
    status = r.status;
    const text = await r.text();
    let j: Record<string, unknown> | null = null;
    try { const p = JSON.parse(text); j = Array.isArray(p) ? p[0] : p; } catch { j = null; }
    if (r.status === 401 || r.status === 403) throw new HubError('연결 허브가 요청을 거절했습니다 (HUB_SECRET이 n8n의 값과 다릅니다).');
    if (r.status === 404) throw new HubError('연결 허브 주소를 찾을 수 없습니다 (n8n에서 연결 허브 워크플로가 켜져 있는지, HUB_URL이 맞는지 확인).');
    if (!r.ok) throw new HubError(`연결 허브 오류 HTTP ${r.status}${j?.message ? `: ${String(j.message).slice(0, 200)}` : ''}`);
    if (!j || typeof j !== 'object') throw new HubError('연결 허브가 알 수 없는 응답을 보냈습니다.');
    if (j.ok === false) throw new HubError(`연결 허브(${action}): ${String(j.error ?? '실패').slice(0, 300)}`);
    return j as T;
  } catch (e) {
    if (e instanceof HubError) throw e;
    const name = (e as Error)?.name;
    throw new HubError(name === 'TimeoutError' || name === 'AbortError' ? `연결 허브(${action}) 응답 시간 초과` : `연결 허브에 연결하지 못했습니다 (${String((e as Error)?.message ?? e).slice(0, 120)})`);
  } finally {
    // what was asked and how it ended — never the payload (prompts, lyrics) and never the secret
    if (action !== 'ping' && action !== 'higgsfield_status') audit(opts.actor ?? 'SYSTEM', `hub.${action}`, new URL(config.hub.url).host, `HTTP ${status || '연결 실패'}`, opts.approvedBy ?? null);
  }
}
