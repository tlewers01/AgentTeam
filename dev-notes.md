# AgentTeam — Dev Notes

> Living document for preserving context, decisions, and planned work across sessions.
> Last updated: 2026-03-08

---

## Session 2: Python → TypeScript Backend Migration (2026-03-08)

### What Was Done

Migrated the entire backend from Python/FastAPI to TypeScript/Node.js/Fastify, using the `@anthropic-ai/claude-agent-sdk` npm package.

**Backend (complete rewrite):**
- Deleted all 14 Python files (`app/`, `requirements.txt`, `run.py`, `tests/`)
- Created 12 TypeScript files in `backend/src/`
- `package.json` — Fastify 5, `@anthropic-ai/claude-agent-sdk@^0.2.71`, `@fastify/websocket`, `@fastify/cors`
- `tsconfig.json` — ES2022, Node16 module resolution, strict mode
- `src/index.ts` — Fastify entry point with CORS, WebSocket plugin, routes
- `src/config.ts` — Typed settings from `.env` (replaces Pydantic BaseSettings)
- `src/types.ts` — All shared types (WS messages, team models, REST contracts)
- `src/services/claude-client.ts` — `LeadAgentClient` wrapping V1 `query()` API
- `src/services/orchestrator.ts` — Stream loop + team event dispatch
- `src/services/session-manager.ts` — In-memory team state + poller management
- `src/services/filesystem-poller.ts` — Polls `~/.claude/teams/` and `~/.claude/tasks/`
- `src/services/ws-hub.ts` — WebSocket connection management
- `src/routes/teams.ts` — REST endpoints (create, get, warroom, intervene, delete)
- `src/routes/websocket.ts` — WS endpoint `/ws/:teamId`

**Updated project docs:**
- `CLAUDE.md` — Fully rewritten for TypeScript backend
- `dev-notes.md` — This session

**Frontend:** Zero changes — same WS/REST contracts preserved exactly.

---

### Key Decision: V1 query() over V2 createSession()

Investigated both SDK API versions:

| Feature | V1 `query()` | V2 `createSession()` |
|---|---|---|
| `systemPrompt` | Yes | No |
| `includePartialMessages` | Yes | No |
| `maxBudgetUsd` / `maxTurns` | Yes | No |
| `cwd` | Yes | No |
| `allowDangerouslySkipPermissions` | Yes | No |
| `abortController` | Yes | No |
| Multi-turn | `streamInput()` | `send()` / `stream()` |
| Stability | Stable | Alpha (`unstable_v2_*`) |

V2 `SDKSessionOptions` only supports: `model`, `env`, `permissionMode`, `allowedTools`, `disallowedTools`, `hooks`, `canUseTool`. Too limited for our needs.

V1 `query()` returns a `Query` (extends `AsyncGenerator<SDKMessage>`), with `streamInput()` for injecting interventions and `interrupt()` for stopping current processing.

---

### Key Technical Discoveries

#### @anthropic-ai/claude-agent-sdk (TypeScript)
- npm package: `@anthropic-ai/claude-agent-sdk@0.2.71` (not `2.x`)
- V1 `query()` is the stable, full-featured API
- V2 `unstable_v2_createSession()` is alpha — missing most options
- `Query` extends `AsyncGenerator<SDKMessage>` — single long-lived generator per session
- `query.streamInput()` injects follow-up messages into the running generator
- `query.interrupt()` stops current processing turn
- `SDKMessage` types: `assistant`, `stream_event`, `result`, `system`, `user`
- `SDKAssistantMessage.message.content` contains `TextBlock` and `ToolUseBlock` (same as Python)
- `parent_tool_use_id` on `assistant` and `stream_event` messages distinguishes lead from teammate
- `stream_event` → `event.type === "content_block_delta"` → `delta.type === "text_delta"` for token streaming
- `result` message has `subtype: "success"` with `total_cost_usd`, `num_turns`, `duration_ms`

