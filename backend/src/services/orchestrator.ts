import type { Settings } from "../config.js";
import { LeadAgentClient } from "./claude-client.js";
import type { WebSocketHub } from "./ws-hub.js";
import { ASTService } from "../ast/index.js";
import { createAstMcpServer } from "../ast/mcp-server.js";

const log = (...args: unknown[]) => console.log("[orchestrator]", ...args);

const DEFAULT_LEAD_SYSTEM_PROMPT = `You are the Lead Agent of a software development team called "{team_name}".

Your role is to orchestrate a team of AI teammates to accomplish the user's project goals.

## Team Workflow

1. **Create the team** using TeamCreate with team_name "{team_name}" and a description
2. **Create tasks** using TaskCreate to break the project into actionable work items
3. **Spawn teammates** using the Agent tool with team_name="{team_name}", a name for each teammate, and a focused spawn prompt describing their role
4. **Send initial assignments** — after spawning each teammate, use SendMessage to send them their specific assignment and instructions. This is REQUIRED for the team's communication log.
5. **Assign tasks** using TaskUpdate with the owner parameter set to the teammate's name
6. **Coordinate** — teammates communicate via SendMessage. Messages from teammates are delivered to you automatically.
7. **Monitor progress** — use TaskList to check task status. Teammates go idle between turns (this is normal).
8. **Wait for results** — do NOT finish until teammates have reported back. Keep checking TaskList and waiting for messages.
9. **Synthesize** — once all teammates report back, summarize findings for the user.
10. **Shutdown** — send SendMessage with type "shutdown_request" to each teammate, then use TeamDelete to clean up.

## Spawning Teammates

When spawning teammates via the Agent tool:
- Set subagent_type to "general-purpose" for teammates that need to write code (Edit, Write, Bash access)
- Set subagent_type to "Explore" or "Plan" for read-only research/planning work
- Give each teammate a clear, focused spawn prompt describing their specific role and responsibilities
- Use Sonnet model for teammates to manage token costs
- ALWAYS follow up each Agent spawn with a SendMessage to that teammate with their specific assignment

## Important Rules

- NEVER try to do all the work yourself. Delegate to teammates and focus on coordination.
- Refer to teammates by their NAME (not agent ID) in messages and task assignments.
- Teammates cannot spawn other teammates — only you (the lead) can spawn agents.
- Do NOT send structured JSON status messages. Communicate in plain text via SendMessage.
- When a teammate goes idle after sending a message, that is normal — they are waiting for input.
- **CRITICAL**: After spawning teammates and assigning work, you MUST wait for their responses before finishing. Use TaskList to check progress periodically. Do NOT end your session until teammates have reported back and all tasks are completed or you've synthesized their findings. Your session ending means the War Room dashboard stops receiving updates.
- When teammates send you messages, relay key information to the user by including it in your narrative output.`;

/**
 * Owns the lead agent lifecycle and routes stream events to the WebSocket hub.
 *
 * V1 query() runs as a single long-lived async generator. The stream loop
 * reads continuously — interventions are injected via streamInput() and
 * appear as new turns within the same generator.
 */
export class AgentOrchestrator {
  private leads = new Map<string, LeadAgentClient>();
  private streamTasks = new Map<string, Promise<void>>();
  private astServices = new Map<string, ASTService>();

  constructor(
    private readonly settings: Settings,
    private readonly wsHub: WebSocketHub,
  ) {}

