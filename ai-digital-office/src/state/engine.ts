import type { OfficeEvent, RunMode } from '../../shared/types';
import { DemoRunner } from '../../shared/demoRunner';
import { SCENARIOS, buildFreeDemo } from '../../shared/scenarios';
import type { World } from '../office3d/world';
import type { Director } from '../office3d/director';
import { useStore } from './store';
import { syncNamesFromServer } from './names';
import { STUDIO_INFO, type StudioJob } from '../../shared/studio';

/**
 * Client-side event hub. Exactly one source drives the office at a time:
 *   LIVE   — events streamed from the backend (real Claude agents)
 *   DEMO   — DemoRunner in the browser (offline, labelled simulation)
 *   REPLAY — stored LIVE events re-played from the database
 */

export const api = async <T = any>(url: string, init?: RequestInit): Promise<T> => {
  const r = await fetch(url, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) } });
  const j = await r.json().catch(() => ({}));
  // online mode: the login expired while the page was open → show the login page again
  if (r.status === 401 && (j as { authRequired?: boolean }).authRequired && url !== '/api/health') location.reload();
  if (!r.ok) throw new Error((j as { error?: string }).error ?? `HTTP ${r.status}`);
  return j as T;
};

class ClientEngine {
  world: World | null = null;
  director: Director | null = null;
  private demo: DemoRunner | null = null;
  private replay: { events: OfficeEvent[]; i: number; timer: ReturnType<typeof setTimeout> | null; paused: boolean } | null = null;
  private es: EventSource | null = null;
  private healthTimer: ReturnType<typeof setInterval> | null = null;

  attach(world: World, director: Director) {
    this.world = world;
    this.director = director;
  }

  dispatch(e: OfficeEvent) {
    useStore.getState().apply(e);
    this.director?.handle(e);
  }

  // ───────────────────────── server connection
  start() {
    this.checkHealth();
    this.healthTimer = setInterval(() => this.checkHealth(), 15000);
    this.connect();
  }

  private async checkHealth() {
    try {
      const h = await api<{ liveAvailable: boolean; endpointIsMock?: boolean; models: { heavy: string; standard: string }; agentNames?: Record<string, string>; authRequired?: boolean; auth?: { required: boolean; user: { name: string; role: 'admin' | 'member' } | null } }>('/api/health');
      // online mode and the login has expired → back to the login page
      if (h.authRequired && !h.auth) { location.reload(); return; }
      useStore.getState().set({ serverOnline: true, liveAvailable: h.liveAvailable, endpointIsMock: !!h.endpointIsMock, liveModels: h.models, authRequired: !!h.auth?.required, user: h.auth?.required ? h.auth.user : null });
      void syncNamesFromServer(h.agentNames);
    } catch {
      useStore.getState().set({ serverOnline: false, liveAvailable: false });
    }
  }

  private connect() {
    try {
      this.es?.close();
      this.es = new EventSource('/api/stream');
      this.es.onmessage = (m) => {
        const e = JSON.parse(m.data) as OfficeEvent;
        const S = useStore.getState();
        if (e.mode !== 'live') return;
        if (!S.run || S.run.id !== e.project_id) {
          // a live run is starting (possibly from another browser tab) → it takes over the office
          this.stopLocalSources();
          this.beginRun({ id: e.project_id, mode: 'live', title: String(e.data?.instruction ?? e.current_action).slice(0, 60), instruction: String(e.data?.instruction ?? '') });
        }
        this.dispatch(e);
        if (e.result_reference) this.fetchArtifactMeta(e.result_reference);
      };
      this.es.onerror = () => { useStore.getState().set({ serverOnline: false }); };
      this.es.onopen = () => { useStore.getState().set({ serverOnline: true }); };
    } catch { /* offline */ }
  }

  private async fetchArtifactMeta(id: string) {
    try {
      const a = await api<any>(`/api/artifacts/${id}`);
      useStore.getState().addArtifact({ id: a.id, run_id: a.run_id, agent_id: a.agent_id, title: a.title, content: a.content, version: a.version, mode: a.mode, created_at: a.created_at });
    } catch { /* ignore */ }
  }

