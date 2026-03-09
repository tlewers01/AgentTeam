import { randomUUID } from "crypto";
import type {
  Team,
  TeamStatus,
  AgentStatus,
  WarRoomState,
} from "../types.js";
import { FilesystemPoller } from "./filesystem-poller.js";
import type { Settings } from "../config.js";

/**
 * In-memory session storage for teams and their filesystem pollers.
 */
export class SessionManager {
  private teams = new Map<string, Team>();
  private pollers = new Map<string, FilesystemPoller>();

  constructor(private readonly settings: Settings) {}

  createTeam(projectDescription: string, teamName?: string): Team {
    const id = randomUUID();
    const name = teamName || `warroom-${id.slice(0, 8)}`;

    const team: Team = {
      id,
      teamName: name,
      projectDescription: projectDescription,
      lead: {
        sessionId: "",
        status: "idle",
        accumulatedText: "",
      },
      status: "pending",
    };

    this.teams.set(id, team);
    return team;
  }

  getTeam(teamId: string): Team | undefined {
    return this.teams.get(teamId);
  }

  deleteTeam(teamId: string): boolean {
    this.stopPoller(teamId);
    return this.teams.delete(teamId);
  }

  updateTeamStatus(teamId: string, status: TeamStatus): void {
    const team = this.teams.get(teamId);
    if (team) team.status = status;
  }

  updateLeadStatus(teamId: string, status: AgentStatus): void {
    const team = this.teams.get(teamId);
    if (team) team.lead.status = status;
  }

  updateLeadSessionId(teamId: string, sessionId: string): void {
    const team = this.teams.get(teamId);
    if (team) team.lead.sessionId = sessionId;
  }

  appendLeadText(teamId: string, text: string): void {
    const team = this.teams.get(teamId);
    if (team) team.lead.accumulatedText += text;
  }

  // ── Filesystem poller management ──

  startPoller(teamId: string, teamName: string): FilesystemPoller {
    const existing = this.pollers.get(teamId);
    if (existing?.isRunning) return existing;

    const poller = new FilesystemPoller(this.settings, teamName);
    poller.start();
    this.pollers.set(teamId, poller);
    return poller;
  }

  getPoller(teamId: string): FilesystemPoller | undefined {
    return this.pollers.get(teamId);
  }

  getWarRoomState(teamId: string): WarRoomState | undefined {
    const poller = this.pollers.get(teamId);
    return poller?.getCurrentState();
  }

  private stopPoller(teamId: string): void {
    const poller = this.pollers.get(teamId);
    if (poller) {
      poller.stop();
      this.pollers.delete(teamId);
    }
  }

  async stopAllPollers(): Promise<void> {
    for (const [id] of this.pollers) {
      this.stopPoller(id);
    }
  }
}
