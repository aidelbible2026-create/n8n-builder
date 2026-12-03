import crypto from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import type { AgentId } from '../shared/types';
import { budgetEnforced, config, endpointIsMock } from './config';
import { costUsd, priceFor } from './pricing';
import { db, nowIso, spentSince } from './db';

/**
 * Thin wrapper around the official Anthropic TypeScript SDK (Messages API).
 * - real token usage from `response.usage` → cost from published prices
 * - identical-request result cache (no duplicate spend)
 * - budget guard (per run / daily / monthly) BEFORE each call
 * - SDK retries (429/5xx/network) + our own retry for transient failures
 * - refusal handling with server-side fallback
 */

export class BudgetExceededError extends Error {
  constructor(public scope: 'run' | 'daily' | 'monthly', public spent: number, public limit: number, public estimate: number) {
    super(`예산 초과 예상 (${scope}): 사용 $${spent.toFixed(3)} + 예상 $${estimate.toFixed(3)} > 한도 $${limit.toFixed(2)}`);
  }
}
export class RefusalError extends Error {}

let client: Anthropic | null = null;
function getClient() {
  if (!client) client = new Anthropic({ baseURL: config.anthropicBaseUrl, maxRetries: 2, timeout: 10 * 60 * 1000 });
  return client;
}

export interface CallOptions {
  runId: string;
  agent: AgentId;
  tier: 'heavy' | 'standard';
  system: string;
  user: string;
  schema?: Record<string, unknown>;
  webSearch?: boolean;
  maxTokens?: number;
  effort?: 'low' | 'medium' | 'high';
  runSpent?: () => number; // USD already spent in this run
  allowOverBudget?: boolean;
}

export interface ToolUseRecord { name: string; input: Record<string, unknown>; resultCount?: number; error?: string }

export interface CallResult {
  text: string;
  json: unknown;
  model: string;
  usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number };
  cost: number;
  costKnown: boolean;
  webSearches: number;
  toolUses: ToolUseRecord[];
  cached: boolean;
  stopReason: string | null;
}

function estimateCallUsd(model: string, chars: number, maxTokens: number) {
  const p = priceFor(model);
  if (!p) return 0;
  const inTok = chars / 2.5; // Korean-heavy text ≈ 2–3 chars/token
  const outTok = Math.min(maxTokens, 4000);
  return (inTok * p.input + outTok * p.output) / 1e6;
}

export function checkBudget(model: string, chars: number, maxTokens: number, runSpent = 0) {
  const est = estimateCallUsd(model, chars, maxTokens);
  if (!budgetEnforced()) return est; // test endpoint: no real money
  const b = config.budgets;
  if (runSpent + est > b.perRunUsd) throw new BudgetExceededError('run', runSpent, b.perRunUsd, est);
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const daily = spentSince(day.toISOString());
  if (daily + est > b.dailyUsd) throw new BudgetExceededError('daily', daily, b.dailyUsd, est);
  const month = new Date(day.getFullYear(), day.getMonth(), 1);
  const monthly = spentSince(month.toISOString());
  if (monthly + est > b.monthlyUsd) throw new BudgetExceededError('monthly', monthly, b.monthlyUsd, est);
  return est;
}