  private beginRun(r: { id: string; mode: RunMode; title: string; instruction: string; replayOf?: { date: string; title: string; cost: number; mock: boolean } }) {
    const S = useStore.getState();
    S.reset();
    S.set({ run: { id: r.id, mode: r.mode, title: r.title, instruction: r.instruction, status: 'in_progress', startedAt: new Date().toISOString(), replayOf: r.replayOf ?? null, progress: null, plan: null }, paused: false });
    this.director?.resetPositions();
    this.syncTimeScale();
    this.liveSpeedSent = null;
    if (r.mode === 'live') this.pushLiveSpeed();
  }

  private stopLocalSources() {
    this.demo?.stop();
    this.demo = null;
    if (this.replay?.timer) clearTimeout(this.replay.timer);
    this.replay = null;
  }

  // ───────────────────────── DEMO
  startDemo(scenarioId: string, freeText?: string) {
    this.stopLocalSources();
    const sc = scenarioId === 'D' ? buildFreeDemo(freeText || '자유 업무 지시') : SCENARIOS.find((s) => s.id === scenarioId)!;
    const runner = new DemoRunner(sc, (e) => this.dispatch(e), (a) => useStore.getState().addArtifact(a), () => {});
    runner.setSpeed(useStore.getState().speed);
    this.demo = runner;
    this.beginRun({ id: runner.runId, mode: 'demo', title: sc.title, instruction: sc.instruction });
    runner.start();
  }

  // ───────────────────────── LIVE
  async startLive(instruction: string, title?: string, scenarioId?: string) {
    this.stopLocalSources();
    const r = await api<{ id: string }>('/api/runs', { method: 'POST', body: JSON.stringify({ instruction, title, scenarioId }) });
    const S = useStore.getState();
    if (!S.run || S.run.id !== r.id) this.beginRun({ id: r.id, mode: 'live', title: title || instruction.slice(0, 60), instruction });
    return r.id;
  }

  /** 실무 스튜디오: the server only RECEIVES the job here — it starts working after the 대표 approves (1차 승인). */
  async startStudio(job: StudioJob) {
    this.stopLocalSources();
    const r = await api<{ id: string }>('/api/studio/runs', { method: 'POST', body: JSON.stringify(job) });
    const S = useStore.getState();
    if (!S.run || S.run.id !== r.id) this.beginRun({ id: r.id, mode: 'live', title: `${STUDIO_INFO[job.type].label} · ${job.title}`.slice(0, 60), instruction: job.brief });
    return r.id;
  }

  // ───────────────────────── REPLAY
  async startReplay(runId: string) {
    this.stopLocalSources();
    const [run, events] = await Promise.all([api<any>(`/api/runs/${runId}`), api<OfficeEvent[]>(`/api/runs/${runId}/events`)]);
    if (!events.length) throw new Error('저장된 이벤트가 없습니다.');
    this.beginRun({ id: `replay_${runId}`, mode: 'replay', title: run.title, instruction: run.instruction, replayOf: { date: run.started_at, title: run.title, cost: run.total_cost, mock: !!run.endpoint_is_mock } });
    this.replay = { events, i: 0, timer: null, paused: false };
    // preload artifacts of that run
    api<any[]>(`/api/artifacts?run=${runId}`).then((list) => list.forEach((a) => this.fetchArtifactMeta(a.id))).catch(() => {});
    this.scheduleReplay();
  }

  private scheduleReplay() {
    const R = this.replay;
    if (!R || R.paused || R.i >= R.events.length) return;
    const prev = R.events[R.i - 1];
    const cur = R.events[R.i];
    const gap = prev ? Math.max(0, Date.parse(cur.timestamp) - Date.parse(prev.timestamp)) : 0;
    const delay = Math.min(gap, 12000) / useStore.getState().speed; // long API waits are compressed (max 12 s)
    R.timer = setTimeout(() => { this.replayStep(); this.scheduleReplay(); }, delay);
  }

  private replayStep() {
    const R = this.replay;
    if (!R || R.i >= R.events.length) return;
    const e = R.events[R.i++];
    this.dispatch({ ...e, mode: 'replay', project_id: `replay_${e.project_id}`, task_id: e.task_id === e.project_id ? `replay_${e.project_id}` : e.task_id, data: { ...(e.data ?? {}), original_timestamp: e.timestamp }, timestamp: new Date().toISOString() });
  }

