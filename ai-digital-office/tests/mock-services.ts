/**
 * 모의(MOCK) 외부 서비스 — 테스트 전용. 실제 서비스가 아닙니다.
 *
 *   /hub                연결 허브(n8n 웹훅)와 같은 모양: Higgsfield 견적·생성·상태, ChatGPT, 노션, 시트, 지메일 초안
 *   /api/v1/…, /webhook n8n 공개 REST API와 같은 모양: 워크플로 저장·켜기·끄기·삭제, 실행 기록, 웹훅 호출
 *
 * 목적: 키·크레딧·비용 없이 실무 스튜디오의 "승인 전에는 아무것도 호출하지 않는다", 크레딧 상한,
 * 시험용 사본의 뒷정리 같은 배선을 자동으로 확인하는 것. 실제 Higgsfield·n8n·Notion의 동작은 검증하지 않는다.
 */
import http from 'node:http';

export interface ServiceCall { svc: 'hub' | 'n8n'; action: string; body: Record<string, any> }
export interface MockServices {
  url: string; hubUrl: string; n8nUrl: string;
  secret: string; apiKey: string;
  calls: ServiceCall[];
  control: {
    credits: number; balance: number | null;
    /** status polls answered "processing" before "completed" */
    pollsBeforeDone: number;
    videoFails: boolean;
    notionFails: boolean;
    chatFails: boolean;
    /** the next N test executions end with this error */
    execErrors: number; execError: { node: string; message: string };
  };
  /** workflows currently stored in the mock n8n */
  workflows: Map<string, { body: Record<string, any>; active: boolean }>;
  hub(action: string): ServiceCall[];
  n8n(action: string): ServiceCall[];
  close(): Promise<void>;
}

