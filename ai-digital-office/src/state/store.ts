import { create } from 'zustand';
import type { AgentId, AgentVisualStatus, ApprovalRequest, OfficeEvent, RunMode, SdailPhase } from '../../shared/types';
import { AGENT_IDS } from '../../shared/types';
import { AGENTS, LOCATION_LABEL_KO, TOOL_LABEL_KO, agentNames } from '../../shared/agents';
import { EVENT_EDU } from '../../shared/education';

export type CameraMode = 'overview' | 'free' | 'follow' | 'closeup' | 'meeting' | 'ceo_office' | 'ceo_fp' | 'ceo_follow' | 'cinematic';
export type Tab = 'monitor' | 'command' | 'studio' | 'projects' | 'staff' | 'meeting' | 'knowledge' | 'tools' | 'skills' | 'artifacts' | 'costs' | 'lecture' | 'settings';

export interface AgentLive {
  status: AgentVisualStatus;
  task: string;
  tool: string | null;
  location: string;
  taskStartedAt: string | null;
  collaborators: AgentId[];
  log: { t: string; text: string; type: string }[];
  tokensIn: number;
  tokensOut: number;
  cost: number;
  model: string | null;
  lastResult: string | null;
}

export interface ArtifactItem {
  id: string;
  run_id: string;
  agent_id: AgentId;
  title: string;
  content?: string;
  version: number;
  mode: RunMode;
  created_at: string;
}

export interface MeetingState {
  active: boolean;
  agenda: string;
  participants: AgentId[];
  lines: { agent: string; text: string }[];
  decisions: string[];
}

export interface RunState {
  id: string;
  mode: RunMode;
  title: string;
  instruction: string;
  status: string;
  startedAt: string;
  replayOf?: { date: string; title: string; cost: number; mock: boolean } | null;
  progress: { done: number; total: number } | null;
  plan: { goal: string; subtasks: { id: string; agent: AgentId; title: string; depends_on: string[] }[] } | null;
}

function freshAgents(): Record<AgentId, AgentLive> {
  const o = {} as Record<AgentId, AgentLive>;
  for (const id of AGENT_IDS) o[id] = { status: 'idle', task: '', tool: null, location: LOCATION_LABEL_KO[AGENTS[id].desk], taskStartedAt: null, collaborators: [], log: [], tokensIn: 0, tokensOut: 0, cost: 0, model: null, lastResult: null };
  return o;
}

interface Store {
  tab: Tab;
  run: RunState | null;
  agents: Record<AgentId, AgentLive>;
  events: OfficeEvent[];
  artifacts: ArtifactItem[];
  approvals: ApprovalRequest[];
  meeting: MeetingState;
  selected: AgentId | null;
  cameraMode: CameraMode;
  autoCamera: boolean;
  eduMode: boolean;
  voice: boolean;
  /** show speech bubbles (and the dotted talk line) between employees */
  bubbles: boolean;
  /** 대표 산책: the 대표 avatar walks around and chats with staff when nothing needs them at the desk (display only) */
  ceoStroll: boolean;
  serverOnline: boolean;
  /** online mode: the server requires a login; `user` is who is logged in (null on a local PC without login) */
  authRequired: boolean;
  user: { name: string; role: 'admin' | 'member' } | null;
  liveAvailable: boolean;
  /** the server talks to a non-Anthropic (test/mock) endpoint — LIVE output is then NOT real Claude output */
  endpointIsMock: boolean;
  liveModels: { heavy: string; standard: string } | null;
  speed: number;
  paused: boolean;
  concept: { key: string; sdail: SdailPhase; at: number } | null;
  sdailDone: SdailPhase[];
  totals: { input: number; output: number; cost: number; calls: number; cached: number };
  overlay: 'intro' | 'outro' | null;
  quality: 'high' | 'low';
  modelKinds: Record<AgentId, 'proxy' | 'glb'>;
  /** display names of the AI employees (the CEO can rename them; IDs never change) */
  names: Record<AgentId, string>;
  toast: string | null;
  openArtifact: string | null;
  set: (p: Partial<Store>) => void;
  reset: () => void;
  apply: (e: OfficeEvent) => void;
  addArtifact: (a: ArtifactItem) => void;
}

const WORK_STATUS: Partial<Record<OfficeEvent['event_type'], AgentVisualStatus>> = {
  TASK_RECEIVED: 'working',
  PLANNING_STARTED: 'working',
  PLAN_CREATED: 'working',
  TASK_ASSIGNED: 'collaborating',
  RESEARCH_STARTED: 'working',
  DOCUMENT_WRITING: 'working',
  DEVELOPMENT_STARTED: 'working',
  CONTENT_GENERATION_STARTED: 'working',
  TOOL_CALL_STARTED: 'working',
  COLLABORATION_REQUESTED: 'collaborating',
  MEETING_STARTED: 'meeting',
  REVIEW_STARTED: 'reviewing',
  REVISION_REQUESTED: 'collaborating',
  INTEGRATION_STARTED: 'working',
  APPROVAL_REQUIRED: 'awaiting_approval',
  SUBTASK_COMPLETED: 'done',
  REVIEW_COMPLETED: 'done',
  TASK_COMPLETED: 'done',
  TASK_FAILED: 'error',
};