  // ───────────────────────── controls
  get mode(): RunMode | null { return useStore.getState().run?.mode ?? null; }

  async pause() {
    const m = this.mode;
    if (m === 'demo') this.demo?.pause();
    if (m === 'replay' && this.replay) { this.replay.paused = true; if (this.replay.timer) clearTimeout(this.replay.timer); }
    if (m === 'live') await api(`/api/runs/${useStore.getState().run!.id}/control`, { method: 'POST', body: JSON.stringify({ action: 'pause' }) });
    useStore.getState().set({ paused: true });
  }
  async resume() {
    const m = this.mode;
    if (m === 'demo') this.demo?.resume();
    if (m === 'replay' && this.replay) { this.replay.paused = false; this.scheduleReplay(); }
    if (m === 'live') await api(`/api/runs/${useStore.getState().run!.id}/control`, { method: 'POST', body: JSON.stringify({ action: 'resume' }) });
    useStore.getState().set({ paused: false });
  }
  step() {
    const m = this.mode;
    if (m === 'demo') { this.demo?.step(); useStore.getState().set({ paused: true }); }
    if (m === 'replay' && this.replay) { this.replay.paused = true; if (this.replay.timer) clearTimeout(this.replay.timer); this.replayStep(); useStore.getState().set({ paused: true }); }
  }
  setSpeed(s: number) {
    useStore.getState().set({ speed: s });
    this.demo?.setSpeed(s);
    this.syncTimeScale();
    this.pushLiveSpeed();
  }
  /**
   * Characters move at the chosen speed in every mode (walking is capped at 3×).
   * LIVE: the server also shortens its presentation pauses by the same factor; the real AI calls take as long as they take.
   */
  private syncTimeScale() {
    if (!this.world) return;
    this.world.timeScale = Math.min(3, useStore.getState().speed);
  }
  /** LIVE: tell the server the speed (right after a start if it is not 1×, and whenever it is changed). */
  private pushLiveSpeed() {
    const S = useStore.getState();
    if (!S.run || S.run.mode !== 'live' || ['completed', 'failed'].includes(S.run.status)) return;
    if (S.speed === 1 && this.liveSpeedSent === null) return; // the server starts at 1×
    if (this.liveSpeedSent?.id === S.run.id && this.liveSpeedSent.v === S.speed) return;
    const sent = (this.liveSpeedSent = { id: S.run.id, v: S.speed });
    api(`/api/runs/${sent.id}/control`, { method: 'POST', body: JSON.stringify({ action: 'speed', value: sent.v }) }).catch(() => { if (this.liveSpeedSent === sent) this.liveSpeedSent = null; });
  }
  private liveSpeedSent: { id: string; v: number } | null = null;
  async stop() {
    const m = this.mode;
    if (m === 'live') await api(`/api/runs/${useStore.getState().run!.id}/control`, { method: 'POST', body: JSON.stringify({ action: 'stop' }) });
    this.stopLocalSources();
  }
  reset() {
    this.stopLocalSources();
    const S = useStore.getState();
    S.reset();
    S.set({ run: null, paused: false });
    this.director?.resetPositions();
    this.syncTimeScale();
  }
  async approve(approvalId: string, approved: boolean, comment = '') {
    const m = this.mode;
    if (m === 'demo') { this.demo?.approve(approved, comment); return; }
    if (m === 'live') await api(`/api/approvals/${approvalId}`, { method: 'POST', body: JSON.stringify({ approved, comment }) });
  }
  async directive(agent: string | null, text: string) {
    const run = useStore.getState().run;
    if (run?.mode !== 'live') throw new Error('추가 지시는 LIVE 모드에서만 실제 에이전트에 전달됩니다.');
    await api(`/api/runs/${run.id}/directive`, { method: 'POST', body: JSON.stringify({ agent, text }) });
  }
  get demoWaitingApproval() { return !!this.demo?.isWaitingApproval; }
}

export const engine = new ClientEngine();
if (typeof window !== 'undefined') { (window as unknown as { __engine: ClientEngine }).__engine = engine; (window as unknown as { __store: typeof useStore }).__store = useStore; }
