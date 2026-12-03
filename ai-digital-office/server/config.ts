import fs from 'node:fs';
import path from 'node:path';

/** Minimal .env loader (no dependency). Real secrets live only in .env on the server. */
function loadEnv() {
  const p = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(p)) return;
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}
loadEnv();

const num = (k: string, d: number) => { const v = Number(process.env[k]); return Number.isFinite(v) && process.env[k] !== '' && process.env[k] !== undefined ? v : d; };
const bool = (k: string, d: boolean) => (process.env[k] === undefined ? d : /^(1|true|yes|on)$/i.test(process.env[k]!));

export const config = {
  port: num('PORT', 8787),
  dataDir: path.resolve(process.cwd(), process.env.DATA_DIR || 'data'),
  anthropicBaseUrl: process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com',
  hasAnthropicKey: !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN),
  models: {
    // Difficulty-based model selection (cost optimisation). Override in .env.
    heavy: process.env.MODEL_HEAVY || 'claude-opus-5-5', // ATLAS planning/integration, CHECK review
    standard: process.env.MODEL_STANDARD || 'claude-sonnet-5-5', // worker agents, meetings
  },
  effort: {
    heavy: (process.env.EFFORT_HEAVY || 'medium') as 'low' | 'medium' | 'high',
    standard: (process.env.EFFORT_STANDARD || 'low') as 'low' | 'medium' | 'high',
  },
  maxTokens: num('MAX_TOKENS_PER_CALL', 12000),
  maxSubtasks: num('MAX_SUBTASKS', 6),
  maxParallel: num('MAX_PARALLEL_AGENTS', 3),
  maxMeetingsPerRun: num('MAX_MEETINGS_PER_RUN', 1),
  maxMeetingRounds: num('MAX_MEETING_ROUNDS', 1),
  maxRevisionsPerRun: num('MAX_REVISIONS_PER_RUN', 2),
  maxRetries: num('MAX_RETRIES', 2),
  messageCharLimit: num('AGENT_MESSAGE_CHAR_LIMIT', 3000),
  enableWebSearch: bool('ENABLE_WEB_SEARCH', true),
  webSearchMaxUses: num('WEB_SEARCH_MAX_USES', 3),
  budgets: {
    perRunUsd: num('BUDGET_PER_RUN_USD', 2),
    dailyUsd: num('BUDGET_DAILY_USD', 5),
    monthlyUsd: num('BUDGET_MONTHLY_USD', 30),
  },
  n8n: { baseUrl: process.env.N8N_BASE_URL || '', apiKey: process.env.N8N_API_KEY || '' },
  notion: { token: process.env.NOTION_TOKEN || '', parentPageId: process.env.NOTION_PARENT_PAGE_ID || '' },
  webhookUrl: process.env.OUTBOUND_WEBHOOK_URL || '',
  // 실무 스튜디오: one n8n webhook workflow that owns the 대표's connected accounts (Higgsfield · Sheets · Notion · Gmail · OpenAI)
  hub: { url: process.env.HUB_URL || '', secret: process.env.HUB_SECRET || '' },
  studio: {
    videoModel: process.env.STUDIO_VIDEO_MODEL || 'seedance_2_5',
    videoResolution: process.env.STUDIO_VIDEO_RESOLUTION || '720p',
    /** hard ceiling of Higgsfield credits one video may cost — above it the step is refused before any approval */
    maxVideoCredits: num('STUDIO_MAX_VIDEO_CREDITS', 100),
    videoPollSec: num('STUDIO_VIDEO_POLL_SEC', 20),
    videoMaxWaitMin: num('STUDIO_VIDEO_MAX_WAIT_MIN', 15),
    n8nTestWaitSec: num('STUDIO_N8N_TEST_WAIT_SEC', 90),
  },
};

export function endpointIsMock() {
  try { return new URL(config.anthropicBaseUrl).hostname !== 'api.anthropic.com'; } catch { return true; }
}

/** Budgets guard real money. A non-Anthropic (test) endpoint costs nothing, so they are skipped there unless a test asks for them. */
export function budgetEnforced() {
  return !endpointIsMock() || /^(1|true)$/i.test(process.env.BUDGET_ENFORCE_ON_MOCK ?? '');
}