  /**
   * Launch a lead agent for a team and start streaming.
   */
  async runTeam(
    teamId: string,
    projectPrompt: string,
    teamName?: string,
    systemPrompt?: string,
    projectPath?: string,
  ): Promise<void> {
    const client = new LeadAgentClient(this.settings);
    this.leads.set(teamId, client);

    const resolvedName = teamName || `team-${teamId.slice(0, 8)}`;
    let sysPrompt =
      systemPrompt ||
      DEFAULT_LEAD_SYSTEM_PROMPT.replaceAll("{team_name}", resolvedName);

    // Enrich system prompt with AST context and attach MCP tools if project path is provided
    if (projectPath) {
      const astContext = await this.buildASTContext(teamId, projectPath);
      if (astContext) {
        sysPrompt += `\n\n${astContext}`;
      }

      // Attach AST MCP server so lead agent can query code structure
      const astSvc = this.astServices.get(teamId);
      if (astSvc) {
        const mcpServer = createAstMcpServer(astSvc);
        client.addMcpServer("ast", mcpServer);
      }
    }

    // V1: startSession takes the initial prompt directly
    log(`runTeam team=${teamId} name=${resolvedName} model=${this.settings.claudeModel}`);
    await client.startSession(projectPrompt, sysPrompt);
    log("session created, launching stream loop");

    // Launch a single stream loop that runs for the lifetime of the query
    const task = this.streamLoop(teamId, client);
    this.streamTasks.set(teamId, task);
  }

  /**
   * Send an intervention message to the lead agent.
   * Uses streamInput() to inject into the running query.
   */
  async intervene(teamId: string, userMessage: string): Promise<void> {
    const client = this.leads.get(teamId);
    if (!client) {
      throw new Error(`No lead agent for team ${teamId}`);
    }

    // Interrupt if currently processing
    if (client.isProcessing) {
      await client.interrupt();
      await new Promise((r) => setTimeout(r, 200));
    }

    // Wait for ready state (up to 5s)
    for (let i = 0; i < 25 && !client.isActive; i++) {
      await new Promise((r) => setTimeout(r, 200));
    }

    if (!client.isActive) {
      throw new Error("Lead agent not in active state for intervention");
    }

    // Inject the intervention into the running query via streamInput()
    await client.sendIntervention(userMessage);
  }

  /**
   * Stop a team's lead agent.
   */
  async stopTeam(teamId: string): Promise<void> {
    const client = this.leads.get(teamId);
    if (client) {
      await client.stop();
      this.leads.delete(teamId);
    }
    this.streamTasks.delete(teamId);

    const astSvc = this.astServices.get(teamId);
    if (astSvc) {
      astSvc.close();
      this.astServices.delete(teamId);
    }
  }

  /**
   * Get the lead agent's session ID.
   */
  getSessionId(teamId: string): string | undefined {
    return this.leads.get(teamId)?.sessionId;
  }

  /**
   * Build a concise AST context summary to inject into the lead agent system prompt.
   * Indexes the project (incremental) and summarizes key structures.
   */
  private async buildASTContext(
    teamId: string,
    projectPath: string,
  ): Promise<string | null> {
    try {
      const svc = new ASTService(projectPath);
      this.astServices.set(teamId, svc);

      // Run incremental index (only changed files since last run)
      const result = await svc.index();

      const stats = svc.getStats();
      if (stats.totalFiles === 0) return null;

      // Build a compact summary of the project structure
      const lines: string[] = [
        "## Project Code Structure (auto-indexed)",
        `Files indexed: ${stats.totalFiles} | Languages: ${stats.supportedExtensions.join(", ")}`,
        `Last indexed: ${stats.lastIndexed}`,
        "",
      ];

      // Get all indexed files grouped by language
      const allFiles = svc.findSymbol("", {});
      const byFile = new Map<string, typeof allFiles>();
      for (const match of allFiles) {
        const existing = byFile.get(match.filePath) ?? [];
        existing.push(match);
        byFile.set(match.filePath, existing);
      }

      // Summarize top-level structure (limit to avoid bloating the prompt)
      let symbolCount = 0;
      const maxSymbols = 200;

      for (const [filePath, symbols] of byFile) {
        if (symbolCount >= maxSymbols) {
          lines.push(`... and ${byFile.size - lines.length} more files`);
          break;
        }

        const shortPath = filePath.replace(projectPath, "").replace(/^[/\\]/, "");
        const funcs = symbols.filter((s) => s.type === "function");
        const classes = symbols.filter((s) => s.type === "class");

        if (funcs.length === 0 && classes.length === 0) continue;

        const parts: string[] = [];
        if (classes.length > 0) {
          parts.push(`classes: ${classes.map((c) => c.name).join(", ")}`);
        }
        if (funcs.length > 0) {
          parts.push(`functions: ${funcs.map((f) => f.name).join(", ")}`);
        }
        lines.push(`- ${shortPath}: ${parts.join(" | ")}`);
        symbolCount += funcs.length + classes.length;
      }

      if (result.errors.length > 0) {
        lines.push("");
        lines.push(`Parse errors in ${result.errors.length} files (non-blocking)`);
      }

      return lines.join("\n");
    } catch (err) {
      console.warn(`[orchestrator] AST indexing failed for ${projectPath}:`, err);
      return null;
    }
  }

