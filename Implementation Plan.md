# Implementation Plan: AgentTeam — Project War Room

> **Project:** AgentTeam - A web application where users observe and intervene on a Claude Code agent team via a "War Room" dashboard
> **Date:** 2026-02-12
> **Status:** POC Refactor (War Room Architecture)
> **Approach:** Local dev first, prove the concept, add infrastructure later

---

## 1. Executive Summary

AgentTeam is a real-time web application that launches a **single lead Claude Code agent** which orchestrates a team of AI teammates using Claude Code's built-in team tools (`TeamCreate`, `Task`, `SendMessage`, `TaskCreate`, `TaskUpdate`). The user observes the lead's narrative, a live task board, inter-agent message feed, and team member status in a **"Project War Room"** dashboard. The user can intervene by sending messages to the lead agent.

### POC Goal
**Prove one thing:** launch a lead agent that creates a team, spawns teammates, and coordinates work — with the user observing the full team operation in a War Room UI and able to intervene through the lead.

### Key Design Decisions
| Decision | Choice | Rationale |
|----------|--------|-----------|
| Backend Framework | **FastAPI** | Async-native, first-class WebSocket support, Pydantic validation, mature ecosystem |
| Frontend Framework | **React + TypeScript** (Vite) | Component model ideal for dashboard panels, strong WebSocket ecosystem, type safety |
| AI SDK | **claude-agent-sdk** (`claude-agent-sdk`) | Wraps Claude Code CLI, uses OAuth (`claude login`), no API key needed, team tools built-in |
| Team Orchestration | **Claude Code team tools** | Lead agent uses TeamCreate, Task, SendMessage — team agents are independent peer processes |
| State Management | **Hybrid** (SDK stream + filesystem polling) | Stream for real-time lead narrative; filesystem for authoritative task/message/member state |
| Real-time Protocol | **WebSocket** (lead stream) + **REST polling** (team state) | WebSocket for tokens, REST for task board / message feed / members |
| Auth | **None** (POC) | Single user, local dev only |
| Infrastructure | **None** (POC) | `uvicorn` + `vite dev` locally, no Docker/nginx/Redis |

---

## 2. Technical Architecture

### 2.1 System Overview (POC)

```
User Browser (React @ localhost:5173)
    |
    |--- WebSocket /ws/{team_id} -----> FastAPI (lead token stream)
    |--- REST GET /api/teams/{id}/warroom -> (polled team state: tasks, messages, members)
    |--- REST POST /api/teams/{id}/intervene -> (user message to lead)
    |
    FastAPI Backend (localhost:8000)
    |
    |--- LeadAgentClient (ONE lead agent via claude-agent-sdk)
    |       |
    |       +--- Lead agent uses built-in tools:
    |             TeamCreate, Task (spawn members), SendMessage,
    |             TaskCreate, TaskUpdate, TaskList
    |
    |--- FilesystemPoller (reads ~/.claude/teams/ and ~/.claude/tasks/)
    |       |
    |       +--- config.json (team members)
    |       +--- inboxes/{agent}.json (inter-agent messages)
    |       +--- tasks/{id}.json (task board state)
    |
    Claude Code CLI (Node.js subprocesses)
        |
        +--- Lead agent process (orchestrator)
        +--- Teammate processes (spawned by lead via Task tool)
```

### 2.2 Two Data Sources (Hybrid Approach)

| Data | Primary Source | Purpose |
|------|---------------|---------|
| Lead narrative text | SDK stream (`TextBlock` in `AssistantMessage`) | Real-time lead panel |
| Tool activity | SDK stream (`ToolUseBlock` in `AssistantMessage`) | Optimistic UI updates |
| Task board state | Filesystem polling (`~/.claude/tasks/{name}/{id}.json`) | Authoritative task data |
| Inter-agent messages | Filesystem polling (`~/.claude/teams/{name}/inboxes/*.json`) | Message feed |
| Team member list | Filesystem polling (`~/.claude/teams/{name}/config.json`) | Member panel |
| Cost/usage | SDK stream (`ResultMessage`) | Header metrics |

Stream parsing provides instant optimistic updates; filesystem polling provides authoritative state every 1-2 seconds.

### 2.3 Backend Architecture (FastAPI)

#### Core Components

