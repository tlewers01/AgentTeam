import Fastify from "fastify";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import { settings } from "./config.js";
import { WebSocketHub } from "./services/ws-hub.js";
import { SessionManager } from "./services/session-manager.js";
import { AgentOrchestrator } from "./services/orchestrator.js";
import { teamsRoutes } from "./routes/teams.js";
import { websocketRoutes } from "./routes/websocket.js";
import { astRoutes, closeAllASTServices } from "./routes/ast.js";

const app = Fastify({ logger: true });

// ── Singletons ──
const wsHub = new WebSocketHub();
const sessionManager = new SessionManager(settings);
const orchestrator = new AgentOrchestrator(settings, wsHub);

// ── Plugins ──
await app.register(cors, { origin: settings.corsOrigins });
await app.register(websocket);

// ── Routes ──
await app.register(
  async (instance) => teamsRoutes(instance, { sessionManager, orchestrator }),
  { prefix: "/api/teams" },
);
await app.register(
  async (instance) => websocketRoutes(instance, { wsHub }),
);
await app.register(astRoutes, { prefix: "/api/ast" });

// ── Health check ──
app.get("/api/health", async () => ({ status: "ok" }));

// ── Lifecycle ──
app.addHook("onClose", async () => {
  await sessionManager.stopAllPollers();
  closeAllASTServices();
});

// ── Start ──
try {
  await app.listen({ port: settings.port, host: "0.0.0.0" });
  console.log(`AgentTeam backend running on port ${settings.port}`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