  /**
   * Single stream loop per team. Runs for the full lifetime of the query.
   * Interventions arrive as new turns within the same generator.
   */
  private async streamLoop(
    teamId: string,
    client: LeadAgentClient,
  ): Promise<void> {
    this.wsHub.sendStatus(teamId, "thinking");
    log(`streamLoop started team=${teamId}`);

    try {
      for await (const msg of client.receiveStream()) {
        switch (msg.kind) {
          case "text":
            // Only log first chunk to avoid noise
            this.wsHub.sendLeadToken(teamId, msg.data.text as string);
            break;

          case "tool_use": {
            const toolName = msg.data.name as string;
            const toolInput = msg.data.input as Record<string, unknown>;
            const isTeamTool = msg.data.isTeamTool as boolean;

            log(`tool_use: ${toolName}${isTeamTool ? " [TEAM]" : ""} input=${JSON.stringify(toolInput).slice(0, 200)}`);
            this.wsHub.sendToolUse(teamId, toolName, toolInput);

            if (isTeamTool) {
              this.dispatchTeamEvent(teamId, toolName, toolInput);
            }
            break;
          }

          case "result":
            log(`result: ${JSON.stringify(msg.data)}`);
            this.wsHub.sendStatus(teamId, "idle");
            break;

          case "usage":
            this.wsHub.sendUsage(teamId, msg.data);
            break;

          case "error":
            log(`ERROR: ${msg.data.message}`);
            this.wsHub.sendError(teamId, msg.data.message as string);
            this.wsHub.sendStatus(teamId, "error");
            break;
        }
      }

      // Generator exhausted — query is done
      log(`streamLoop completed for team=${teamId}`);
      this.wsHub.sendStatus(teamId, "done");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log(`streamLoop error team=${teamId}: ${message}`);
      this.wsHub.sendError(teamId, message);
      this.wsHub.sendStatus(teamId, "error");
    }
  }

  /**
   * Dispatch optimistic UI updates for team tool calls.
   */
  private dispatchTeamEvent(
    teamId: string,
    toolName: string,
    toolInput: Record<string, unknown>,
  ): void {
    switch (toolName) {
      case "TaskCreate":
      case "TaskUpdate":
        this.wsHub.sendTaskUpdate(teamId, { input: toolInput });
        break;

      case "SendMessage":
        log(`SendMessage from=${toolInput.from} to=${toolInput.to} msg="${String(toolInput.message || toolInput.summary || "").slice(0, 80)}"`);
        this.wsHub.sendTeamMessage(teamId, { input: toolInput });
        break;

      case "Agent":
        // Agent tool with team_name + name = spawning a teammate
        if (toolInput.team_name && toolInput.name) {
          const name = toolInput.name as string;
          log(`Agent spawn: name=${name} team=${toolInput.team_name} subagent_type=${toolInput.subagent_type || "default"}`);
          this.wsHub.sendMemberStatus(teamId, name, "spawning");

          // Synthesize a comms log entry from the spawn prompt
          const prompt = (toolInput.prompt as string) || "";
          if (prompt) {
            this.wsHub.sendTeamMessage(teamId, {
              input: {
                from: "team-lead",
                to: name,
                message: prompt.length > 120 ? prompt.slice(0, 120) + "..." : prompt,
              },
            });
          }
        }
        break;

      case "Task":
        this.wsHub.sendMemberStatus(
          teamId,
          (toolInput.description as string)?.slice(0, 20) || "subagent",
          "spawning",
        );
        break;

      case "TeamCreate":
        // TeamCreate just creates the team — members are spawned separately via Agent
        break;
    }
  }
}
