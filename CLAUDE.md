# AgentTeam - Project Rules & Architecture Guide

> "Project War Room" application: a lead Claude Code agent orchestrates a team of AI teammates; users observe and intervene via a real-time dashboard.
> **Current Phase: POC Refactor** — local dev only, no infrastructure overhead.

## Project Overview

- **Backend**: TypeScript / Node.js / Fastify 5
- **Frontend**: React 19+ / TypeScript 5.5+ / Vite 6+
- **AI**: Claude Code CLI via `@anthropic-ai/claude-agent-sdk` TypeScript SDK (OAuth, no API key)
- **SDK API**: V1 `query()` with `streamInput()` for multi-turn interventions
- **Team Orchestration**: Claude Code built-in team tools (TeamCreate, Task, SendMessage, TaskCreate, TaskUpdate)
- **Data Sources**: Hybrid — SDK stream (real-time lead narrative) + filesystem polling (authoritative team state)
- **Protocol**: WebSocket (lead token stream) + REST polling (task board, messages, members)
- **State**: In-memory + filesystem (`~/.claude/teams/`, `~/.claude/tasks/`) — no Redis for POC
- **Auth**: None for POC — single user, local dev only

## POC Scope

The POC proves ONE thing: **launch a lead agent that creates and orchestrates a Claude Code team, with the user observing the full operation in a War Room dashboard and able to intervene through the lead.**

**In scope:** Lead agent streaming, team creation, task board, message feed, member status, user intervention
**Out of scope:** Auth, Redis, Docker, nginx, rate limiting, persistence, per-agent streaming, session resume

## Architecture Rules

### Backend (Fastify + TypeScript)

- All route handlers are async
- TypeScript interfaces for all request/response schemas (in `src/types.ts`)
- ONE lead agent per team — uses V1 `query()` from `@anthropic-ai/claude-agent-sdk`
- Lead agent config: `permissionMode: "bypassPermissions"`, `includePartialMessages: true`
- Team features require env: `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`
- Stream parsing: `SDKAssistantMessage` contains `TextBlock` (narrative) and `ToolUseBlock` (team events)
- `SDKPartialAssistantMessage` (type `"stream_event"`) for real-time text deltas
- `parent_tool_use_id === null` = lead agent output; non-null = teammate/subagent output
- Interventions use `query.streamInput()` to inject into the running query generator
- Filesystem poller reads `~/.claude/teams/{name}/` and `~/.claude/tasks/{name}/` every 1.5 seconds
- Use `os.homedir()` for cross-platform paths
- State is in-memory + filesystem — no Redis in POC
- Run with: `npm run dev` (tsx watch, port 8000)

### WebSocket Message Contract

```json
// Server -> Client (lead narrative)
{ "type": "lead_token", "data": { "text": "..." }, "timestamp": "ISO-8601" }
{ "type": "status", "data": { "status": "thinking|idle|error|done" }, "timestamp": "ISO-8601" }
{ "type": "error", "data": { "message": "..." }, "timestamp": "ISO-8601" }

// Server -> Client (team state — optimistic from stream parsing)
{ "type": "task_update", "data": { "id": "1", "subject": "...", "status": "...", "owner": "..." }, "timestamp": "ISO-8601" }
{ "type": "team_message", "data": { "from": "...", "to": "...", "summary": "..." }, "timestamp": "ISO-8601" }
{ "type": "member_status", "data": { "name": "...", "status": "spawning|active|idle" }, "timestamp": "ISO-8601" }
{ "type": "tool_use", "data": { "name": "...", "input": {...} }, "timestamp": "ISO-8601" }

// Client -> Server (via REST, not WebSocket)
POST /api/teams/{team_id}/intervene  { "message": "user text" }
```

### Frontend (React + TypeScript)

- Functional components only, no class components
- War Room layout: CSS grid with LeadNarrativePanel, TaskBoard, MessageFeed, TeamMembersBar
- Custom hooks: `useWebSocket` (connection), `useAgentStream` (lead stream), `useWarRoomState` (REST polling)
- `useWarRoomState` polls `GET /api/teams/{team_id}/warroom` every 2 seconds
- Intervention always targets lead agent (no agent selection)
- Vite dev server proxies `/api/*` and `/ws/*` to `localhost:8000`
- Run with: `npm run dev` (Vite on port 5173)

## Coding Standards

### TypeScript (Backend + Frontend)
- Strict mode enabled in tsconfig
- No `any` types — use proper generics or `unknown`
- Named exports only (no default exports)
- ESM modules (`"type": "module"` in package.json)

