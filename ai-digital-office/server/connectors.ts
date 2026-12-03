import { config, endpointIsMock } from './config';
import { audit } from './db';
import { hubCall, hubConfigured } from './hub';

/**
 * External service connectors. A connector is shown as "connected" ONLY when
 * its credentials are configured AND a live health check succeeded.
 * Services without an implemented automatic integration are labelled
 * "manual" (the CEO does the step by hand) — never shown as connected.
 */

export type ConnStatus = 'connected' | 'configured_unverified' | 'not_configured' | 'error' | 'manual' | 'mock';
export interface ConnectorInfo {
  id: string;
  name: string;
  category: 'AI 모델' | '개발·자동화' | '업무 관리' | '콘텐츠 제작';
  status: ConnStatus;
  detail: string;
  usedBy: string[];
  approvalRequired: boolean;
  docs: string;
  env: string[];
}

const cache = { at: 0, list: [] as ConnectorInfo[] };

async function ping(url: string, headers: Record<string, string>) {
  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(6000) });
    return { ok: r.ok, status: r.status };
  } catch (e) {
    return { ok: false, status: 0, error: String(e) };
  }
}

export async function connectorStatus(force = false): Promise<ConnectorInfo[]> {
  if (!force && Date.now() - cache.at < 60_000 && cache.list.length) return cache.list;
  const list: ConnectorInfo[] = [];

  // Claude (Anthropic API)
  let claude: ConnStatus = 'not_configured', claudeDetail = 'ANTHROPIC_API_KEY 미설정 — LIVE 모드 사용 불가 (DEMO 모드는 사용 가능)';
  if (config.hasAnthropicKey) {
    const headers: Record<string, string> = { 'anthropic-version': '2023-06-01' };
    if (process.env.ANTHROPIC_API_KEY) headers['x-api-key'] = process.env.ANTHROPIC_API_KEY;
    else if (process.env.ANTHROPIC_AUTH_TOKEN) headers.authorization = `Bearer ${process.env.ANTHROPIC_AUTH_TOKEN}`;
    const r = await ping(`${config.anthropicBaseUrl.replace(/\/$/, '')}/v1/models?limit=1`, headers);
    if (endpointIsMock()) { claude = r.ok ? 'mock' : 'error'; claudeDetail = `테스트용 모의 엔드포인트(${config.anthropicBaseUrl}) — 실제 Claude가 아님`; }
    else if (r.ok) { claude = 'connected'; claudeDetail = `연결 확인됨 · 모델 heavy=${config.models.heavy}, standard=${config.models.standard}`; }
    else { claude = 'error'; claudeDetail = `연결 실패 (HTTP ${r.status || '네트워크 오류'})`; }
  }
  list.push({ id: 'claude', name: 'Claude (Anthropic API)', category: 'AI 모델', status: claude, detail: claudeDetail, usedBy: ['ATLAS', 'LUMI', 'NOAH', 'CODE', 'PIXEL', 'CHECK'], approvalRequired: false, docs: 'https://platform.claude.com/docs', env: ['ANTHROPIC_API_KEY'] });
  list.push({ id: 'web_search', name: 'Claude 웹 검색 (서버 도구)', category: 'AI 모델', status: claude === 'connected' && config.enableWebSearch ? 'connected' : config.enableWebSearch ? (claude === 'mock' ? 'mock' : 'not_configured') : 'not_configured', detail: config.enableWebSearch ? `LUMI 전용 · 호출당 최대 ${config.webSearchMaxUses}회 · 1,000회당 $10 별도 과금` : 'ENABLE_WEB_SEARCH=false', usedBy: ['LUMI'], approvalRequired: false, docs: 'https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool', env: ['ENABLE_WEB_SEARCH'] });
  // 연결 허브: one n8n webhook workflow that owns the 대표's accounts — the services below are reached only through it
  let hub: ConnStatus = 'not_configured', hubDetail = 'HUB_URL / HUB_SECRET 미설정 — 실무 스튜디오의 영상 생성·노션·시트·지메일·ChatGPT 단계를 쓸 수 없음';
  let hubServices: string[] = [];
  if (hubConfigured()) {
    try {
      const r = await hubCall<{ services?: string[] }>('ping', {}, { timeoutMs: 15000 });
      hub = 'connected';
      hubServices = Array.isArray(r.services) ? r.services.map(String) : [];
      hubDetail = `연결 확인됨 · 허브가 맡은 서비스: ${hubServices.join(', ') || '(목록 없음)'} · 모든 호출은 대표 승인 뒤에만`;
    } catch (e) { hub = 'error'; hubDetail = (e as Error).message; }
  }
  const viaHub = (what: string): { status: ConnStatus; detail: string } => hub === 'connected'
    ? { status: 'connected', detail: `연결 허브(n8n)를 통해 사용 · ${what}` }
    : { status: hub === 'error' ? 'error' : 'not_configured', detail: hub === 'error' ? `연결 허브 오류 — ${hubDetail}` : `연결 허브 미설정 — ${what}은(는) 실무 스튜디오에서 건너뜁니다` };
  list.push({ id: 'chatgpt', name: 'ChatGPT (OpenAI)', category: 'AI 모델', ...viaHub('음원 제작의 가사 초안 1회 (PIXEL)'), usedBy: ['PIXEL'], approvalRequired: true, docs: 'https://platform.openai.com/docs', env: ['HUB_URL', 'HUB_SECRET'] });
  list.push({ id: 'gemini', name: 'Gemini (Google AI)', category: 'AI 모델', status: 'not_configured', detail: '커넥터 슬롯만 설계됨(v0.1 미구현).', usedBy: [], approvalRequired: false, docs: 'https://ai.google.dev/gemini-api/docs', env: ['GEMINI_API_KEY'] });

  // n8n
  let n8n: ConnStatus = 'not_configured', n8nDetail = 'N8N_BASE_URL / N8N_API_KEY 미설정 — CODE는 워크플로 JSON 설계안만 생성';
  if (config.n8n.baseUrl && config.n8n.apiKey) {
    const r = await ping(`${config.n8n.baseUrl.replace(/\/$/, '')}/api/v1/workflows?limit=1`, { 'X-N8N-API-KEY': config.n8n.apiKey });
    n8n = r.ok ? 'connected' : 'error';
    n8nDetail = r.ok ? '연결 확인됨 · 워크플로 저장(꺼진 상태)과 시험 실행은 대표 승인 뒤에만' : `연결 실패 (HTTP ${r.status || '네트워크'})`;
  }
  list.push({ id: 'n8n', name: 'n8n (REST API)', category: '개발·자동화', status: n8n, detail: n8nDetail, usedBy: ['CODE'], approvalRequired: true, docs: 'https://docs.n8n.io/api/', env: ['N8N_BASE_URL', 'N8N_API_KEY'] });
  list.push({ id: 'hub', name: '연결 허브 (n8n 웹훅)', category: '개발·자동화', status: hub, detail: hubDetail, usedBy: ['PIXEL', 'NOAH'], approvalRequired: true, docs: '', env: ['HUB_URL', 'HUB_SECRET'] });
  list.push({ id: 'webhook', name: '외부 Webhook', category: '개발·자동화', status: config.webhookUrl ? 'configured_unverified' : 'not_configured', detail: config.webhookUrl ? '설정됨 · 전송 시마다 대표 승인 필요(검증용 사전 호출 없음)' : 'OUTBOUND_WEBHOOK_URL 미설정', usedBy: ['CODE'], approvalRequired: true, docs: '', env: ['OUTBOUND_WEBHOOK_URL'] });
  list.push({ id: 'mcp', name: 'MCP (Model Context Protocol)', category: '개발·자동화', status: 'manual', detail: 'Claude Code / Claude 앱에서 MCP 서버(n8n, Notion, Gmail 등)를 연결해 사용하세요. 이 앱의 백엔드 직접 연동은 v0.1 미구현 — API_MCP_GUIDE.md 참고.', usedBy: ['CODE'], approvalRequired: true, docs: 'https://modelcontextprotocol.io', env: [] });
  list.push({ id: 'claude_code', name: 'Claude Code', category: '개발·자동화', status: 'manual', detail: '대표가 Claude Code에서 CODE의 설계안을 실행(수동). 자동 실행은 보안상 미구현.', usedBy: ['CODE'], approvalRequired: true, docs: 'https://code.claude.com/docs', env: [] });

  // Notion
  let notion: ConnStatus = 'not_configured', notionDetail = 'NOTION_TOKEN / NOTION_PARENT_PAGE_ID 미설정';
  if (config.notion.token) {
    const r = await ping('https://api.notion.com/v1/users/me', { authorization: `Bearer ${config.notion.token}`, 'Notion-Version': '2022-06-28' });
    notion = r.ok ? 'connected' : 'error';
    notionDetail = r.ok ? '연결 확인됨 · 최종 보고서를 Notion 페이지로 게시(대표 승인 필요)' : `연결 실패 (HTTP ${r.status || '네트워크'})`;
  }
  if (!config.notion.token && hub === 'connected') { notion = 'connected'; notionDetail = '연결 허브(n8n)를 통해 사용 · 실무 스튜디오 결과를 콘텐츠 캘린더에 기록 (NOAH)'; }
  list.push({ id: 'notion', name: 'Notion', category: '업무 관리', status: notion, detail: notionDetail, usedBy: ['NOAH'], approvalRequired: true, docs: 'https://developers.notion.com', env: ['NOTION_TOKEN', 'NOTION_PARENT_PAGE_ID'] });
  list.push({ id: 'gsheets', name: 'Google Sheets', category: '업무 관리', ...viaHub('작업대장에 한 줄 추가 (NOAH)'), usedBy: ['NOAH'], approvalRequired: true, docs: 'https://developers.google.com/workspace', env: ['HUB_URL', 'HUB_SECRET'] });
  list.push({ id: 'gmail', name: 'Gmail (초안만)', category: '업무 관리', ...viaHub('초안 만들기 — 발송은 하지 않음 (NOAH)'), usedBy: ['NOAH'], approvalRequired: true, docs: 'https://developers.google.com/workspace', env: ['HUB_URL', 'HUB_SECRET'] });
  for (const [id, name] of [['gcal', 'Google Calendar'], ['gdrive', 'Google Drive']] as const) {
    list.push({ id, name, category: '업무 관리', status: 'manual', detail: 'OAuth 설정이 필요한 서비스 — v0.1에서는 NOAH가 초안을 만들고 대표가 직접 처리(수동 모드). Claude 앱의 커넥터/MCP로 연결 가능.', usedBy: ['NOAH'], approvalRequired: true, docs: 'https://developers.google.com/workspace', env: [] });
  }
  // content
  list.push({ id: 'higgsfield', name: 'Higgsfield (영상 생성)', category: '콘텐츠 제작', ...viaHub(`실무 스튜디오 영상 제작 · 1회 한도 ${config.studio.maxVideoCredits} 크레딧 (PIXEL)`), usedBy: ['PIXEL'], approvalRequired: true, docs: 'https://higgsfield.ai', env: ['HUB_URL', 'HUB_SECRET', 'STUDIO_MAX_VIDEO_CREDITS'] });
  list.push({ id: 'vrew', name: 'Vrew', category: '콘텐츠 제작', status: 'manual', detail: '공개 API 미확인 — PIXEL의 쇼츠 대본을 Vrew에서 수동 편집.', usedBy: ['PIXEL'], approvalRequired: false, docs: 'https://vrew.ai', env: [] });
  list.push({ id: 'suno', name: 'Suno', category: '콘텐츠 제작', status: 'manual', detail: '공개 API 없음 — 실무 스튜디오가 가사·프롬프트를 만들고, 곡은 대표가 Suno에서 직접 만든 뒤 링크를 앱에 넣습니다(수동 단계).', usedBy: ['PIXEL'], approvalRequired: false, docs: 'https://suno.com', env: [] });

  cache.at = Date.now();
  cache.list = list;
  return list;
}

