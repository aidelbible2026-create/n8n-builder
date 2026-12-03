/**
 * 모의(MOCK) Claude 서버 — 테스트 전용.
 *
 * Anthropic Messages API와 같은 모양(/v1/messages, /v1/models)의 응답을 돌려주는
 * 로컬 HTTP 서버입니다. 실제 AI가 아니며, 응답 본문에는 항상 "[모의 응답]" 표시가 붙습니다.
 * 목적: API 키와 비용 없이 LIVE 파이프라인(계획→배정→회의→실행→검증→수정→통합→승인)의
 * 배선·이벤트·오류 처리·재시도·캐시를 자동 검증하는 것.
 *
 * 앱 서버는 ANTHROPIC_BASE_URL이 api.anthropic.com이 아니면 모든 기록에
 * endpoint_is_mock=1을 남기고 화면에 "모의 엔드포인트"라고 표시합니다.
 *
 *   npm run mock-claude            # 127.0.0.1:8799
 *   ANTHROPIC_BASE_URL=http://127.0.0.1:8799 ANTHROPIC_API_KEY=mock-not-a-real-key npm start
 */
import http from 'node:http';
import { pathToFileURL } from 'node:url';

export interface MockRequestLog { path: string; model: string; hasSchema: boolean; webSearch: boolean; system: string; user: string; betas: string; apiKeyHeader: string; body: Record<string, unknown> }

export interface MockControl {
  /** fail the next N /v1/messages calls with this HTTP status */
  failNext: number;
  failStatus: number;
  /** every call fails with 401 */
  authFail: boolean;
  /** number of results CHECK should mark as "revise" (first N reviewed items) */
  reviseCount: number;
  /** plan requests a meeting */
  meeting: boolean;
  /** artificial latency per call (ms) */
  latencyMs: number;
  /** reject requests that carry the `fallbacks` field with HTTP 400 (to test graceful degradation) */
  rejectFallbacks: boolean;
}

export interface MockServer { url: string; port: number; requests: MockRequestLog[]; control: MockControl; close(): Promise<void> }

const TAG = '[모의 응답 · 실제 AI 아님]';
const toks = (s: string) => Math.max(1, Math.round(s.length / 2.5));

function planJson(user: string) {
  const want = (k: string) => user.includes(k);
  const subtasks = [
    { id: 'S1', agent: 'LUMI', title: '자료 조사 및 근거 정리', instructions: '주제와 관련된 핵심 자료를 조사하고 출처와 함께 정리한다.', depends_on: [], expected_output: '조사 보고서(출처 포함)', skill_id: '' },
    { id: 'S2', agent: 'NOAH', title: '운영 문서 초안 작성', instructions: 'S1 결과를 바탕으로 문서 초안을 작성한다.', depends_on: ['S1'], expected_output: '문서 초안', skill_id: '' },
    { id: 'S3', agent: 'CODE', title: 'n8n 자동화 워크플로 설계', instructions: '업무 자동화 워크플로를 n8n JSON으로 설계한다.', depends_on: [], expected_output: 'n8n 워크플로 JSON', skill_id: '' },
    { id: 'S4', agent: 'PIXEL', title: '강의 슬라이드 구성안', instructions: 'S1 결과를 바탕으로 슬라이드 구성안을 만든다.', depends_on: ['S1'], expected_output: '슬라이드 구성안', skill_id: '' },
  ];
  return {
    goal: `${TAG} 대표 지시를 4개 하위 업무로 수행한다`,
    problem_statement: `${TAG} 지시의 결과물을 조사·문서·자동화·콘텐츠로 나누어 병렬 처리하고 품질 검증 후 통합한다.`,
    subtasks: want('__ONE__') ? subtasks.slice(0, 1) : subtasks,
    needs_meeting: true,
    meeting_agenda: '역할 분담과 결과물 형식 합의',
    meeting_participants: ['ATLAS', 'LUMI', 'NOAH'],
  };
}

