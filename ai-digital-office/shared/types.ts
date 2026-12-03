// ─────────────────────────────────────────────────────────────
// AI DIGITAL OFFICE — shared types (server + client)
// See EVENT_SCHEMA.md for the full description of every field.
// ─────────────────────────────────────────────────────────────

export type AgentId = 'ATLAS' | 'LUMI' | 'NOAH' | 'CODE' | 'PIXEL' | 'CHECK';
export const AGENT_IDS: AgentId[] = ['ATLAS', 'LUMI', 'NOAH', 'CODE', 'PIXEL', 'CHECK'];

/** Execution mode. Every event carries it so the UI can never confuse them. */
export type RunMode = 'live' | 'demo' | 'replay';

export type EventType =
  | 'TASK_RECEIVED'
  | 'PLANNING_STARTED'
  | 'PLAN_CREATED'
  | 'TASK_ASSIGNED'
  | 'RESEARCH_STARTED'
  | 'DOCUMENT_WRITING'
  | 'DEVELOPMENT_STARTED'
  | 'CONTENT_GENERATION_STARTED'
  | 'TOOL_CALL_STARTED'
  | 'TOOL_CALL_FINISHED'
  | 'COLLABORATION_REQUESTED'
  | 'AGENT_MESSAGE'
  | 'MEETING_STARTED'
  | 'MEETING_ENDED'
  | 'SUBTASK_COMPLETED'
  | 'REVIEW_STARTED'
  | 'REVIEW_COMPLETED'
  | 'REVISION_REQUESTED'
  | 'INTEGRATION_STARTED'
  | 'APPROVAL_REQUIRED'
  | 'APPROVAL_RESOLVED'
  | 'TASK_COMPLETED'
  | 'TASK_FAILED'
  | 'RUN_PAUSED'
  | 'RUN_RESUMED'
  | 'CEO_DIRECTIVE'
  | 'AGENT_IDLE';

export type TaskStatus =
  | 'received'
  | 'planning'
  | 'in_progress'
  | 'waiting'
  | 'review'
  | 'revision'
  | 'awaiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'paused';

/** Named places in the office. The 3D engine resolves them to coordinates. */
export type LocationId =
  | 'CEO_OFFICE'
  | 'DESK_ATLAS'
  | 'DESK_LUMI'
  | 'DESK_NOAH'
  | 'DESK_CODE'
  | 'DESK_PIXEL'
  | 'DESK_CHECK'
  | 'MEETING_ROOM'
  | 'LOUNGE'
  | 'SERVER_ROOM';

export interface OfficeEvent {
  event_id: string;
  project_id: string;
  task_id: string; // run-level or subtask id
  agent_id: AgentId | 'CEO' | 'SYSTEM';
  event_type: EventType;
  timestamp: string; // ISO-8601
  task_status: TaskStatus;
  current_action: string; // human readable (Korean)
  target_location: LocationId | null;
  /** Other agents involved (assignee, meeting participants, review target...) */
  target_agents?: AgentId[];
  tool_name: string | null;
  result_reference: string | null; // artifact id
  token_usage: TokenUsage | null;
  cost: number | null; // USD, computed from published per-token rates
  error_message: string | null;
  mode: RunMode;
  /** Free-form structured payload (message text, plan, verdicts...) */
  data?: Record<string, unknown>;
  /** Progress derived ONLY from completed subtasks; null when not computable */
  progress?: { done: number; total: number } | null;
}

export interface TokenUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  model: string;
  cached_result?: boolean; // served from local result cache (no API call)
}

export type AgentVisualStatus =
  | 'idle'
  | 'working'
  | 'moving'
  | 'collaborating'
  | 'meeting'
  | 'reviewing'
  | 'awaiting_approval'
  | 'done'
  | 'error';

export const STATUS_LABEL_KO: Record<AgentVisualStatus, string> = {
  idle: '대기',
  working: '업무 중',
  moving: '이동 중',
  collaborating: '협업 중',
  meeting: '회의 중',
  reviewing: '검토 중',
  awaiting_approval: '승인 대기',
  done: '완료',
  error: '오류',
};

export interface PlanSubtask {
  id: string;
  agent: AgentId;
  title: string;
  instructions: string;
  depends_on: string[];
  expected_output: string;
  skill_id?: string | null;
}

export interface ProjectPlan {
  goal: string;
  problem_statement: string;
  subtasks: PlanSubtask[];
  needs_meeting: boolean;
  meeting_agenda: string;
  meeting_participants: AgentId[];
}

export interface ArtifactSummary {
  id: string;
  run_id: string;
  agent_id: AgentId;
  title: string;
  kind: string; // markdown | json | report
  created_at: string;
  version: number;
  mode: RunMode;
}

export interface RunSummary {
  id: string;
  title: string;
  instruction: string;
  mode: RunMode;
  status: TaskStatus;
  started_at: string;
  finished_at: string | null;
  total_cost: number;
  input_tokens: number;
  output_tokens: number;
  endpoint_is_mock: boolean;
  scenario_id: string | null;
}

/**
 * What the 대표 is asked to decide.
 * studio_start  — 실무 스튜디오: nothing (no AI call, no external call) happens before this is approved
 * studio_action — 실무 스튜디오: a paid or external step (video credits, saving/running in n8n, writing to Notion…)
 * studio_input  — 실무 스튜디오: the 대표 does a manual step outside (Suno) and hands the result (a link) back
 */
export type ApprovalKind = 'final_report' | 'budget' | 'external_action' | 'studio_start' | 'studio_action' | 'studio_input';

export interface ApprovalRequest {
  id: string;
  run_id: string;
  kind: ApprovalKind;
  title: string;
  detail: string;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
}

/** SDAIL — Structure / Design / Act / Integrate / Lead */
export type SdailPhase = 'S' | 'D' | 'A' | 'I' | 'L';