export function startMockServices(): Promise<MockServices> {
  const secret = 'mock-hub-secret-not-real';
  const apiKey = 'mock-n8n-key-not-real';
  const calls: ServiceCall[] = [];
  const control: MockServices['control'] = { credits: 35, balance: 1000, pollsBeforeDone: 1, videoFails: false, notionFails: false, chatFails: false, execErrors: 0, execError: { node: 'Set', message: 'Cannot read properties of undefined (reading \'name\') [mock]' } };
  const workflows: MockServices['workflows'] = new Map();
  const executions = new Map<string, Record<string, any>>();
  const polls = new Map<string, number>();
  let n = 0;

  const server = http.createServer((req, res) => {
    const send = (status: number, obj: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    const url = new URL(req.url ?? '/', 'http://x');
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      let body: Record<string, any> = {};
      try { body = raw ? JSON.parse(raw) : {}; } catch { return send(400, { message: 'bad json (mock)' }); }
      const p = url.pathname;

      // ── 연결 허브
      if (p === '/hub') {
        if (req.headers['x-hub-secret'] !== secret) return send(403, { message: 'Authorization data is wrong! (mock)' });
        const action = String(body.action ?? '');
        calls.push({ svc: 'hub', action, body });
        if (action === 'ping') return send(200, { ok: true, services: ['higgsfield', 'openai', 'notion', 'sheets', 'gmail'] });
        if (action === 'higgsfield_quote') return send(200, { ok: true, credits: control.credits, balance: control.balance });
        if (action === 'higgsfield_generate') {
          if (Number(body.max_credits) < control.credits) return send(200, { ok: false, error: 'max_credits below price (mock)' });
          const id = `job_mock_${++n}`; polls.set(id, 0);
          return send(200, { ok: true, job_id: id });
        }
        if (action === 'higgsfield_status') {
          const k = (polls.get(body.job_id) ?? 0) + 1; polls.set(body.job_id, k);
          if (control.videoFails) return send(200, { ok: true, status: 'failed', error: 'content policy (mock)' });
          return send(200, k > control.pollsBeforeDone ? { ok: true, status: 'completed', url: `https://example.com/mock-video/${body.job_id}.mp4` } : { ok: true, status: 'processing' });
        }
        if (action === 'openai_chat') return control.chatFails ? send(200, { ok: false, error: 'insufficient_quota (mock)' }) : send(200, { ok: true, text: '[Verse 1]\n모의 가사 초안입니다 (실제 ChatGPT 아님)\n[Chorus]\n함께 배우는 AI' });
        if (action === 'notion_page') return control.notionFails ? send(200, { ok: false, error: 'object_not_found (mock)' }) : send(200, { ok: true, url: `https://www.notion.so/mock-page-${++n}` });
        if (action === 'sheets_append') return send(200, { ok: true });
        if (action === 'gmail_draft') return send(200, { ok: true, draft_id: `draft_mock_${++n}` });
        return send(200, { ok: false, error: `unknown action ${action} (mock)` });
      }

      // ── n8n 웹훅 (시험용 사본을 바깥에서 시작)
      if (p.startsWith('/webhook/')) {
        const path = decodeURIComponent(p.slice('/webhook/'.length));
        const hit = [...workflows.entries()].find(([, w]) => w.active && (w.body.nodes as any[]).some((x) => x.type === 'n8n-nodes-base.webhook' && x.parameters?.path === path));
        calls.push({ svc: 'n8n', action: 'webhook', body: { path, input: body, found: !!hit } });
        if (!hit) return send(404, { message: 'The requested webhook is not registered. (mock)' });
        const [id, w] = hit;
        const ran = (w.body.nodes as any[]).filter((x) => !x.disabled).map((x) => String(x.name));
        if (control.execErrors > 0) {
          control.execErrors--;
          executions.set(id, { id: `exec_${++n}`, finished: false, status: 'error', data: { resultData: { runData: Object.fromEntries(ran.slice(0, 1).map((k) => [k, [{}]])), lastNodeExecuted: control.execError.node, error: { message: control.execError.message, node: { name: control.execError.node } } } } });
        } else executions.set(id, { id: `exec_${++n}`, finished: true, status: 'success', data: { resultData: { runData: Object.fromEntries(ran.map((k) => [k, [{}]])), lastNodeExecuted: ran[ran.length - 1] } } });
        return send(200, { message: 'Workflow was started' });
      }

      // ── n8n 공개 REST API
      if (p.startsWith('/api/v1/')) {
        if (req.headers['x-n8n-api-key'] !== apiKey) return send(401, { message: 'unauthorized (mock)' });
        const m = p.match(/^\/api\/v1\/workflows(?:\/([^/]+))?(?:\/(activate|deactivate))?$/);
        if (m) {
          const [, id, verb] = m;
          if (req.method === 'GET' && !id) { calls.push({ svc: 'n8n', action: 'list', body: {} }); return send(200, { data: [] }); }
          if (req.method === 'POST' && !id) {
            const extra = Object.keys(body).filter((k) => !['name', 'nodes', 'connections', 'settings', 'staticData'].includes(k));
            if (extra.length) return send(400, { message: `request/body must NOT have additional properties: ${extra.join(', ')} (mock)` });
            const nid = `wf_mock_${++n}`;
            workflows.set(nid, { body, active: false });
            calls.push({ svc: 'n8n', action: 'create', body: { id: nid, ...body } });
            return send(200, { id: nid, name: body.name, active: false });
          }
          const w = id ? workflows.get(id) : undefined;
          if (!w) return send(404, { message: 'Not Found (mock)' });
          if (req.method === 'PUT') { w.body = body; calls.push({ svc: 'n8n', action: 'update', body: { id, ...body } }); return send(200, { id }); }
          if (req.method === 'DELETE') { workflows.delete(id!); calls.push({ svc: 'n8n', action: 'delete', body: { id, wasActive: w.active } }); return send(200, { id }); }
          if (req.method === 'POST' && verb) { w.active = verb === 'activate'; calls.push({ svc: 'n8n', action: verb, body: { id } }); return send(200, { id, active: w.active }); }
        }
        if (p === '/api/v1/executions' && req.method === 'GET') {
          const id = url.searchParams.get('workflowId') ?? '';
          calls.push({ svc: 'n8n', action: 'executions', body: { id } });
          return send(200, { data: executions.has(id) ? [executions.get(id)] : [] });
        }
      }
      send(404, { message: 'mock: unknown route' });
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port;
      const url = `http://127.0.0.1:${port}`;
      resolve({
        url, hubUrl: `${url}/hub`, n8nUrl: url, secret, apiKey, calls, control, workflows,
        hub: (a) => calls.filter((c) => c.svc === 'hub' && c.action === a),
        n8n: (a) => calls.filter((c) => c.svc === 'n8n' && c.action === a),
        close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }),
      });
    });
  });
}