export const useStore = create<Store>((set, get) => ({
  tab: 'monitor',
  run: null,
  agents: freshAgents(),
  events: [],
  artifacts: [],
  approvals: [],
  meeting: { active: false, agenda: '', participants: [], lines: [], decisions: [] },
  selected: null,
  cameraMode: 'overview',
  autoCamera: true,
  eduMode: true,
  voice: false,
  bubbles: true,
  ceoStroll: true,
  serverOnline: false,
  authRequired: false,
  user: null,
  liveAvailable: false,
  endpointIsMock: false,
  liveModels: null,
  speed: 1,
  paused: false,
  concept: null,
  sdailDone: [],
  totals: { input: 0, output: 0, cost: 0, calls: 0, cached: 0 },
  overlay: null,
  quality: 'high',
  modelKinds: Object.fromEntries(AGENT_IDS.map((a) => [a, 'proxy'])) as Record<AgentId, 'proxy' | 'glb'>,
  names: agentNames(),
  toast: null,
  openArtifact: null,
  set: (p) => set(p),
  reset: () => set({ agents: freshAgents(), events: [], meeting: { active: false, agenda: '', participants: [], lines: [], decisions: [] }, concept: null, sdailDone: [], totals: { input: 0, output: 0, cost: 0, calls: 0, cached: 0 }, approvals: [] }),
  addArtifact: (a) => set((s) => ({ artifacts: [a, ...s.artifacts.filter((x) => x.id !== a.id)] })),
  apply: (e) => {
    const s = get();
    const agents = { ...s.agents };
    const ts = e.timestamp;
    const touch = (id: AgentId, patch: Partial<AgentLive>, logText?: string) => {
      const cur = agents[id];
      agents[id] = { ...cur, ...patch, log: logText ? [...cur.log, { t: ts, text: logText, type: e.event_type }].slice(-60) : cur.log };
    };
    const actor = AGENT_IDS.includes(e.agent_id as AgentId) ? (e.agent_id as AgentId) : null;
    const st = WORK_STATUS[e.event_type];
    if (actor) {
      const patch: Partial<AgentLive> = {};
      if (st) patch.status = st;
      if (e.target_location) patch.location = LOCATION_LABEL_KO[e.target_location];
      if (['TASK_RECEIVED', 'PLANNING_STARTED', 'RESEARCH_STARTED', 'DOCUMENT_WRITING', 'DEVELOPMENT_STARTED', 'CONTENT_GENERATION_STARTED', 'REVIEW_STARTED', 'INTEGRATION_STARTED', 'COLLABORATION_REQUESTED'].includes(e.event_type)) {
        patch.task = e.current_action;
        patch.taskStartedAt = ts;
        patch.tool = null;
      }
      if (e.event_type === 'TOOL_CALL_STARTED') patch.tool = TOOL_LABEL_KO[e.tool_name ?? ''] ?? e.tool_name;
      if (e.event_type === 'TOOL_CALL_FINISHED') { patch.tool = null; patch.status = 'working'; }
      if (e.event_type === 'SUBTASK_COMPLETED' || e.event_type === 'REVIEW_COMPLETED') { patch.tool = null; patch.lastResult = e.result_reference; }
      if (e.event_type === 'TASK_ASSIGNED' && e.target_agents?.length) patch.collaborators = e.target_agents;
      if (e.event_type === 'COLLABORATION_REQUESTED' && e.target_agents?.length) patch.collaborators = e.target_agents;
      if (e.token_usage) {
        const cur = agents[actor];
        patch.tokensIn = cur.tokensIn + e.token_usage.input_tokens + (e.token_usage.cache_read_input_tokens ?? 0) + (e.token_usage.cache_creation_input_tokens ?? 0);
        patch.tokensOut = cur.tokensOut + e.token_usage.output_tokens;
        patch.cost = cur.cost + (e.cost ?? 0);
        patch.model = e.token_usage.model;
      }
      touch(actor, patch, e.current_action);
    }
    // assignee becomes "working on it" (assigned, not yet started)
    if (e.event_type === 'TASK_ASSIGNED' && e.target_agents) for (const t of e.target_agents) touch(t, { task: `배정됨: ${e.current_action.replace(/^.*에게 /, '')}`, collaborators: actor ? [actor] : [] }, `ATLAS로부터 업무 배정`);
    if (e.event_type === 'REVISION_REQUESTED' && e.target_agents) for (const t of e.target_agents) touch(t, { status: 'collaborating', task: `수정 요청 받음: ${(e.data?.issue as string) ?? ''}` }, '수정 요청 수신');
    if (e.event_type === 'MEETING_STARTED' && e.target_agents) for (const t of e.target_agents) touch(t, { status: 'meeting', location: LOCATION_LABEL_KO.MEETING_ROOM, task: e.current_action, collaborators: e.target_agents.filter((x) => x !== t) });
    if (e.event_type === 'MEETING_ENDED' && e.target_agents) for (const t of e.target_agents) touch(t, { status: 'working', location: LOCATION_LABEL_KO[AGENTS[t].desk] });
    if (e.event_type === 'TASK_COMPLETED' || (e.event_type === 'TASK_FAILED' && e.task_id === e.project_id)) {
      for (const id of AGENT_IDS) if (agents[id].status !== 'error') touch(id, { status: id === actor ? agents[id].status : (agents[id].status === 'idle' ? 'idle' : 'done'), tool: null });
    }
    if (e.event_type === 'AGENT_IDLE' && actor) touch(actor, { status: 'idle', task: '', tool: null });

    // meeting
    let meeting = s.meeting;
    if (e.event_type === 'MEETING_STARTED') meeting = { active: true, agenda: (e.data?.agenda as string) ?? e.current_action, participants: e.target_agents ?? [], lines: [], decisions: [] };
    if (e.event_type === 'AGENT_MESSAGE' && e.data?.channel === 'meeting') meeting = { ...meeting, lines: [...meeting.lines, { agent: String(e.agent_id), text: String(e.data?.text ?? '') }] };
    if (e.event_type === 'MEETING_ENDED') meeting = { ...meeting, active: false, decisions: (e.data?.decisions as string[]) ?? [] };

    // approvals
    let approvals = s.approvals;
    if (e.event_type === 'APPROVAL_REQUIRED') {
      approvals = [...approvals, { id: (e.data?.approval_id as string) ?? e.event_id, run_id: e.project_id, kind: ((e.data?.kind as ApprovalRequest['kind']) ?? 'final_report'), title: (e.data?.title as string) ?? e.current_action, detail: (e.data?.detail as string) ?? '', status: 'pending', created_at: ts }];
    }
    if (e.event_type === 'APPROVAL_RESOLVED') approvals = approvals.map((a) => (a.id === (e.data?.approval_id as string) || (!e.data?.approval_id && a.status === 'pending')) ? { ...a, status: e.data?.approved ? 'approved' : 'rejected' } : a);

    // run
    let run = s.run;
    if (run) {
      run = { ...run };
      if (e.progress !== undefined) run.progress = e.progress ?? null;
      if (e.event_type === 'PLAN_CREATED' && e.data?.plan) run.plan = e.data.plan as RunState['plan'];
      if (e.event_type === 'TASK_COMPLETED') run.status = 'completed';
      if (e.event_type === 'TASK_FAILED' && e.task_id === e.project_id) run.status = 'failed';
      if (e.event_type === 'APPROVAL_REQUIRED') run.status = 'awaiting_approval';
      if (e.event_type === 'APPROVAL_RESOLVED' && run.status === 'awaiting_approval') run.status = 'in_progress';
      if (e.event_type === 'RUN_PAUSED') run.status = 'paused';
      if (e.event_type === 'RUN_RESUMED') run.status = 'in_progress';
    }

    // usage totals (real API usage only)
    const totals = { ...s.totals };
    if (e.token_usage) {
      totals.input += e.token_usage.input_tokens + (e.token_usage.cache_read_input_tokens ?? 0) + (e.token_usage.cache_creation_input_tokens ?? 0);
      totals.output += e.token_usage.output_tokens;
      totals.cost += e.cost ?? 0;
      totals.calls += e.token_usage.cached_result ? 0 : 1;
      totals.cached += e.token_usage.cached_result ? 1 : 0;
    }

    // education
    const edu = EVENT_EDU[e.event_type];
    let concept = s.concept, sdailDone = s.sdailDone;
    if (edu) {
      concept = { key: e.event_type === 'TOOL_CALL_STARTED' && e.tool_name === 'n8n' ? 'mcp' : edu.concept, sdail: edu.sdail, at: Date.now() };
      if (!sdailDone.includes(edu.sdail)) sdailDone = [...sdailDone, edu.sdail];
    }

    set({ agents, events: [...s.events, e].slice(-500), meeting, approvals, run, totals, concept, sdailDone });
  },
}));

/** Subscribe a component to the employees' display names (re-renders when the CEO renames someone). */
export const useNames = () => useStore((s) => s.names);