1. **Lead Agent Client** (`app/services/claude_client.py`) — **COMPLETE REWRITE**
   - Uses `ClaudeSDKClient` with `ClaudeAgentOptions`:
     - `permission_mode="bypassPermissions"`
     - `include_partial_messages=True`
     - `env={"CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS": "1"}`
     - `max_budget_usd`, `max_turns` from config
   - Methods: `start_session()`, `receive_stream()`, `send_intervention()`, `stop()`
   - System prompt instructs lead to use TeamCreate, spawn teammates, coordinate via SendMessage

2. **Agent Orchestrator** (`app/services/agent_orchestrator.py`) — **COMPLETE REWRITE**
   - Single lead agent (not N agents)
   - Main loop: `async for msg in lead_client.receive_stream()` -> parse and route
   - Parse `ToolUseBlock.name` to detect team events:
     - `TaskCreate`/`TaskUpdate` -> optimistic task board update via ws_hub
     - `SendMessage` -> optimistic message feed update via ws_hub
     - `Task` -> member spawned notification via ws_hub
     - `TextBlock` -> lead narrative tokens via ws_hub
   - Intervention: `client.interrupt()` + `client.query(user_message)`

3. **Filesystem Poller** (`app/services/filesystem_poller.py`) — **NEW FILE**
   - `asyncio` polling loop (1-2 second interval)
   - Reads: `config.json`, `tasks/*.json`, `inboxes/*.json`
   - Uses `st_mtime` for cheap change detection
   - Diffs against last state, emits only changes
   - `try/except` around all file reads for resilience
   - Provides `get_current_state()` for REST endpoint

4. **WebSocket Hub** (`app/services/ws_hub.py`) — extended
   - Add: `send_lead_token()`, `send_task_update()`, `send_team_message()`, `send_member_status()`
   - Keep existing queue/writer architecture

5. **Session Manager** (`app/services/session_manager.py`) — simplified
   - One lead per team, members discovered from filesystem
   - Add: `update_members()`, `update_tasks()`, `get_warroom_state()`
   - Keep: `append_agent_text()` for lead (WebSocket catchup)

#### API Endpoints (POC)

```
REST Endpoints:
  POST   /api/teams                       # Start a new team (project description + roles)
  GET    /api/teams/{team_id}             # Get team status
  GET    /api/teams/{team_id}/warroom     # Get war room state (tasks, messages, members)
  POST   /api/teams/{team_id}/intervene   # Send intervention to lead agent
  DELETE /api/teams/{team_id}             # Stop lead agent, kill team

WebSocket Endpoints:
  WS     /ws/{team_id}                    # Lead agent token stream
```

#### Lead Agent Stream Parsing

All team activity appears as `ToolUseBlock` inside `AssistantMessage`:

```python
async for msg in client.receive_response():
    if isinstance(msg, AssistantMessage) and msg.parent_tool_use_id is None:
        for block in msg.content:
            if isinstance(block, TextBlock):
                await ws_hub.send_lead_token(team_id, block.text)
            elif isinstance(block, ToolUseBlock):
                if block.name in ("TaskCreate", "TaskUpdate"):
                    await ws_hub.send_task_update(team_id, block.input)
                elif block.name == "SendMessage":
                    await ws_hub.send_team_message(team_id, block.input)
                elif block.name == "Task":
                    await ws_hub.send_member_status(team_id, "spawning", block.input)
    elif isinstance(msg, StreamEvent):
        # Real-time token deltas for lead narrative
        await ws_hub.send_stream_event(team_id, msg.event)
    elif isinstance(msg, ResultMessage):
        # Turn complete, update cost display
        await ws_hub.send_status(team_id, "turn_complete", msg)
    elif isinstance(msg, SystemMessage) and msg.subtype == "init":
        session_id = msg.data.get("session_id")  # Capture for resume
```

### 2.4 Frontend Architecture (React + TypeScript)

#### War Room Layout (CSS Grid)

```
+--------------------------------------------------------------+
|  WarRoomHeader (team name, WS status, cost, terminate btn)   |
+-------------------------------+------------------------------+
|                               |                              |
|  LeadNarrativePanel           |  TaskBoard                   |
|  (streaming tokens from lead) |  (kanban: 3 columns)         |
|  ~60% width                   |  ~40% width, top half        |
|                               |                              |
|  [auto-scrolling monospace]   +------------------------------+
|  [cursor blink when active]   |                              |
|                               |  MessageFeed                 |
|                               |  (inter-agent messages)      |
|                               |  ~40% width, bottom half     |
|                               |                              |
+-------------------------------+------------------------------+
|  TeamMembersBar (compact, horizontal member chips)           |
+--------------------------------------------------------------+
|  InterventionInput (send message to lead)                    |
+--------------------------------------------------------------+
```

