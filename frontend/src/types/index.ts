/** Status of the lead agent */
export type AgentStatus = 'thinking' | 'idle' | 'error' | 'done';

/** Status of a team member */
export type MemberStatus = 'spawning' | 'active' | 'idle';

/** Status of a task on the board */
export type TaskStatus = 'pending' | 'in_progress' | 'completed';

/** WebSocket message types sent from server to client (War Room) */
export type WsMessageType =
  | 'lead_token'
  | 'status'
  | 'error'
  | 'task_update'
  | 'team_message'
  | 'member_status'
  | 'tool_use'
  | 'usage';

/** Team status from the backend */
export type TeamStatus = 'pending' | 'running' | 'completed' | 'error';

/** Team session returned from the backend */
export interface Team {
  id: string;
  status: TeamStatus;
}

/** Request body for POST /api/teams (War Room: project description) */
export interface CreateTeamRequest {
  project_description: string;
}

/** Request body for POST /api/teams/:teamId/intervene */
export interface InterventionRequest {
  message: string;
}

/** A task on the War Room task board */
export interface WarRoomTask {
  id: string;
  subject: string;
  status: TaskStatus;
  owner?: string;
  blockedBy?: string[];
  description?: string;
}

/** An inter-agent message in the War Room feed */
export interface AgentMessage {
  id: string;
  from: string;
  to: string;
  summary: string;
  content: string;
  timestamp: string;
}

/** A team member shown in the members bar */
export interface TeamMember {
  name: string;
  role: string;
  status: MemberStatus;
  currentTask?: string;
  color: string;
}

/** Full War Room state returned by the REST polling endpoint */
export interface WarRoomState {
  tasks: WarRoomTask[];
  messages: AgentMessage[];
  members: TeamMember[];
}

/** Token data payload in a lead_token WebSocket message */
export interface TokenData {
  text: string;
}

/** Status data payload in a status WebSocket message */
export interface StatusData {
  status: AgentStatus;
}

/** Error data payload in an error WebSocket message */
export interface ErrorData {
  message: string;
}

/** Task update data payload in a task_update WebSocket message */
export interface TaskUpdateData {
  id: string;
  subject: string;
  status: TaskStatus;
  owner?: string;
}

/** Team message data payload in a team_message WebSocket message */
export interface TeamMessageData {
  from: string;
  to: string;
  summary: string;
}

/** Member status data payload in a member_status WebSocket message */
export interface MemberStatusData {
  name: string;
  status: MemberStatus;
}

/** Tool use data payload in a tool_use WebSocket message */
export interface ToolUseData {
  name: string;
  input: Record<string, unknown>;
}

/** Usage data payload in a usage WebSocket message */
export interface UsageData {
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
  isFinal?: boolean;
}

/** Union of all possible WebSocket message data payloads */
export type WsMessageData =
  | TokenData
  | StatusData
  | ErrorData
  | TaskUpdateData
  | TeamMessageData
  | MemberStatusData
  | ToolUseData
  | UsageData;

/** Server-to-client WebSocket message envelope (War Room) */
export interface WsMessage {
  type: WsMessageType;
  data: WsMessageData;
  timestamp: string;
}

/** Cumulative token usage state */
export interface TokenUsageState {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

/** Per-agent accumulated stream state managed on the frontend */
export interface LeadStreamState {
  tokens: string;
  status: AgentStatus;
  error: string | null;
  usage: TokenUsageState;
}
