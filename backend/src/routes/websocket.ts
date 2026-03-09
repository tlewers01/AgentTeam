import type { FastifyInstance } from "fastify";
import type { WebSocketHub } from "../services/ws-hub.js";

interface WsDeps {
  wsHub: WebSocketHub;
}

export async function websocketRoutes(
  app: FastifyInstance,
  { wsHub }: WsDeps,
): Promise<void> {
  /**
   * WS /ws/:teamId — Server-to-client lead narrative stream.
   */
  app.get<{ Params: { teamId: string } }>(
    "/ws/:teamId",
    { websocket: true },
    (socket, request) => {
      const { teamId } = request.params;
      console.log(`[ws] Client connected for team ${teamId}`);

      wsHub.register(teamId, socket);

      socket.on("close", () => {
        console.log(`[ws] Client disconnected for team ${teamId}`);
      });
    },
  );
}