function workText(system: string, user: string) {
  const title = (user.match(/\[당신의 업무: ([^\]]+)\]/) ?? [])[1] ?? '업무';
  const revising = user.includes('[CHECK의 수정 요청]');
  let body = `# ${title}${revising ? ' (수정본)' : ''}\n\n> ${TAG} — 배선 검증용 자리표시 텍스트입니다.\n\n## 핵심 내용\n- 항목 1: 모의 서버가 생성한 예시 문장입니다.\n- 항목 2: 실제 LIVE 모드에서는 Claude가 작성한 결과물이 들어갑니다.\n- 항목 3: 선행 결과물 전달 여부: ${user.includes('[선행 업무 결과물') ? '전달받음' : '없음'}\n`;
  if (revising) body += `\n## 수정 반영\n- CHECK의 수정 요청을 반영했습니다(모의).\n`;
  if (/CODE|기술팀장/.test(system) && /n8n|워크플로/.test(user)) {
    body += '\n## n8n 워크플로\n```json\n' + JSON.stringify({ name: '모의 워크플로', nodes: [{ id: '1', name: 'Manual Trigger', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [0, 0], parameters: {} }, { id: '2', name: 'Set', type: 'n8n-nodes-base.set', typeVersion: 3, position: [220, 0], parameters: {} }], connections: { 'Manual Trigger': { main: [[{ node: 'Set', type: 'main', index: 0 }]] } } }, null, 2) + '\n```\n';
  }
  return body;
}