/** External actions — ALWAYS called only after an approved CEO approval. */
export async function executeExternalAction(kind: string, payload: Record<string, unknown>, approvedBy: string) {
  if (kind === 'n8n_create_workflow') {
    if (!config.n8n.baseUrl || !config.n8n.apiKey) throw new Error('n8n이 설정되지 않았습니다.');
    const wf = payload.workflow as Record<string, unknown>;
    const body = { name: String(wf.name ?? 'AI Digital Office workflow'), nodes: wf.nodes ?? [], connections: wf.connections ?? {}, settings: wf.settings ?? {} };
    const r = await fetch(`${config.n8n.baseUrl.replace(/\/$/, '')}/api/v1/workflows`, { method: 'POST', headers: { 'X-N8N-API-KEY': config.n8n.apiKey, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const text = await r.text();
    audit('CODE', 'n8n.create_workflow', body.name, `HTTP ${r.status}`, approvedBy);
    if (!r.ok) throw new Error(`n8n 오류 HTTP ${r.status}: ${text.slice(0, 200)}`);
    return { ok: true, response: JSON.parse(text) };
  }
  if (kind === 'notion_publish') {
    if (!config.notion.token || !config.notion.parentPageId) throw new Error('Notion이 설정되지 않았습니다.');
    const content = String(payload.content ?? '').slice(0, 1900);
    const r = await fetch('https://api.notion.com/v1/pages', {
      method: 'POST',
      headers: { authorization: `Bearer ${config.notion.token}`, 'Notion-Version': '2022-06-28', 'content-type': 'application/json' },
      body: JSON.stringify({ parent: { page_id: config.notion.parentPageId }, properties: { title: { title: [{ text: { content: String(payload.title ?? 'AI Digital Office 보고서') } }] } }, children: [{ object: 'block', type: 'paragraph', paragraph: { rich_text: [{ type: 'text', text: { content } }] } }] }),
    });
    audit('NOAH', 'notion.publish', String(payload.title), `HTTP ${r.status}`, approvedBy);
    if (!r.ok) throw new Error(`Notion 오류 HTTP ${r.status}`);
    return { ok: true };
  }
  if (kind === 'webhook_post') {
    if (!config.webhookUrl) throw new Error('Webhook URL이 설정되지 않았습니다.');
    const r = await fetch(config.webhookUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload.body ?? {}) });
    audit('CODE', 'webhook.post', new URL(config.webhookUrl).host, `HTTP ${r.status}`, approvedBy);
    if (!r.ok) throw new Error(`Webhook 오류 HTTP ${r.status}`);
    return { ok: true };
  }
  throw new Error(`알 수 없는 외부 작업: ${kind}`);
}
