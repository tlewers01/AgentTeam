import {
  query,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
  type McpServerConfig,
} from "@anthropic-ai/claude-agent-sdk";
import type { Settings } from "../config.js";
import type { ParsedStreamMessage } from "../types.js";
import { TEAM_TOOL_NAMES } from "../types.js";

const log = (...args: unknown[]) => console.log("[claude-client]", ...args);

export type LeadAgentState =
  | "idle"
  | "initializing"
  | "ready"
  | "processing"
  | "error"
  | "terminated";

/**
 * Wraps the claude-agent-sdk V1 query() for a single lead agent.
 * Uses streaming input mode for multi-turn interventions.
 */
export class LeadAgentClient {
  private queryInstance: Query | null = null;
  private inputController: ReadableStreamDefaultController<SDKUserMessage> | null = null;
  private _state: LeadAgentState = "idle";
  private _sessionId = "";
  private readonly settings: Settings;
  private mcpServers: Record<string, McpServerConfig> = {};

  constructor(settings: Settings) {
    this.settings = settings;
  }

  /**
   * Register an in-process MCP server to be passed to query().
   * Must be called before startSession().
   */
  addMcpServer(name: string, server: McpServerConfig): void {
    this.mcpServers[name] = server;
  }

  get state(): LeadAgentState {
    return this._state;
  }

  get sessionId(): string {
    return this._sessionId;
  }

  get isActive(): boolean {
    return this._state === "ready" || this._state === "processing";
  }

  get isProcessing(): boolean {
    return this._state === "processing";
  }

  /**
   * Start a new query session with an initial prompt.
   * Uses streaming input mode so we can send follow-up messages.
   */
  async startSession(
    initialPrompt: string,
    systemPrompt?: string,
  ): Promise<void> {
    this._state = "initializing";
    log(`startSession model=${this.settings.claudeModel} permMode=${this.settings.claudePermissionMode} maxTurns=${this.settings.claudeMaxTurns} budget=$${this.settings.claudeMaxBudgetUsd}`);
    log(`prompt: ${initialPrompt.slice(0, 120)}...`);

    try {
      const mcpServers = Object.keys(this.mcpServers).length > 0
        ? this.mcpServers
        : undefined;

      this.queryInstance = query({
        prompt: initialPrompt,
        options: {
          model: this.settings.claudeModel,
          permissionMode: this.settings.claudePermissionMode,
          allowDangerouslySkipPermissions:
            this.settings.claudePermissionMode === "bypassPermissions",
          cwd: this.settings.claudeCwd || process.cwd(),
          env: (() => {
            const env: Record<string, string | undefined> = {
              ...process.env,
              CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS: "1",
            };
            delete env.CLAUDECODE;  // Prevent nested session detection
            return env;
          })(),
          systemPrompt: systemPrompt || undefined,
          includePartialMessages: true,
          maxBudgetUsd: this.settings.claudeMaxBudgetUsd,
          maxTurns: this.settings.claudeMaxTurns,
          mcpServers,
        },
      });

      this._state = "processing";
      log("query() created successfully, state=processing");
    } catch (err) {
      this._state = "error";
      log("query() FAILED:", err instanceof Error ? err.message : err);
      throw err;
    }
  }

  /**
   * Send an intervention message to the running query.
   * Uses streamInput() for multi-turn conversation.
   */
  async sendIntervention(message: string): Promise<void> {
    log(`sendIntervention: "${message.slice(0, 80)}..." state=${this._state}`);
    if (!this.queryInstance) {
      throw new Error("No active query");
    }

    const userMessage: SDKUserMessage = {
      type: "user",
      session_id: this._sessionId,
      message: {
        role: "user",
        content: [{ type: "text", text: message }],
      },
      parent_tool_use_id: null,
    };

    // Create a one-shot async iterable
    async function* singleMessage() {
      yield userMessage;
    }

    this._state = "processing";
    await this.queryInstance.streamInput(singleMessage());
  }