#### Fastify
- `@fastify/websocket` uses raw `ws` WebSocket objects (not Fastify's request/reply)
- Route with `{ websocket: true }` option — handler receives `(socket, request)`
- `@fastify/cors` registered as plugin before routes
- Lifecycle hooks: `onClose` for cleanup (replaces FastAPI lifespan)
- Top-level await works in ESM — register plugins and start server at module level

#### Node.js on Windows
- No ProactorEventLoop issue — Node.js handles subprocess I/O natively
- `tsx watch` replaces the Python `run.py` workaround for hot reload
- `os.homedir()` replaces `pathlib.Path.home()`

---

### Migration Mapping

| Python (old) | TypeScript (new) |
|---|---|
| `FastAPI` | `Fastify 5` |
| `Pydantic BaseSettings` | `dotenv` + typed config object |
| `Pydantic v2 models` | TypeScript interfaces |
| `model_dump(by_alias=True)` | Direct JSON object construction |
| `claude-agent-sdk` (pip) | `@anthropic-ai/claude-agent-sdk` (npm) |
| `ClaudeSDKClient` | V1 `query()` |
| `asyncio.Task` (background) | `Promise` (fire-and-forget) |
| `asyncio.Queue` + writer loop | Direct `socket.send()` |
| `os.stat().st_mtime` | `fs.stat().mtimeMs` |
| `pathlib.Path.home()` | `os.homedir()` |
| `uvicorn --reload` / `run.py` | `tsx watch` |

---

## Session 1: War Room Refactor Implementation (2026-02-12)

### What Was Done

Spawned a 4-agent team (backend-core, backend-poller, frontend-dev, critic) that implemented the full War Room refactor:

**Backend (all complete):**
- `requirements.txt` — Replaced `anthropic>=0.42.0` with `claude-agent-sdk>=0.1.31`
- `app/config.py` — New settings: `claude_permission_mode`, `claude_max_budget_usd`, `claude_max_turns`, `claude_home`, `claude_cwd`, `max_agents_per_team`
- `app/services/claude_client.py` — Complete rewrite as `LeadAgentClient` wrapping `ClaudeSDKClient`
- `app/services/agent_orchestrator.py` — Single-lead stream loop with team event routing
- `app/services/filesystem_poller.py` — **New file**: polls `~/.claude/teams/` and `~/.claude/tasks/`
- `app/services/ws_hub.py` — Extended with `send_lead_token()`, `send_task_update()`, `send_team_message()`, `send_member_status()`
- `app/services/session_manager.py` — Simplified to one lead per team
- `app/models/team.py` — Updated with `LeadAgent`, `TeamMember`, `TaskItem` models
- `app/models/message.py` — New WS message types with Pydantic `serialization_alias` for camelCase
- `app/routers/teams.py` — Added `/warroom` endpoint, passes `team_name` to orchestrator
- `app/main.py` — Rewired with new services
- `backend/.env` — Created with all settings
- `backend/run.py` — New dev launcher for Windows (avoids uvicorn `--reload` issue)

**Frontend (all complete):**
- 10 new War Room components created (WarRoom, WarRoomHeader, WarRoomLayout, LeadNarrativePanel, TaskBoard, TaskCard, MessageFeed, MessageItem, TeamMembersBar, MemberChip)
- 5 old per-agent tab components deleted (AgentWorkspace, TabBar, AgentTab, AgentHeader, ModeToggle)
- Updated hooks, api.ts, types, App.tsx
- Military CRT terminal aesthetic with phosphor green, amber, cyan accents

---

### Bugs Found & Fixed

#### 1. StreamEvent ImportError
- **Error**: `cannot import name 'StreamEvent' from 'claude_agent_sdk'`
- **Root cause**: `StreamEvent` is defined in `claude_agent_sdk.types` but NOT re-exported from `claude_agent_sdk.__init__`
- **Fix**: Changed import to `from claude_agent_sdk.types import StreamEvent`
- **File**: `backend/app/services/claude_client.py` line 27

#### 2. Windows Event Loop — `NotImplementedError` for Subprocess
- **Error**: `asyncio.base_events._make_subprocess_transport` raises `NotImplementedError`
- **Root cause**: uvicorn's `--reload` flag sets `use_subprocess=True`, which forces `SelectorEventLoop` on Windows via `asyncio_loop_factory()`. The `claude-agent-sdk` needs `ProactorEventLoop` for `asyncio.create_subprocess_exec`.
- **Fix**: Created `backend/run.py` that runs uvicorn WITHOUT `--reload`. Optional `--watch` flag uses `watchfiles` for auto-restart.
- **Key insight**: `asyncio.set_event_loop_policy(asyncio.WindowsProactorEventLoopPolicy())` in main.py does NOT work because uvicorn overrides it internally.
- **For reference**: LeashChat uses Flask (not uvicorn), so it doesn't hit this issue.

#### 3. Empty Task Board & Comms Log
- **Symptom**: Lead narrative streaming, member chips showing, but task board and comms log panels empty.
- **Root cause**: Filesystem poller watched `~/.claude/teams/warroom-{uuid}/` but the lead agent created its team with a name IT chose (not matching the poller's expected directory).
- **Fix**: Injected `{team_name}` into the system prompt so the lead creates the team in the directory the poller expects. Also passed `team_name` from router through orchestrator to system prompt.
- **Files**: `agent_orchestrator.py` (system prompt template), `routers/teams.py` (passes `team_name`)

#### 4. Serialization Mismatch (found by Critic)
- **Issue**: `TeamMessageData` used `from_agent`/`to_agent` in Python but frontend expected `from`/`to`
- **Fix**: Pydantic `serialization_alias` on model fields + `model_dump(by_alias=True)` in REST endpoint
- **Also**: REST `/warroom` endpoint was returning snake_case; fixed with `by_alias=True`

---

### Key Technical Discoveries

#### claude-agent-sdk
- Wraps Claude Code CLI as Node.js subprocess
- Auth via `claude login` OAuth — no ANTHROPIC_API_KEY needed
- `StreamEvent` is in `claude_agent_sdk.types`, not re-exported from top-level
- `ClaudeAgentOptions.cwd` sets working directory for the CLI subprocess
- `ClaudeAgentOptions.env` dict passes env vars to subprocess (used for `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`)
- `include_partial_messages=True` enables `StreamEvent` for real-time token streaming
- `parent_tool_use_id` is `None` for lead agent, non-null for teammates/subagents
- Team activity (TaskCreate, SendMessage, etc.) appears as `ToolUseBlock` inside `AssistantMessage`

#### Filesystem Poller
- Watches: `~/.claude/teams/{name}/config.json`, `~/.claude/teams/{name}/inboxes/*.json`, `~/.claude/tasks/{name}/*.json`
- Inbox filenames are dynamic (glob `*.json`) — agent names can be anything
- Uses `st_mtime` for cheap change detection
- Shows `message.summary` in UI (full `content` available but not displayed)

#### Windows-Specific
- ProactorEventLoop required for subprocess creation
- uvicorn `--reload` forces SelectorEventLoop — use `run.py` instead
- Always use `pathlib.Path.home()` for cross-platform paths

---

## Planned UI Improvements

### Priority 1: User Messages in Lead Narrative Panel

**Problem**: When the user sends an intervention message, it doesn't appear in the lead narrative panel. The user only sees what the lead agent streams back. There's no visual record of what was sent.

**Wireframe reference**: The wireframe's "Agent Tab View" (lines 1553-1609 of `ux-wireframe/index.html`) shows a chat-style conversation where:
- Agent messages appear on the left with agent avatar
- User intervention messages appear on the right with user avatar ("U")
- Each has metadata showing timestamp and "Intervention" label
- System messages appear centered (e.g., "Session started — Architect assigned to Task #1")

**Needed changes**:
- When an intervention is sent via `POST /api/teams/{id}/intervene`, also push a WebSocket message (new type `user_intervention`) to the frontend
- Frontend: Render user messages as distinct chat bubbles in the lead narrative panel (right-aligned, different color)
- Consider adding timestamps to all messages

### Priority 2: Click-to-Expand in Comms Log

**Current state**: `MessageItem.tsx` shows only `message.summary` (one line).
**Desired**: Click to expand and show full `message.content`.
- Toggle between summary (collapsed) and full content (expanded)
- Smooth expand/collapse animation

### Priority 3: Wireframe Features to Incorporate

Comparing the wireframe (`ux-wireframe/index.html`) to the current War Room implementation:

| Wireframe Feature | Current War Room | Action |
|---|---|---|
| **Chat-style conversation** with user + agent messages | Lead narrative is streaming text only, no user messages visible | Implement (Priority 1) |
| **Spectator / Intervene mode toggle** | Always intervention mode (text input always visible) | Consider adding mode toggle — spectator hides input, shows banner |
| **Activity sidebar** (Dashboard view) | No equivalent — Dashboard is just a spawn form | Consider adding activity feed to War Room |
| **Agent cards with preview text** | War Room has member chips (compact) | Member chips are fine for War Room, but could expand on click |
| **Agent detail panel** (stats, tool calls, inter-agent comms) | TaskBoard + MessageFeed are separate panels | Consider detail panel per agent on member chip click |
| **Stats bar** (agents active, tasks running, messages, tokens, cost) | WarRoomHeader has team name + WS status only | Add stats/metrics to header |
| **Streaming cursor + token rate indicator** | StreamView has cursor but no rate display | Add token rate display |
| **Spawn modal** with presets | TeamDashboard is a simple text input | Enhance with presets and better UI |
| **Tab strip for per-agent view** | War Room is single-view | Future: maybe allow clicking member chip to see agent detail |

### Priority 4: Aesthetic Alignment

Current War Room uses "military CRT terminal" aesthetic (phosphor green, amber, scanlines). The wireframe uses a more refined "Mission Control" aesthetic with:
- Clean dark palette (`#0a0b0f`, `#12131a`, `#1a1c25`)
- JetBrains Mono + DM Sans + Instrument Serif fonts
- Agent-specific accent colors (green=architect, blue=researcher, yellow=coder, red=critic, purple=writer)
- Subtle noise overlay for texture
- Cards with hover lift effect
- Status badges with pulse animation

Consider whether to keep the CRT aesthetic or move toward the wireframe's cleaner look. The wireframe's palette and typography are more professional and scalable.

---

## Architecture Quick Reference

```
User Browser (React @ :5173)
    |
    |--- WebSocket /ws/{team_id} -----> FastAPI (:8000)
    |       (lead_token, status, error, task_update, team_message, member_status, tool_use)
    |
    |--- REST GET /api/teams/{id}/warroom -> (polled: tasks, messages, members)
    |--- REST POST /api/teams/{id}/intervene -> (user message to lead)
    |
FastAPI Backend
    |
    |--- LeadAgentClient (one ClaudeSDKClient per team)
    |       wraps claude-agent-sdk -> Claude Code CLI subprocess
    |       env: CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1
    |       cwd: from CLAUDE_CWD setting
    |
    |--- FilesystemPoller (reads ~/.claude/teams/ and ~/.claude/tasks/ every 1-2s)
    |       config.json -> team members
    |       inboxes/*.json -> inter-agent messages
    |       tasks/*.json -> task board
    |
    |--- AgentOrchestrator (stream loop -> dispatch to WebSocketHub)
    |       text -> lead_token
    |       ToolUseBlock (TaskCreate, SendMessage, Task) -> optimistic UI updates
    |       ResultMessage -> status
    |
    |--- WebSocketHub (queues + async writers per connected client)
```

### Data Flow: User Intervention
```
User types message -> POST /api/teams/{id}/intervene
    -> orchestrator.intervene(team_id, message)
        -> lead_client.interrupt() (if processing)
        -> lead_client.send_message(message)
        -> new _stream_loop() for the response
    -> Lead agent processes, may relay to teammates via SendMessage
```

### Data Flow: Lead Narrative
```
ClaudeSDKClient.receive_response() yields AssistantMessage/StreamEvent/ResultMessage
    -> LeadAgentClient._parse_message() -> ParsedStreamMessage
    -> AgentOrchestrator._dispatch_message()
        -> ws_hub.send_lead_token() for TextBlock
        -> ws_hub.send_tool_use() for ToolUseBlock
        -> ws_hub.send_task_update() for TaskCreate/TaskUpdate
        -> ws_hub.send_team_message() for SendMessage
        -> ws_hub.send_member_status() for Task (spawn)
```

### Data Flow: Filesystem Polling
```
FilesystemPoller._poll_once() every 1-2s
    -> reads config.json -> updates members list
    -> globs tasks/*.json -> updates task board
    -> globs inboxes/*.json -> updates message feed
    -> stores in WarRoomState model
    -> REST GET /api/teams/{id}/warroom returns current state
    -> Frontend useWarRoomState hook polls every 2s
```

---

## File Inventory

### Backend
| File | Status | Notes |
|------|--------|-------|
| `requirements.txt` | Updated | anthropic -> claude-agent-sdk |
| `.env` | Created | All SDK settings |
| `run.py` | Created | Windows-safe launcher (no --reload) |
| `app/config.py` | Updated | New SDK settings, claude_cwd |
| `app/main.py` | Updated | New wiring |
| `app/models/team.py` | Updated | LeadAgent, TeamMember, TaskItem |
| `app/models/message.py` | Updated | New WS types, serialization aliases |
| `app/routers/teams.py` | Updated | /warroom endpoint, team_name passthrough |
| `app/routers/websocket.py` | Updated | Minor changes |
| `app/services/claude_client.py` | Rewritten | LeadAgentClient |
| `app/services/agent_orchestrator.py` | Rewritten | Single-lead stream |
| `app/services/filesystem_poller.py` | New | Polls ~/.claude/ |
| `app/services/ws_hub.py` | Updated | New message senders |
| `app/services/session_manager.py` | Updated | Simplified for one lead |

### Frontend
| File | Status | Notes |
|------|--------|-------|
| `src/App.tsx` | Updated | WarRoom instead of AgentWorkspace |
| `src/components/WarRoom.tsx` | New | Main war room container |
| `src/components/WarRoomHeader.tsx` | New | Team name, WS status |
| `src/components/WarRoomLayout.tsx` | New | CSS grid layout |
| `src/components/LeadNarrativePanel.tsx` | New | Wraps StreamView + InterventionInput |
| `src/components/TaskBoard.tsx` | New | Kanban: pending/in_progress/completed |
| `src/components/TaskCard.tsx` | New | Individual task card |
| `src/components/MessageFeed.tsx` | New | Inter-agent messages |
| `src/components/MessageItem.tsx` | New | Shows summary, needs click-to-expand |
| `src/components/TeamMembersBar.tsx` | New | Horizontal member chips |
| `src/components/MemberChip.tsx` | New | Individual member status |
| `src/components/StreamView.tsx` | Reused | Token streaming display |
| `src/components/TokenRenderer.tsx` | Reused | Character-by-character renderer |
| `src/components/InterventionInput.tsx` | Reused | Text input for interventions |
| `src/components/TeamDashboard.tsx` | Modified | Simplified spawn screen |
| `src/hooks/useWarRoomState.ts` | New | Polls /warroom REST endpoint |
| `src/hooks/useWebSocket.ts` | Reused | WebSocket connection |
| `src/hooks/useAgentStream.ts` | Reused | Lead stream state |
| `src/services/api.ts` | Extended | fetchWarRoomState() added |
| `src/types/index.ts` | Updated | WarRoomTask, AgentMessage, TeamMember |

### Deleted
- `src/components/AgentWorkspace.tsx`
- `src/components/TabBar.tsx`
- `src/components/AgentTab.tsx`
- `src/components/AgentHeader.tsx`
- `src/components/ModeToggle.tsx`

---

## Running the App

```bash
# Backend (Windows — DO NOT use uvicorn --reload)
cd backend
.venv\Scripts\activate
python run.py              # or: python run.py --watch (with watchfiles)

# Frontend
cd frontend
npm run dev
```

Open `http://localhost:5173` to see the War Room dashboard.