function reviewJson(user: string, reviseCount: number) {
  const ids = [...user.matchAll(/^## \[([A-Za-z0-9_-]+)\]/gm)].map((m) => m[1]);
  return {
    overall_comment: `${TAG} 결과물 ${ids.length}건을 검토했습니다.`,
    items: ids.map((id, i) => i < reviseCount
      ? { subtask_id: id, verdict: 'revise', issues: ['출처 표기가 부족함(모의 지적)'], fix_request: '각 주장에 출처를 명시해 주세요(모의 수정 요청).' }
      : { subtask_id: id, verdict: 'pass', issues: [], fix_request: '' }),
  };
}

export function startMockClaude(port = 0): Promise<MockServer> {
  const requests: MockRequestLog[] = [];
  const control: MockControl = { failNext: 0, failStatus: 529, authFail: false, reviseCount: 1, meeting: true, latencyMs: 15, rejectFallbacks: false };
  let n = 0;
  const server = http.createServer((req, res) => {
    const send = (status: number, obj: unknown, headers: Record<string, string> = {}) => { res.writeHead(status, { 'content-type': 'application/json', 'request-id': `req_mock_${n}`, ...headers }); res.end(JSON.stringify(obj)); };
    const url = new URL(req.url ?? '/', 'http://x');
    if (req.method === 'GET' && url.pathname === '/v1/models') {
      if (control.authFail) return send(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key (mock)' } });
      return send(200, { data: [{ type: 'model', id: 'mock-model', display_name: 'Mock (not a real model)', created_at: '2026-01-01T00:00:00Z' }], has_more: false, first_id: 'mock-model', last_id: 'mock-model' });
    }
    if (req.method !== 'POST' || url.pathname !== '/v1/messages') return send(404, { type: 'error', error: { type: 'not_found_error', message: 'mock: unknown route' } });
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      n++;
      let body: Record<string, unknown> = {};
      try { body = JSON.parse(raw); } catch { return send(400, { type: 'error', error: { type: 'invalid_request_error', message: 'mock: bad json' } }); }
      const system = typeof body.system === 'string' ? body.system : JSON.stringify(body.system ?? '');
      const msgs = (body.messages as { content: unknown }[]) ?? [];
      const user = msgs.map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n');
      const oc = (body.output_config as { format?: { schema?: { required?: string[] } } } | undefined) ?? {};
      const required = oc.format?.schema?.required ?? [];
      const tools = (body.tools as { type?: string }[] | undefined) ?? [];
      const webSearch = tools.some((t) => String(t.type).startsWith('web_search'));
      requests.push({ path: req.url ?? '', model: String(body.model), hasSchema: !!oc.format, webSearch, system, user, betas: String(req.headers['anthropic-beta'] ?? ''), apiKeyHeader: String(req.headers['x-api-key'] ?? String(req.headers.authorization ?? '').replace(/^Bearer /, '')), body });

      if (control.authFail) return send(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key (mock)' } });
      if (control.rejectFallbacks && body.fallbacks !== undefined) return send(400, { type: 'error', error: { type: 'invalid_request_error', message: 'fallbacks: Extra inputs are not permitted (mock)' } });
      if (control.failNext > 0) { control.failNext--; return send(control.failStatus, { type: 'error', error: { type: control.failStatus === 429 ? 'rate_limit_error' : 'overloaded_error', message: 'mock transient failure' } }, { 'retry-after': '0' }); }

      let text: string;
      if (required.includes('subtasks')) { const p = planJson(user); p.needs_meeting = control.meeting; text = JSON.stringify(p); }
      else if (required.includes('items')) text = JSON.stringify(reviewJson(user, control.reviseCount));
      // 실무 스튜디오 (server/studio.ts)
      else if (required.includes('prompt_en')) text = JSON.stringify({ title: '모의 영상 제목', concept: `${TAG} 강의실에 아침 햇살이 드는 한 장면.`, prompt_en: `A bright university classroom at sunrise, slow dolly-in, warm light (mock prompt${user.includes('[대표 수정 요청') ? ', revised' : ''})`, caption_ko: '모의 게시 문구입니다.', hashtags: ['#AI', '#모의'] });
      else if (required.includes('lyrics')) text = JSON.stringify({ title: '모의 노래 제목', style: 'K-pop ballad, 80 BPM, piano, warm female vocal (mock)', exclude: 'metal, screaming', lyrics: `[Verse 1]\n${user.includes('ChatGPT가 쓴 가사 초안') ? '초안을 다듬은' : '처음부터 쓴'} 모의 가사 (실제 AI 아님)\n[Chorus]\n함께 배우는 AI`, notes: `${TAG} 운율을 맞췄습니다.` });
      else if (required.includes('decisions')) text = JSON.stringify({ decisions: [`${TAG} 결과물은 Markdown으로 통일`, '출처를 반드시 표기'], followups: ['각자 초안 작성 후 CHECK 검증'] });
      else if (user.includes('[회의 안건]')) text = `${TAG} 제 관점에서는 결과물 형식을 먼저 맞추는 것이 좋겠습니다. 근거와 출처를 함께 정리하겠습니다.`;
      else if (user.includes('최종 보고서를 작성하라')) text = `# 최종 보고서\n\n> ${TAG}\n\n## 요약\n- 하위 업무 결과물을 통합했습니다(모의).${user.includes('[대표 반려 의견') ? '\n- 대표 반려 의견을 반영했습니다(모의).' : ''}\n\n## 결과물 목록\n- 직원별 결과물은 결과물 보관함을 참고하세요.\n\n## 품질 검증 결과\n- CHECK 검증 완료(모의).\n\n## 대표 결정이 필요한 사항\n- 없음\n\n## 다음 단계\n- 승인 후 보관`;
      else text = workText(system, user);

      const content: Record<string, unknown>[] = [];
      let webReq = 0;
      if (webSearch) {
        webReq = 1;
        content.push({ type: 'server_tool_use', id: 'srvtoolu_mock1', name: 'web_search', input: { query: '모의 검색어 (mock query)' } });
        content.push({ type: 'web_search_tool_result', tool_use_id: 'srvtoolu_mock1', content: [{ type: 'web_search_result', url: 'https://example.com/mock', title: 'Mock result (not a real source)', encrypted_content: 'x', page_age: null }] });
      }
      content.push({ type: 'text', text });
      const message = {
        id: `msg_mock_${n}`, type: 'message', role: 'assistant', model: String(body.model), content,
        stop_reason: 'end_turn', stop_sequence: null,
        usage: { input_tokens: toks(system) + toks(user), output_tokens: toks(text), cache_creation_input_tokens: 0, cache_read_input_tokens: 0, server_tool_use: { web_search_requests: webReq } },
      };
      setTimeout(() => send(200, message), control.latencyMs);
    });
  });
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const p = (server.address() as { port: number }).port;
      resolve({ url: `http://127.0.0.1:${p}`, port: p, requests, control, close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }) });
    });
  });
}

// CLI: `npm run mock-claude`
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const port = Number(process.env.MOCK_CLAUDE_PORT ?? 8799);
  startMockClaude(port).then((m) => console.log(`[mock-claude] ${m.url} — 테스트용 모의 서버입니다. 실제 Claude가 아닙니다.`));
}
