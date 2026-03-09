// ── Team models ──

export type TeamStatus = "pending" | "running" | "completed" | "error";
export type AgentStatus = "thinking" | "idle" | "error" | "done";
export type MemberStatus = "spawning" | "active" | "idle";
export type TaskStatus = "pending" | "in_progress" | "completed";

export interface LeadAgent {
  sessionId: string;
  status: AgentStatus;
  accumulatedText: string;
}

export interface Team {
  id: string;
  teamName: string;
  projectDescription: string;
  lead: LeadAgent;
  status: TeamStatus;
}

// ── War Room state (from filesystem poller) ──

export interface WarRoomTask {
  id: string;
  subject: string;
  status: TaskStatus;
  owner?: string;
  blockedBy?: string[];
}

export interface AgentMessage {
  id: string;
  from: string;
  to: string;
  summary: string;
  content: string;
  timestamp: string;
}

export interface TeamMember {
  name: string;
  role: string;
  status: MemberStatus;
  currentTask?: string;
  color?: string;
}

export interface WarRoomState {
  tasks: WarRoomTask[];
  messages: AgentMessage[];
  members: TeamMember[];
  leadAgentId: string;
  teamName: string;
  lastUpdated: string;
}

// ── WebSocket message contract ──

export type WsMessageType =
  | "lead_token"
  | "status"
  | "error"
  | "task_update"
  | "team_message"
  | "member_status"
  | "tool_use"
  | "usage";

export interface WsMessage {
  type: WsMessageType;
  data: Record<string, unknown>;
  timestamp: string;
}

// ── REST request/response ──

export interface CreateTeamRequest {
  project_description: string;
  team_name?: string;
  project_path?: string;
}

export interface CreateTeamResponse {
  id: string;
  team_name: string;
  status: TeamStatus;
  lead_status: AgentStatus;
}

export interface InterventionRequest {
  message: string;
}

// ── SDK stream parsing ──

export type ParsedMessageKind =
  | "text"
  | "tool_use"
  | "result"
  | "status"
  | "error"
  | "usage";

export interface ParsedStreamMessage {
  kind: ParsedMessageKind;
  data: Record<string, unknown>;
}

// ── Team tool names detected in ToolUseBlock ──

export const TEAM_TOOL_NAMES = new Set([
  "TeamCreate",
  "TeamDelete",
  "Agent",
  "Task",
  "SendMessage",
  "TaskCreate",
  "TaskUpdate",
  "TaskList",
  "TaskGet",
]);
