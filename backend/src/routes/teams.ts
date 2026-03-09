import type { FastifyInstance } from "fastify";
import type { SessionManager } from "../services/session-manager.js";
import type { AgentOrchestrator } from "../services/orchestrator.js";
import type {
  CreateTeamRequest,
  CreateTeamResponse,
  InterventionRequest,
} from "../types.js";

interface TeamsDeps {
  sessionManager: SessionManager;
  orchestrator: AgentOrchestrator;
}

export async function teamsRoutes(
  app: FastifyInstance,
  { sessionManager, orchestrator }: TeamsDeps,
): Promise<void> {
  /**
   * POST /api/teams — Create a team and launch the lead agent.
   */
  app.post<{ Body: CreateTeamRequest }>("/", async (request, reply) => {
    const { project_description, team_name, project_path } = request.body;

    if (!project_description) {
      return reply.status(400).send({ error: "project_description is required" });
    }

    const team = sessionManager.createTeam(project_description, team_name);
    sessionManager.updateTeamStatus(team.id, "running");
    sessionManager.updateLeadStatus(team.id, "thinking");

    // Start filesystem poller
    sessionManager.startPoller(team.id, team.teamName);

    // Launch lead agent (async — returns immediately)
    // If project_path is provided, AST index is built and injected into system prompt
    orchestrator
      .runTeam(team.id, project_description, team.teamName, undefined, project_path)
      .then(() => {
        const sid = orchestrator.getSessionId(team.id);
        if (sid) sessionManager.updateLeadSessionId(team.id, sid);
      })
      .catch((err: Error) => {
        console.error(`[teams] Failed to launch lead for ${team.id}:`, err);
        sessionManager.updateTeamStatus(team.id, "error");
        sessionManager.updateLeadStatus(team.id, "error");
      });

    const response: CreateTeamResponse = {
      id: team.id,
      team_name: team.teamName,
      status: team.status,
      lead_status: team.lead.status,
    };
    return reply.status(201).send(response);
  });

  /**
   * GET /api/teams/:teamId — Get team status.
   */
  app.get<{ Params: { teamId: string } }>("/:teamId", async (request, reply) => {
    const team = sessionManager.getTeam(request.params.teamId);
    if (!team) {
      return reply.status(404).send({ error: "Team not found" });
    }
    return { id: team.id, status: team.status };
  });

  /**
   * GET /api/teams/:teamId/warroom — Get authoritative war room state.
   */
  app.get<{ Params: { teamId: string } }>(
    "/:teamId/warroom",
    async (request, reply) => {
      const team = sessionManager.getTeam(request.params.teamId);
      if (!team) {
        return reply.status(404).send({ error: "Team not found" });
      }

      const state = sessionManager.getWarRoomState(request.params.teamId);
      if (!state) {
        return {
          tasks: [],
          messages: [],
          members: [],
          leadAgentId: "",
          teamName: team.teamName,
          lastUpdated: new Date().toISOString(),
        };
      }

      return state;
    },
  );

  /**
   * POST /api/teams/:teamId/intervene — Send intervention to lead agent.
   */
  app.post<{
    Params: { teamId: string };
    Body: InterventionRequest;
  }>("/:teamId/intervene", async (request, reply) => {
    const team = sessionManager.getTeam(request.params.teamId);
    if (!team) {
      return reply.status(404).send({ error: "Team not found" });
    }

    const { message } = request.body;
    if (!message) {
      return reply.status(400).send({ error: "message is required" });
    }

    try {
      await orchestrator.intervene(request.params.teamId, message);
      return { status: "intervention_sent" };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return reply.status(500).send({ error: msg });
    }
  });

  /**
   * DELETE /api/teams/:teamId — Stop and delete a team.
   */
  app.delete<{ Params: { teamId: string } }>(
    "/:teamId",
    async (request, reply) => {
      const team = sessionManager.getTeam(request.params.teamId);
      if (!team) {
        return reply.status(404).send({ error: "Team not found" });
      }

      await orchestrator.stopTeam(request.params.teamId);
      sessionManager.deleteTeam(request.params.teamId);
      return reply.status(204).send();
    },
  );
}