export async function callClaude(o: CallOptions): Promise<CallResult> {
  const model = o.tier === 'heavy' ? config.models.heavy : config.models.standard;
  const effort = o.effort ?? (o.tier === 'heavy' ? config.effort.heavy : config.effort.standard);
  const maxTokens = o.maxTokens ?? config.maxTokens;
  const key = crypto.createHash('sha256').update(JSON.stringify([model, effort, o.system, o.user, o.schema ?? null, !!o.webSearch])).digest('hex');

  // 1) result cache — identical request → no API call, no cost
  const hit = db.prepare('SELECT response FROM cache WHERE key = ?').get(key) as { response: string } | undefined;
  if (hit) {
    const r = JSON.parse(hit.response) as CallResult;
    recordUsage(o, model, { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, 0, 0, true);
    return { ...r, cached: true, cost: 0, usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
  }

  // 2) budget guard
  if (!o.allowOverBudget) checkBudget(model, o.system.length + o.user.length, maxTokens, o.runSpent?.() ?? 0);

  // 3) request
  const tools: Anthropic.Beta.Messages.BetaToolUnion[] = [];
  if (o.webSearch) tools.push({ type: 'web_search_20260209', name: 'web_search', max_uses: config.webSearchMaxUses } as Anthropic.Beta.Messages.BetaToolUnion);
  const params: Record<string, unknown> = {
    model,
    max_tokens: maxTokens,
    system: o.system,
    messages: [{ role: 'user', content: o.user }],
    output_config: { effort, ...(o.schema ? { format: { type: 'json_schema', schema: o.schema } } : {}) },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
  };
  if (tools.length) params.tools = tools;

  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= config.maxRetries; attempt++) {
    try {
      // non-streaming: max_tokens ≤ 16k keeps us inside SDK HTTP timeouts
      const res = (await getClient().beta.messages.create(params as never)) as unknown as Anthropic.Beta.Messages.BetaMessage;
      if (res.stop_reason === 'refusal') throw new RefusalError('모델이 요청을 거절했습니다 (refusal).');
      let text = '';
      const toolUses: ToolUseRecord[] = [];
      let webSearches = 0;
      for (const b of res.content as unknown as Record<string, unknown>[]) {
        if (b.type === 'text') text += String(b.text ?? '');
        else if (b.type === 'server_tool_use') toolUses.push({ name: String(b.name), input: (b.input as Record<string, unknown>) ?? {} });
        else if (b.type === 'web_search_tool_result') {
          const c = b.content as unknown;
          const last = toolUses[toolUses.length - 1];
          if (Array.isArray(c)) { if (last) last.resultCount = c.length; }
          else if (last) last.error = String((c as Record<string, unknown>)?.error_code ?? 'error');
        }
      }
      const u = res.usage as unknown as Record<string, unknown>;
      const stu = (u.server_tool_use as Record<string, number> | undefined) ?? {};
      webSearches = Number(stu.web_search_requests ?? toolUses.filter((t) => t.name === 'web_search').length);
      const usage = {
        input_tokens: Number(u.input_tokens ?? 0), output_tokens: Number(u.output_tokens ?? 0),
        cache_read_input_tokens: Number(u.cache_read_input_tokens ?? 0), cache_creation_input_tokens: Number(u.cache_creation_input_tokens ?? 0),
      };
      const servedModel = String(res.model ?? model);
      const { usd, known } = costUsd(servedModel, usage, webSearches);
      let json: unknown = null;
      if (o.schema) {
        try { json = JSON.parse(text); } catch { throw new Error('구조화 출력(JSON) 파싱 실패'); }
      }
      const result: CallResult = { text, json, model: servedModel, usage, cost: usd, costKnown: known, webSearches, toolUses, cached: false, stopReason: res.stop_reason ?? null };
      recordUsage(o, servedModel, usage, webSearches, usd, false);
      if (res.stop_reason !== 'max_tokens') db.prepare('INSERT OR REPLACE INTO cache (key, response, created_at) VALUES (?,?,?)').run(key, JSON.stringify(result), nowIso());
      return result;
    } catch (err) {
      lastErr = err;
      if (err instanceof RefusalError) throw err;
      // `fallbacks` is a beta field: if this endpoint/model rejects it, drop it once and carry on without server-side fallback
      if (err instanceof Anthropic.BadRequestError && params.fallbacks !== undefined && /fallback|beta/i.test(String(err.message))) {
        delete params.fallbacks; delete params.betas; attempt--; continue;
      }
      if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError || err instanceof Anthropic.BadRequestError || err instanceof Anthropic.NotFoundError) throw err; // not retryable
      if (attempt < config.maxRetries) await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

function recordUsage(o: CallOptions, model: string, u: CallResult['usage'], web: number, cost: number, cached: boolean) {
  db.prepare('INSERT INTO usage (run_id, agent_id, model, ts, input_tokens, output_tokens, cache_read, cache_write, web_searches, cost, cached_result, endpoint_is_mock) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(o.runId, o.agent, model, nowIso(), u.input_tokens, u.output_tokens, u.cache_read_input_tokens, u.cache_creation_input_tokens, web, cost, cached ? 1 : 0, endpointIsMock() ? 1 : 0);
}

export function describeError(err: unknown) {
  if (err instanceof BudgetExceededError) return err.message;
  if (err instanceof Anthropic.AuthenticationError) return 'API 인증 실패: ANTHROPIC_API_KEY를 확인하세요.';
  if (err instanceof Anthropic.RateLimitError) return '요청 한도 초과(429): 잠시 후 다시 시도하세요.';
  if (err instanceof Anthropic.APIConnectionError) return 'API 연결 실패: 인터넷 연결을 확인하세요. (DEMO 모드로 시연 가능)';
  if (err instanceof Anthropic.APIError) return `API 오류 ${err.status ?? ''}: ${err.message}`.slice(0, 400);
  return err instanceof Error ? err.message.slice(0, 400) : String(err);
}