### Frontend-specific
- CSS: Tailwind CSS or CSS modules

### Git
- Branch naming: `feature/<description>`, `fix/<description>`, `refactor/<description>`
- Commit messages: imperative mood, max 72 chars first line

## File Structure (POC)

```
backend/
  package.json
  tsconfig.json
  .env
  src/
    index.ts                   # Fastify entry + CORS + plugins
    config.ts                  # Typed settings from .env
    types.ts                   # All shared types (WS messages, models, etc.)
    routes/
      teams.ts                 # REST: create, get, warroom, intervene, delete
      websocket.ts             # WS: /ws/:teamId
    services/
      claude-client.ts         # LeadAgentClient (V1 query() wrapper)
      orchestrator.ts          # Stream loop + event dispatch
      session-manager.ts       # In-memory team state + poller management
      filesystem-poller.ts     # Polls ~/.claude/teams/ and tasks/
      ws-hub.ts                # WebSocket connection management

frontend/
  package.json
  vite.config.ts               # Proxy config for backend
  src/
    App.tsx
    components/
      TeamDashboard.tsx        # Simplified spawn screen
      WarRoom.tsx              # Main war room container
      WarRoomHeader.tsx        # Team name, WS status, cost
      WarRoomLayout.tsx        # CSS grid layout
      LeadNarrativePanel.tsx   # Wraps StreamView + InterventionInput
      TaskBoard.tsx            # Kanban: pending | in_progress | completed
      TaskCard.tsx             # Individual task card
      MessageFeed.tsx          # Inter-agent messages
      MessageItem.tsx          # Single message
      TeamMembersBar.tsx       # Horizontal member chips
      MemberChip.tsx           # Individual member status
      StreamView.tsx           # REUSED: token streaming display
      TokenRenderer.tsx        # REUSED: character-by-character renderer
      InterventionInput.tsx    # REUSED: text input for intervention
    hooks/
      useWebSocket.ts          # WebSocket connection management
      useAgentStream.ts        # Per-agent stream state (lead only)
      useWarRoomState.ts       # Polls war room REST endpoint
    services/
      api.ts                   # REST API client
    types/
      index.ts                 # All frontend TypeScript types
```

## Key Design Decisions

1. **One lead agent, not N independent clients** — the lead orchestrates via Claude Code's built-in team tools
2. **`@anthropic-ai/claude-agent-sdk` TypeScript SDK** — uses Claude Code CLI OAuth, no API key; team tools are built-in
3. **V1 `query()` over V2 `createSession()`** — V2 is alpha and missing critical options (`systemPrompt`, `includePartialMessages`, `maxBudgetUsd`, `cwd`, etc.)
4. **Team agents, not subagents** — `TeamCreate`/`Task` creates independent peers, not child tasks via `AgentDefinition`
5. **Hybrid data: stream + filesystem** — stream for real-time narrative, filesystem for authoritative team state
6. **War Room over per-agent tabs** — SDK only exposes lead stream; war room shows holistic team view
7. **Intervention through lead only** — user talks to lead, lead relays to teammates as needed
8. **In-memory state for POC** — zero external dependencies, fast dev cycle, swap to Redis later
9. **Fastify over Express** — native TypeScript, JSON schema validation, built-in WebSocket support
10. **React over Streamlit** — Streamlit can't handle real-time multi-panel dashboard UX
11. **Interventions via REST** (not WebSocket) — simpler to implement, WebSocket stays server->client only

## Environment Setup

```bash
# Prerequisites
claude login                  # OAuth authentication (one-time)
claude --version              # Verify Claude Code CLI installed
node --version                # Node.js 20+ required

# Backend
cd backend
npm install
npm run dev                   # tsx watch on port 8000

# Frontend
cd frontend
npm install
npm run dev                   # Vite on port 5173
```

Required `.env` (in `backend/`):
```
CLAUDE_MODEL=claude-sonnet-4-5-20250929
CLAUDE_PERMISSION_MODE=bypassPermissions
CLAUDE_MAX_BUDGET_USD=5.00
CLAUDE_MAX_TURNS=100
MAX_AGENTS_PER_TEAM=4
CORS_ORIGINS=http://localhost:5173
PORT=8000
```

No `ANTHROPIC_API_KEY` needed — uses `claude login` OAuth.

## Reference Documents

- `Implementation Plan.md` — Full technical plan with War Room architecture and implementation phases
- `ux-wireframe/index.html` — Interactive UI wireframe prototype (original, pre-war-room)
- `dev-notes.md` — Living document with session notes, bugs, and discoveries