#### Component Hierarchy (POC)

```
<App>
  <TeamDashboard />                     # Simplified: project description + launch btn
  <WarRoom>                             # Replaces AgentWorkspace
    <WarRoomHeader />
    <WarRoomLayout>                     # CSS grid container
      <LeadNarrativePanel>
        <StreamView />                  # Reused from original POC
        <InterventionInput />           # Reused, always targets lead
      </LeadNarrativePanel>
      <TaskBoard>
        <TaskColumn status="pending|in_progress|completed">
          <TaskCard />
        </TaskColumn>
      </TaskBoard>
      <MessageFeed>
        <MessageItem />
      </MessageFeed>
      <TeamMembersBar>
        <MemberChip />
      </TeamMembersBar>
    </WarRoomLayout>
  </WarRoom>
</App>
```

#### Component Changes from Original POC

| Component | Action | Notes |
|-----------|--------|-------|
| `TeamDashboard.tsx` | MODIFY | Simplify: project description + launch button (no per-agent config) |
| `AgentWorkspace.tsx` | REPLACE with `WarRoom.tsx` | |
| `TabBar.tsx` | DELETE | |
| `AgentTab.tsx` | DELETE | |
| `AgentHeader.tsx` | DELETE | |
| `ModeToggle.tsx` | DELETE | |
| `StreamView.tsx` | REUSE as-is | Used inside LeadNarrativePanel |
| `TokenRenderer.tsx` | REUSE as-is | |
| `InterventionInput.tsx` | REUSE as-is | Always targets lead agent |
| `useWebSocket.ts` | REUSE as-is | |
| `useAgentStream.ts` | REUSE as-is | Only one agent_id (lead) |
| `api.ts` | EXTEND | Add `fetchWarRoomState()` |

#### New Hook: `useWarRoomState`
Polls `GET /api/teams/{team_id}/warroom` every 2 seconds for task board, message feed, and member data.

#### New Frontend Types
```ts
interface WarRoomTask { id: string; subject: string; status: string; owner?: string; blockedBy?: string[] }
interface AgentMessage { id: string; from: string; to: string; summary: string; content: string; timestamp: string }
interface TeamMember { name: string; role: string; status: string; currentTask?: string; color: string }
interface WarRoomState { tasks: WarRoomTask[]; messages: AgentMessage[]; members: TeamMember[] }
```

### 2.5 Filesystem Structure (Claude Code Teams)

Claude Code's team system stores state at:

```
~/.claude/
  teams/{team-name}/
    config.json              # Team config: name, members[], leadAgentId, createdAt
    inboxes/
      team-lead.json         # Messages TO team-lead: [{from, text, summary, timestamp, color, read}]
      researcher.json        # Messages TO researcher
      ...
  tasks/{team-name}/
    1.json                   # Task: {id, subject, description, status, owner, blocks, blockedBy}
    2.json
    .lock                    # File locking (internal)
```

### 2.6 WebSocket Message Contract (Updated)

```json
// Server -> Client (lead narrative)
{ "type": "lead_token", "data": { "text": "..." }, "timestamp": "ISO-8601" }
{ "type": "status", "data": { "status": "thinking|idle|error|done" }, "timestamp": "ISO-8601" }
{ "type": "error", "data": { "message": "..." }, "timestamp": "ISO-8601" }

// Server -> Client (team state — optimistic from stream parsing)
{ "type": "task_update", "data": { "id": "1", "subject": "...", "status": "in_progress", "owner": "researcher" }, "timestamp": "ISO-8601" }
{ "type": "team_message", "data": { "from": "team-lead", "to": "researcher", "summary": "..." }, "timestamp": "ISO-8601" }
{ "type": "member_status", "data": { "name": "researcher", "status": "spawning" }, "timestamp": "ISO-8601" }
{ "type": "tool_use", "data": { "name": "TeamCreate", "input": {...} }, "timestamp": "ISO-8601" }

// Client -> Server (via REST, not WebSocket)
POST /api/teams/{team_id}/intervene  { "message": "user text" }
```

---

## 3. Claude Agent SDK Integration

### 3.1 SDK Overview

The `claude-agent-sdk` Python package wraps the Claude Code CLI as a Node.js subprocess. Authentication uses `claude login` (OAuth) — no `ANTHROPIC_API_KEY` needed.

