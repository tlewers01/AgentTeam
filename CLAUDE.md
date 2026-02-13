# AgentTeam - Project Rules & Architecture Guide

> "Project War Room" application: a lead Claude Code agent orchestrates a team of AI teammates; users observe and intervene via a real-time dashboard.
> **Current Phase: POC Refactor** — local dev only, no infrastructure overhead.

## Project Overview

- **Backend**: Python 3.12+ / FastAPI / claude-agent-sdk
- **Frontend**: React 19+ / TypeScript 5.5+ / Vite 6+
- **AI**: Claude Code CLI via `claude-agent-sdk` Python SDK (OAuth, no API key)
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

### Backend (FastAPI)

- All endpoints MUST be async (`async def`)
- Use Pydantic v2 models for ALL request/response schemas
- ONE lead agent per team — uses `ClaudeSDKClient` from `claude-agent-sdk`
- Lead agent config: `permission_mode="bypassPermissions"`, `include_partial_messages=True`
- Team features require env: `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`
- Stream parsing: `AssistantMessage` contains `TextBlock` (narrative) and `ToolUseBlock` (team events)
- `parent_tool_use_id is None` = lead agent output; non-null = teammate/subagent output
- Filesystem poller reads `~/.claude/teams/{name}/` and `~/.claude/tasks/{name}/` every 1-2 seconds
- Use `pathlib.Path.home()` for all filesystem paths (Windows compatibility)
- State is in-memory + filesystem — no Redis in POC
- Run with: `uvicorn app.main:app --reload --port 8000`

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

### Python
- Format with `ruff` (line length 100)
- Type hints on all function signatures
- Docstrings on all public functions/classes (Google style)
- Use `pydantic.BaseSettings` for configuration
- Tests with `pytest` + `pytest-asyncio` for async tests

### TypeScript
- Strict mode enabled in tsconfig
- No `any` types — use proper generics or `unknown`
- Named exports only (no default exports)
- CSS: Tailwind CSS or CSS modules

### Git
- Branch naming: `feature/<description>`, `fix/<description>`, `refactor/<description>`
- Commit messages: imperative mood, max 72 chars first line

## File Structure (POC)

```
backend/
  requirements.txt
  app/
    main.py                  # FastAPI entry + CORS
    config.py                # Pydantic BaseSettings (claude-agent-sdk config)
    models/                  # team.py (LeadAgent, TeamMember, TaskItem), message.py
    routers/                 # teams.py (+ warroom endpoint), websocket.py
    services/
      session_manager.py     # Simplified: one lead per team
      ws_hub.py              # WebSocket hub (extended message types)
      agent_orchestrator.py  # Single-lead stream loop + event routing
      claude_client.py       # LeadAgentClient (claude-agent-sdk wrapper)
      filesystem_poller.py   # NEW: polls ~/.claude/teams/ and tasks/

frontend/
  package.json
  vite.config.ts             # Proxy config for backend
  src/
    App.tsx
    components/
      TeamDashboard.tsx      # Simplified spawn screen
      WarRoom.tsx            # Main war room container
      WarRoomHeader.tsx      # Team name, WS status, cost
      WarRoomLayout.tsx      # CSS grid layout
      LeadNarrativePanel.tsx # Wraps StreamView + InterventionInput
      TaskBoard.tsx          # Kanban: pending | in_progress | completed
      TaskCard.tsx           # Individual task card
      MessageFeed.tsx        # Inter-agent messages
      MessageItem.tsx        # Single message
      TeamMembersBar.tsx     # Horizontal member chips
      MemberChip.tsx         # Individual member status
      StreamView.tsx         # REUSED: token streaming display
      TokenRenderer.tsx      # REUSED: character-by-character renderer
      InterventionInput.tsx  # REUSED: text input for intervention
    hooks/
      useWebSocket.ts        # WebSocket connection management
      useAgentStream.ts      # Per-agent stream state (lead only)
      useWarRoomState.ts     # NEW: polls war room REST endpoint
    services/
      api.ts                 # REST API client (extended with fetchWarRoomState)
    types/
      index.ts               # All TypeScript types (WarRoomTask, AgentMessage, TeamMember, etc.)
```

## Key Design Decisions

1. **One lead agent, not N independent clients** — the lead orchestrates via Claude Code's built-in team tools
2. **`claude-agent-sdk` over `anthropic`** — uses Claude Code CLI OAuth, no API key; team tools are built-in
3. **Team agents, not subagents** — `TeamCreate`/`Task` creates independent peers, not child tasks via `AgentDefinition`
4. **Hybrid data: stream + filesystem** — stream for real-time narrative, filesystem for authoritative team state
5. **War Room over per-agent tabs** — SDK only exposes lead stream; war room shows holistic team view
6. **Intervention through lead only** — user talks to lead, lead relays to teammates as needed
7. **In-memory state for POC** — zero external dependencies, fast dev cycle, swap to Redis later
8. **FastAPI over Quart** — larger ecosystem, Pydantic-native, first-class async
9. **React over Streamlit** — Streamlit can't handle real-time multi-panel dashboard UX
10. **Interventions via REST** (not WebSocket) — simpler to implement, WebSocket stays server->client only

## Environment Setup

```bash
# Prerequisites
claude login                  # OAuth authentication (one-time)
claude --version              # Verify Claude Code CLI installed

# Backend
cd backend
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000

# Frontend
cd frontend
npm install
npm run dev
```

Required `.env`:
```
CLAUDE_MODEL=claude-sonnet-4-5-20250929
CLAUDE_PERMISSION_MODE=bypassPermissions
CLAUDE_MAX_BUDGET_USD=5.00
CLAUDE_MAX_TURNS=100
MAX_AGENTS_PER_TEAM=4
```

No `ANTHROPIC_API_KEY` needed — uses `claude login` OAuth.

## Reference Documents

- `Implementation Plan.md` — Full technical plan with War Room architecture and implementation phases
- `ux-wireframe/index.html` — Interactive UI wireframe prototype (original, pre-war-room)
