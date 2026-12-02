/**
 * Published first-party Claude API prices (USD per 1M tokens).
 * Source: Anthropic pricing table as cached on 2026-11-03. Verify at
 * https://platform.claude.com/docs/en/about-claude/pricing before relying on it.
 *
 * Token counts in this app are the REAL counts returned by the API (`usage`).
 * The dollar amount is CALCULATED from these published rates — the actual
 * invoice can differ (taxes, credits, tier discounts, web-search fees).
 */
export const PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  'claude-fable-5-2': { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-opus-5': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};
export const WEB_SEARCH_USD_PER_1000 = 10;
export const PRICING_SOURCE_DATE = '2026-11-03';

export function priceFor(model: string) {
  const key = Object.keys(PRICES).find((k) => model === k || model.startsWith(k));
  return key ? PRICES[key] : null;
}

export interface UsageLike {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

export function costUsd(model: string, u: UsageLike, webSearches = 0) {
  const p = priceFor(model);
  if (!p) return { usd: 0, known: false };
  const usd =
    (u.input_tokens * p.input + u.output_tokens * p.output + (u.cache_read_input_tokens ?? 0) * p.cacheRead + (u.cache_creation_input_tokens ?? 0) * p.cacheWrite) / 1e6 +
    (webSearches * WEB_SEARCH_USD_PER_1000) / 1000;
  return { usd, known: true };
}

/** Rough pre-flight estimate for a full run (used for budget approval). */
export function estimateRunUsd(heavyModel: string, standardModel: string, subtasks: number) {
  const h = priceFor(heavyModel) ?? PRICES['claude-opus-5-5'];
  const s = priceFor(standardModel) ?? PRICES['claude-sonnet-5-5'];
  const heavyCalls = 3; // plan, review, integrate
  const workerCalls = subtasks + 2; // + revisions
  return (heavyCalls * (6000 * h.input + 4000 * h.output) + workerCalls * (5000 * s.input + 4000 * s.output)) / 1e6;
}