### 3.2 Client Configuration

```python
from claude_agent_sdk import ClaudeSDKClient, ClaudeAgentOptions

options = ClaudeAgentOptions(
    permission_mode="bypassPermissions",
    include_partial_messages=True,
    env={"CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS": "1"},
    max_budget_usd=5.00,
    max_turns=100,
)

client = ClaudeSDKClient(options)
await client.connect()
```

### 3.3 Message Types

| Message Type | Description |
|-------------|-------------|
| `UserMessage` | User/system input |
| `AssistantMessage` | Lead agent output (contains TextBlock, ToolUseBlock, etc.) |
| `SystemMessage` | System events (init with session_id) |
| `ResultMessage` | Turn complete (cost, token usage) |
| `StreamEvent` | Real-time token deltas (when `include_partial_messages=True`) |

### 3.4 Key SDK Facts

- `AssistantMessage.parent_tool_use_id`: `None` = lead agent, non-null = teammate/subagent
- `ToolUseBlock.name` reveals team operations: `TaskCreate`, `SendMessage`, `Task` (spawn), etc.
- `AgentDefinition` creates subagents (child tasks within session) — NOT team agents
- Team agents are independent peer processes created by Claude Code via `TeamCreate`/`Task` tools
- `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` env var required for team features

---

## 4. Risk Awareness

| Risk | POC Approach | Post-POC Mitigation |
|------|-------------|---------------------|
| WebSocket disconnection | Let it fail, user refreshes | Reconnection with exponential backoff |
| Lead agent crashes | Capture session_id, show error in UI | Resume via session_id |
| File read during write | try/except, skip cycle, retry next poll | File locking or inotify |
| SDK filesystem schema change | Pin exact SDK version | Wrap in abstraction layer |
| Lead context fills up | Set max_turns=100, max_budget_usd=5.00 | Summarization / context pruning |
| Optimistic update flicker | Don't remove optimistic updates until filesystem confirms | Versioned state reconciliation |
| Windows file paths | Use `pathlib.Path.home()` throughout | Same |
| No auth | Single user, local only | JWT auth on all endpoints |
| No persistence | State lost on restart | Redis for session/history storage |

---

## 5. Project File Structure (POC)

```
AgentTeam/
├── CLAUDE.md                          # Project conventions for Claude sessions
├── Implementation Plan.md             # This document
├── .env                               # Local environment variables (gitignored)
├── .env.example                       # Template
├── .gitignore
│
├── backend/
│   ├── requirements.txt               # pip install -r requirements.txt
│   ├── app/
│   │   ├── __init__.py
│   │   ├── main.py                    # FastAPI entry point + CORS
│   │   ├── config.py                  # Settings (Pydantic BaseSettings)
│   │   ├── models/
│   │   │   ├── __init__.py
│   │   │   ├── team.py                # LeadAgent, TeamMember, TaskItem, Team models
│   │   │   └── message.py             # WebSocket message models (updated types)
│   │   ├── routers/
│   │   │   ├── __init__.py
│   │   │   ├── teams.py               # Team + war room endpoints
│   │   │   └── websocket.py           # WebSocket endpoint
│   │   └── services/
│   │       ├── __init__.py
│   │       ├── session_manager.py     # Simplified: one lead per team
│   │       ├── ws_hub.py              # WebSocket hub (extended message types)
│   │       ├── agent_orchestrator.py  # Single-lead stream loop + event routing
│   │       ├── claude_client.py       # LeadAgentClient (claude-agent-sdk wrapper)
│   │       └── filesystem_poller.py   # NEW: polls ~/.claude/teams/ and tasks/
│   └── tests/
│       ├── __init__.py
│       ├── conftest.py
│       └── test_agent_orchestrator.py
│
├── frontend/
│   ├── package.json
│   ├── tsconfig.json
│   ├── vite.config.ts                 # Proxy /api + /ws to backend
│   ├── index.html
│   └── src/
│       ├── main.tsx
│       ├── App.tsx
│       ├── components/
│       │   ├── TeamDashboard.tsx       # Simplified spawn screen
│       │   ├── WarRoom.tsx             # NEW: main war room container
│       │   ├── WarRoomHeader.tsx       # NEW: team name, status, cost
│       │   ├── WarRoomLayout.tsx       # NEW: CSS grid layout
│       │   ├── LeadNarrativePanel.tsx  # NEW: wraps StreamView + InterventionInput
│       │   ├── TaskBoard.tsx           # NEW: kanban board (3 columns)
│       │   ├── TaskCard.tsx            # NEW: individual task card
│       │   ├── MessageFeed.tsx         # NEW: inter-agent messages
│       │   ├── MessageItem.tsx         # NEW: single message
│       │   ├── TeamMembersBar.tsx      # NEW: horizontal member chips
│       │   ├── MemberChip.tsx          # NEW: individual member chip
│       │   ├── StreamView.tsx          # REUSED: token streaming display
│       │   ├── TokenRenderer.tsx       # REUSED: character-by-character renderer
│       │   └── InterventionInput.tsx   # REUSED: text input for intervention
│       ├── hooks/
│       │   ├── useWebSocket.ts         # REUSED: WebSocket connection management
│       │   ├── useAgentStream.ts       # REUSED: per-agent stream state (lead only)
│       │   └── useWarRoomState.ts      # NEW: polls war room REST endpoint
│       ├── services/
│       │   └── api.ts                  # REST API client (extended)
│       └── types/
│           └── index.ts                # All TypeScript types (updated)
│
└── ux-wireframe/
    └── index.html                     # UI wireframe prototype (from planning)
```