  /**
   * Async iterator over parsed stream messages.
   * Reads from the query's async generator.
   */
  async *receiveStream(): AsyncGenerator<ParsedStreamMessage> {
    if (!this.queryInstance) {
      throw new Error("No active query");
    }

    try {
      for await (const msg of this.queryInstance) {
        // Capture session ID from init message
        if (msg.type === "system" && "subtype" in msg && msg.subtype === "init") {
          this._sessionId = (msg as Record<string, unknown>).session_id as string || "";
          log(`session init: id=${this._sessionId}`);
        }

        // Log raw SDK message types (skip noisy stream_event for text deltas)
        if (msg.type !== "stream_event") {
          const parentId = (msg as Record<string, unknown>).parent_tool_use_id;
          const source = parentId ? "teammate" : "lead";
          if (msg.type === "assistant") {
            const blocks = msg.message.content.map((b: { type: string; name?: string }) =>
              b.type === "tool_use" ? `tool_use:${b.name}` : b.type
            );
            log(`SDK ${msg.type} [${source}] blocks=[${blocks.join(", ")}]`);
          } else if (msg.type === "result") {
            const r = msg as Record<string, unknown>;
            log(`SDK result subtype=${r.subtype} turns=${r.num_turns} cost=$${r.total_cost_usd}`);
          } else {
            log(`SDK ${msg.type}${(msg as Record<string, unknown>).subtype ? `:${(msg as Record<string, unknown>).subtype}` : ""}`);
          }
        }

        const parsed = this.parseMessage(msg);
        for (const p of parsed) {
          yield p;
        }

        // Result message means turn is complete
        if (msg.type === "result") {
          this._state = "ready";
        }
      }
      // Generator exhausted — session done
      log(`stream exhausted, state=${this._state} → terminated`);
      if (this._state !== "error") {
        this._state = "terminated";
      }
    } catch (err) {
      this._state = "error";
      const message = err instanceof Error ? err.message : String(err);
      const stack = err instanceof Error ? err.stack : undefined;
      console.error(`[claude-client] Stream error:`, message);
      if (stack) console.error(`[claude-client] Stack:`, stack);
      yield {
        kind: "error",
        data: { message },
      };
    }
  }

  /**
   * Interrupts the current processing turn.
   */
  async interrupt(): Promise<void> {
    if (this.queryInstance && this._state === "processing") {
      await this.queryInstance.interrupt();
      this._state = "ready";
    }
  }

  /**
   * Gracefully stop the query.
   */
  async stop(): Promise<void> {
    if (this.queryInstance) {
      try {
        await this.queryInstance.return(undefined);
      } catch {
        // Already closed
      }
      this.queryInstance = null;
    }
    this._state = "terminated";
  }

  /**
   * Parse an SDKMessage into zero or more ParsedStreamMessages.
   * Filters lead-only text (parent_tool_use_id === null).
   */
  private parseMessage(msg: SDKMessage): ParsedStreamMessage[] {
    const results: ParsedStreamMessage[] = [];

    switch (msg.type) {
      case "assistant": {
        const parentId = (msg as Record<string, unknown>).parent_tool_use_id;
        const isLead = parentId === null || parentId === undefined;

        for (const block of msg.message.content) {
          if (block.type === "text" && isLead) {
            results.push({ kind: "text", data: { text: block.text } });
          } else if (block.type === "tool_use") {
            results.push({
              kind: "tool_use",
              data: {
                name: block.name,
                input: block.input as Record<string, unknown>,
                isTeamTool: TEAM_TOOL_NAMES.has(block.name),
              },
            });
          }
        }
        break;
      }

      case "stream_event": {
        const parentId = (msg as Record<string, unknown>).parent_tool_use_id;
        const isLead = parentId === null || parentId === undefined;

        const event = (msg as Record<string, unknown>).event as
          | Record<string, unknown>
          | undefined;

        if (isLead && event?.type === "content_block_delta") {
          const delta = event.delta as Record<string, unknown> | undefined;
          if (delta?.type === "text_delta" && typeof delta.text === "string") {
            results.push({ kind: "text", data: { text: delta.text } });
          }
        }

        // Extract token usage from message_start and message_delta events
        if (event?.type === "message_start") {
          const message = event.message as Record<string, unknown> | undefined;
          const usage = message?.usage as Record<string, unknown> | undefined;
          if (usage) {
            results.push({
              kind: "usage",
              data: {
                inputTokens: (usage.input_tokens as number) ?? 0,
                outputTokens: (usage.output_tokens as number) ?? 0,
              },
            });
          }
        } else if (event?.type === "message_delta") {
          const usage = event.usage as Record<string, unknown> | undefined;
          if (usage) {
            results.push({
              kind: "usage",
              data: {
                outputTokens: (usage.output_tokens as number) ?? 0,
              },
            });
          }
        }

        break;
      }

      case "result": {
        const resultMsg = msg as Record<string, unknown>;
        const subtype = resultMsg.subtype as string | undefined;
        if (subtype === "success") {
          // Emit final usage with cost from result
          const resultUsage = resultMsg.usage as Record<string, unknown> | undefined;
          results.push({
            kind: "usage",
            data: {
              inputTokens: (resultUsage?.input_tokens as number) ?? 0,
              outputTokens: (resultUsage?.output_tokens as number) ?? 0,
              costUsd: (resultMsg.total_cost_usd as number) ?? 0,
              isFinal: true,
            },
          });

          results.push({
            kind: "result",
            data: {
              status: "done",
              cost: resultMsg.total_cost_usd,
              turns: resultMsg.num_turns,
              duration: resultMsg.duration_ms,
            },
          });
        } else {
          results.push({
            kind: "error",
            data: {
              message: `Session ended: ${subtype}`,
              details: resultMsg.result,
            },
          });
        }
        break;
      }

      default:
        break;
    }

    return results;
  }
}
