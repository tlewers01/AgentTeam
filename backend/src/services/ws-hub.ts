import type { WebSocket } from "ws";
import type { WsMessage, WsMessageType } from "../types.js";

const log = (...args: unknown[]) => console.log("[ws-hub]", ...args);

/**
 * Manages one WebSocket connection per team.
 * All messages are server→client only. Queued and written asynchronously.
 */
export class WebSocketHub {
  private connections = new Map<string, WebSocket>();

  register(teamId: string, socket: WebSocket): void {
    log(`register ws team=${teamId}`);
    // Close existing connection for this team if any
    const existing = this.connections.get(teamId);
    if (existing && existing.readyState === existing.OPEN) {
      existing.close();
    }
    this.connections.set(teamId, socket);

    socket.on("close", () => {
      if (this.connections.get(teamId) === socket) {
        this.connections.delete(teamId);
      }
    });

    socket.on("error", () => {
      if (this.connections.get(teamId) === socket) {
        this.connections.delete(teamId);
      }
    });
  }

  unregister(teamId: string): void {
    const socket = this.connections.get(teamId);
    if (socket) {
      if (socket.readyState === socket.OPEN) {
        socket.close();
      }
      this.connections.delete(teamId);
    }
  }

  isConnected(teamId: string): boolean {
    const socket = this.connections.get(teamId);
    return socket !== undefined && socket.readyState === socket.OPEN;
  }

  // ── Typed message senders ──

  sendLeadToken(teamId: string, text: string): void {
    this.send(teamId, "lead_token", { text });
  }

  sendStatus(teamId: string, status: string): void {
    this.send(teamId, "status", { status });
  }

  sendError(teamId: string, message: string): void {
    this.send(teamId, "error", { message });
  }

  sendTaskUpdate(
    teamId: string,
    taskData: Record<string, unknown>,
  ): void {
    const input = taskData.input as Record<string, unknown> | undefined;
    log(`→ task_update id=${input?.id ?? taskData.id} subject="${String(input?.subject ?? taskData.subject ?? "").slice(0, 40)}" status=${input?.status ?? taskData.status}`);
    this.send(teamId, "task_update", {
      id: input?.id ?? taskData.id ?? "unknown",
      subject: input?.subject ?? taskData.subject ?? "",
      status: input?.status ?? taskData.status ?? "pending",
      owner: input?.assignee ?? taskData.owner ?? undefined,
      description: input?.description ?? taskData.description ?? undefined,
    });
  }

  sendTeamMessage(
    teamId: string,
    messageData: Record<string, unknown>,
  ): void {
    const input = messageData.input as Record<string, unknown> | undefined;
    log(`→ team_message from=${input?.from ?? messageData.from} to=${input?.to ?? messageData.to} summary="${String(input?.message ?? input?.summary ?? messageData.summary ?? "").slice(0, 60)}"`);
    this.send(teamId, "team_message", {
      from: input?.from ?? messageData.from ?? "lead",
      to: input?.to ?? messageData.to ?? "all",
      summary: input?.message ?? input?.summary ?? messageData.summary ?? "",
    });
  }

  sendMemberStatus(
    teamId: string,
    name: string,
    status: string,
  ): void {
    log(`→ member_status name=${name} status=${status}`);
    this.send(teamId, "member_status", { name, status });
  }

  sendToolUse(
    teamId: string,
    toolName: string,
    toolInput: Record<string, unknown>,
  ): void {
    this.send(teamId, "tool_use", { name: toolName, input: toolInput });
  }

  sendUsage(
    teamId: string,
    usageData: Record<string, unknown>,
  ): void {
    this.send(teamId, "usage", usageData);
  }

  // ── Internal ──

  private send(
    teamId: string,
    type: WsMessageType,
    data: Record<string, unknown>,
  ): void {
    const socket = this.connections.get(teamId);
    if (!socket || socket.readyState !== socket.OPEN) {
      if (type !== "lead_token" && type !== "usage") {
        log(`DROPPED ${type} — no ws connection for team=${teamId}`);
      }
      return;
    }

    const msg: WsMessage = {
      type,
      data,
      timestamp: new Date().toISOString(),
    };

    try {
      socket.send(JSON.stringify(msg));
    } catch {
      // Socket may have closed between check and send
      this.connections.delete(teamId);
    }
  }
}