**Deleted from original POC:** `AgentWorkspace.tsx`, `TabBar.tsx`, `AgentTab.tsx`, `AgentHeader.tsx`, `ModeToggle.tsx`

**What's NOT in the POC:**
- No `Dockerfile`, `docker-compose.yml`, or `nginx.conf`
- No `middleware/` directory (no auth, no rate limiting)
- No `redis_client.py`
- No `user.py` model

---

## 6. Implementation Phases (POC Refactor)

### Phase 1: SDK Swap & Lead Agent
- [ ] Update `requirements.txt`: replace `anthropic` with `claude-agent-sdk`
- [ ] Update `config.py`: remove `anthropic_api_key`, add `claude_permission_mode`, `claude_max_budget_usd`, `claude_max_turns`, `claude_home`
- [ ] Rewrite `claude_client.py` -> `LeadAgentClient` using `ClaudeSDKClient`
- [ ] Rewrite `agent_orchestrator.py` -> single-lead stream loop with event routing
- [ ] Update `models/team.py`: `LeadAgent`, `TeamMember`, `TaskItem`
- [ ] Update `models/message.py`: new WS message types (`lead_token`, `task_update`, `team_message`, `member_status`, `tool_use`)
- [ ] **Milestone: Lead agent starts, streams narrative tokens to WebSocket**

### Phase 2: Filesystem Polling & War Room State
- [ ] Create `services/filesystem_poller.py` — reads `~/.claude/teams/` and `~/.claude/tasks/`
- [ ] Update `services/ws_hub.py` — add new message type senders
- [ ] Simplify `services/session_manager.py` — one lead per team, filesystem-sourced members
- [ ] Add REST endpoint: `GET /api/teams/{team_id}/warroom`
- [ ] Update `routers/teams.py`: simplified spawn (project description + roles), intervention targets lead
- [ ] Wire everything in `main.py`
- [ ] **Milestone: Backend returns authoritative team state via REST, optimistic updates via WS**

### Phase 3: War Room Frontend
- [ ] Delete old tab components: `AgentWorkspace`, `TabBar`, `AgentTab`, `AgentHeader`, `ModeToggle`
- [ ] Create `WarRoom.tsx`, `WarRoomHeader.tsx`, `WarRoomLayout.tsx`
- [ ] Create `LeadNarrativePanel.tsx` (wraps existing `StreamView` + `InterventionInput`)
- [ ] Create `TaskBoard.tsx` + `TaskCard.tsx` (kanban: pending | in_progress | completed)
- [ ] Create `MessageFeed.tsx` + `MessageItem.tsx`
- [ ] Create `TeamMembersBar.tsx` + `MemberChip.tsx`
- [ ] Create `useWarRoomState.ts` hook (polls REST endpoint every 2s)
- [ ] Simplify `TeamDashboard.tsx` (project description + launch button)
- [ ] Update `types/index.ts` with `WarRoomTask`, `AgentMessage`, `TeamMember`, `WarRoomState`
- [ ] Extend `api.ts` with `fetchWarRoomState()`
- [ ] **Milestone: Full War Room UI with lead narrative, task board, message feed, member bar**

### Phase 4: Integration & Polish
- [ ] End-to-end test: launch team -> observe lead narrative -> see tasks appear -> see messages flow
- [ ] Intervention test: send message to lead -> verify lead receives and responds
- [ ] Error handling: lead crash -> UI shows error state
- [ ] Update `.env.example` and documentation
- [ ] **Milestone: Full POC — launch team, observe war room, intervene through lead**

---

## 7. Technology Versions (POC)

| Technology | Version | Purpose |
|------------|---------|---------|
| Python | 3.12+ | Backend runtime |
| FastAPI | 0.115+ | Web framework |
| claude-agent-sdk | 0.1.31+ | Claude Code SDK (replaces `anthropic`) |
| uvicorn | 0.34+ | ASGI server |
| pydantic | 2.0+ | Data validation |
| Node.js | 20 LTS | Frontend build + Claude Code CLI runtime |
| React | 19+ | UI framework |
| TypeScript | 5.5+ | Type safety |
| Vite | 6+ | Build tool + dev server proxy |

**Prerequisites:**
- `claude login` (OAuth authentication for Claude Code CLI)
- Claude Code CLI installed (`npm install -g @anthropic-ai/claude-code`)

**Not needed for POC:** Redis, Docker, nginx, python-jose, `ANTHROPIC_API_KEY`

---

## 8. Environment Variables (POC)

```env
# Backend (.env)
CLAUDE_MODEL=claude-sonnet-4-5-20250929
CLAUDE_PERMISSION_MODE=bypassPermissions
CLAUDE_MAX_BUDGET_USD=5.00
CLAUDE_MAX_TURNS=100
MAX_AGENTS_PER_TEAM=4

# No ANTHROPIC_API_KEY needed — uses claude login OAuth

# Frontend (vite.config.ts proxy handles routing)
# No env vars needed — Vite proxies /api and /ws to localhost:8000
```

---

## 9. Local Development Setup

```bash
# Prerequisites
claude login                  # OAuth authentication (one-time)
claude --version              # Verify Claude Code CLI installed

# Backend
cd backend
python -m venv .venv
.venv\Scripts\activate        # Windows
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000

# Frontend (separate terminal)
cd frontend
npm install
npm run dev                   # Vite dev server on localhost:5173
```

Vite config proxies `/api/*` and `/ws/*` to `localhost:8000` so the frontend just talks to its own dev server.

---

## 10. Key Architecture Decisions

1. **One lead agent, not N independent clients** — the lead orchestrates via Claude Code's built-in team tools
2. **`CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`** env var required — teams are built-in but gated behind feature flag
3. **Hybrid data: stream + filesystem** — stream for real-time narrative, filesystem for authoritative state
4. **Intervention through lead only** — user talks to lead, lead decides how to relay to teammates
5. **2-second polling interval** — adequate for task board/message feed; lead narrative is real-time via WebSocket
6. **No per-agent streaming** — war room shows lead narrative + summarized team activity (SDK only exposes lead stream)
7. **Fail-fast on lead crash** — show error, offer new team creation (capture session_id for future resume)
8. **Team agents, not subagents** — `TeamCreate`/`Task` creates independent peer processes, not child tasks via `AgentDefinition`

---

## 11. Future Enhancements (Post-POC)

Once the POC proves the concept, layer on:
1. **Session resume** via captured `session_id` on lead crash
2. **Redis** for state persistence and pub/sub
3. **JWT authentication**
4. **WebSocket reconnection** with replay buffer
5. **inotify/watchdog** file watching instead of polling
6. **Docker + nginx** for deployment
7. **Agent persona library** (preconfigured team compositions)
8. **Cost tracking dashboard** (per-team, per-session budgets)

---

## 12. Verification Checklist

1. `pip install -r requirements.txt` succeeds
2. `claude login` authenticated, `claude --version` works
3. `uvicorn app.main:app --reload --port 8000` starts
4. `POST /api/teams` with project description starts lead agent
5. WebSocket `/ws/{team_id}` receives lead narrative tokens
6. `GET /api/teams/{team_id}/warroom` returns tasks, messages, members
7. Lead creates team and spawns teammates (visible in narrative + task board)
8. `POST /api/teams/{team_id}/intervene` sends message to lead
9. `npm run dev` frontend shows war room layout with all panels updating

---

*This plan was produced by a coordinated team of AI agents (Librarian, Architect, UX Designer, Critic) and refined through iterative research into Claude Code's team system.*
