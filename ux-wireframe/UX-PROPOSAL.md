# AgentTeam — UX Proposal & Design Specification

## Executive Summary

This document defines the complete UX architecture for the AgentTeam web chat application, where users interact with a team of AI agents through a real-time "Mission Control" interface. The design prioritizes **observability** (watching agents think), **minimal friction** (spectate by default, intervene when needed), and **clarity** (always know what every agent is doing).

---

## 1. Framework Choice: React + Vite

### Recommendation: **React 18+ with Vite**

**Rationale:**

| Criterion | React | Streamlit | Svelte |
|---|---|---|---|
| Real-time WebSocket handling | Excellent — hooks, suspense, concurrent rendering | Poor — polling-based, full re-renders | Good |
| Multi-tab/panel dynamic UI | Excellent — component composition, portals | Very poor — linear layout only | Good |
| Token streaming rendering | Excellent — fine-grained state, memo optimization | Unusable for streaming | Good |
| Developer ecosystem | Massive — Zustand, React Query, Framer Motion | Limited | Growing |
| Production readiness | Battle-tested at scale | Prototyping only | Moderate |

**Why NOT Streamlit:** Streamlit re-renders the entire page on state change. Token streaming at 50+ tokens/sec across 5 agents would create unusable flickering. Streamlit has no concept of tabs, panels, or modals needed for this UI. It is a prototyping tool, not a production frontend framework.

**Why NOT plain Svelte:** While performant, Svelte's ecosystem for complex real-time UIs (state management, animation libraries, component libraries) is less mature. React's concurrent features and Suspense boundaries handle the multi-stream rendering challenge more elegantly.

**Key React Libraries:**
- **Zustand** — Lightweight global state for agent states, messages, mode toggles
- **React Query / TanStack Query** — Server state management, WebSocket integration
- **Framer Motion** — Smooth animations for tab transitions, message streaming
- **react-virtuoso** — Virtualized scrolling for long conversation histories
- **Tailwind CSS** — Utility-first styling matching the design system

---

## 2. User Journey Flow

### 2.1 Entry & Team Spawning

```
Landing Page --> [+ Spawn Team] Button --> Spawn Configuration Modal --> Team Launches --> Dashboard View
```

**Spawn Flow:**
1. User lands on the Dashboard (empty state shows a prominent "Spawn Team" CTA)
2. Clicking "Spawn Team" opens a **configuration modal** with:
   - **Task description** — free-text describing what the team should accomplish
   - **Team preset** — pre-configured agent compositions (Full Stack Dev, Research Team, Code Review, Custom)
   - **Starting mode** — Spectator (default) or Intervention
3. On "Launch Team," the backend spawns agent processes and the Dashboard populates in real-time as agents come online
4. Each agent card animates in with a staggered reveal as it connects

### 2.2 Navigation Model

The app uses a **two-level navigation** pattern:

- **Level 1 — Dashboard**: Overview of all agents, stats, activity feed
- **Level 2 — Agent Tab View**: Deep-dive into a single agent with tab strip for switching

Users click an agent card on the Dashboard to enter the Agent Tab View. A back arrow returns to the Dashboard. The tab strip allows switching between agents without returning to the Dashboard.

### 2.3 Tab Appearance Model

Tabs appear **dynamically in a horizontal tab strip** at the top of the Agent Tab View. This was chosen over:
- **Browser tabs** — No control over styling, no inter-tab state sharing
- **Floating panels** — Too chaotic with 5+ agents, hard to organize
- **Sidebar navigation** — Wastes horizontal space needed for conversation content

The tab strip auto-scrolls horizontally when agents exceed the viewport width. Each tab shows the agent's avatar, name, and a color-coded status dot.

---

## 3. Tab Design — Individual Agent View

Each agent tab contains three zones:

### 3.1 Conversation Stream (Main Area)

- **Real-time token streaming**: Text appears character-by-character with a blinking cursor, giving the visceral feel of watching the agent "think"
- **Streaming speed indicator**: Shows tokens/minute rate in a subtle footer below the active message
- **Message types**:
  - **Agent messages** — Left-aligned, with agent avatar and accent color
  - **User interventions** — Right-aligned, distinct background color (indigo tint)
  - **System messages** — Center-aligned, muted styling (task assignments, status changes)
- **Conversation history** scrolls with virtualized rendering (react-virtuoso) to handle thousands of messages without performance degradation

### 3.2 Agent Identity Bar (Top)

- Agent avatar (colored square with initial letter, unique per agent)
- Agent name and role subtitle
- Live status badge with animated indicator:
  - **Active** (green pulse) — Agent is generating output
  - **Thinking** (yellow static) — Agent is processing but not yet streaming
  - **Waiting** (blue static) — Agent is blocked on another agent or task
  - **Idle** (gray) — Agent has no current task
  - **Error** (red) — Agent encountered a failure
- **Mode toggle switch** — Spectator / Intervene pill toggle (right-aligned)

### 3.3 Detail Sidebar (Right Panel, collapsible on smaller screens)

- **Agent Stats**: Token counts (in/out), duration, estimated cost
- **Tool Calls**: Live list of tools the agent has invoked (with success/running/error status)
- **Inter-Agent Messages**: Chronological feed of messages this agent has sent/received from other agents

---

## 4. Spectator vs. Intervention Modes

### 4.1 Spectator Mode (Default)

- **Read-only view** — No input field visible
- **Visual indicator**: A subtle indigo banner at the bottom: "SPECTATOR MODE — Watching agent work in real-time"
- **Spectator toggle** is highlighted (indigo pill)
- The conversation streams automatically; user just watches
- This is the default because most of the time users want to observe, not interfere

### 4.2 Intervention Mode

- **Input field appears** at the bottom — textarea with send button
- **Visual indicator**: The mode toggle switches to amber "Intervene" pill
- **Input placeholder**: "Guide the agent... (Shift+Enter for newline)"
- User messages appear right-aligned with distinct styling so they're visually separated from agent output
- After sending an intervention, the agent acknowledges and adjusts its behavior

### 4.3 Mode Toggle UX

The mode switch is a **pill toggle** in the agent header bar:
```
[ Spectator | Intervene ]
```
- Clicking "Intervene" immediately shows the input field
- Clicking "Spectator" hides it and shows the spectator banner
- **Per-agent independent**: User can intervene on one agent while spectating all others
- The Dashboard cards show each agent's current mode (Spectating/Intervening badges)

### 4.4 Mixed Mode Support

The system explicitly supports mixed modes:
- Dashboard shows per-agent mode badges so the user always knows which agents they're actively guiding
- The Activity Feed on the Dashboard logs all interventions across agents
- A global mode indicator in the stats bar shows the user's overall posture

---

## 5. Inter-Agent Communication Display

Agent-to-agent messages are displayed in **three locations** for full visibility:

### 5.1 Activity Feed (Dashboard Sidebar)

- Chronological feed showing ALL inter-agent messages across the team
- Format: `Coder -> Architect: "Should WebSocket handlers use..."`
- Color-coded by sender's accent color
- Clicking an activity item navigates to that agent's tab

### 5.2 Agent Detail Panel (Agent Tab Sidebar)

- Shows only messages involving the currently-viewed agent
- Threaded display with sender, recipient, timestamp, and message preview
- Left border colored by sender's accent color for quick scanning

### 5.3 Inline System Messages (Conversation Stream)

- When another agent sends a message TO the currently-viewed agent, it appears as a system message in the conversation stream
- Format: `[Researcher -> This Agent] "SDK supports SendMessage for inter-agent comms..."`
- This ensures the user sees the full context of what influenced the agent's decisions

---

## 6. Responsive Design Strategy

### Desktop (1200px+)
- Full layout: Dashboard grid with activity sidebar, Agent tab with detail panel
- All panels visible simultaneously

### Tablet (768px - 1200px)
- Dashboard: Activity sidebar collapses (accessible via a toggle button)
- Agent Tab: Detail panel collapses to a slide-out drawer
- Tab strip becomes scrollable

### Mobile (< 768px)
- Dashboard: Single-column agent cards, stats bar wraps
- Agent Tab: Full-width conversation, detail panel accessible via bottom sheet
- Tab strip: Horizontally scrollable with larger touch targets
- Mode toggle remains accessible in the header
- **Note**: Mobile is a secondary target. The primary UX is desktop/laptop for developers watching agent teams work.

---

## 7. Wireframe Reference

A fully interactive HTML wireframe has been created at:

**`ux-wireframe/index.html`**

The wireframe demonstrates:
- Dashboard view with agent cards, stats bar, and activity feed
- Agent tab view with conversation streaming, mode toggle, and detail panel
- Spawn team modal with configuration options
- Spectator/Intervention mode switching
- Tab strip navigation between agents
- Responsive breakpoints

### Design System Summary

| Element | Choice | Rationale |
|---|---|---|
| **Theme** | Dark "Mission Control" | Reduces eye strain during long monitoring sessions; conveys technical seriousness |
| **Primary font** | DM Sans | Clean, modern sans-serif for body text |
| **Mono font** | JetBrains Mono | Developer-familiar for code, stats, and technical labels |
| **Display font** | Instrument Serif | Distinctive serif for branding; creates contrast with mono elements |
| **Agent colors** | 5 distinct hues (green, blue, yellow, red, purple) | Instantly distinguishable; consistent across all views |
| **Spectator accent** | Indigo (#6366f1) | Calm, observational |
| **Intervention accent** | Amber (#f59e0b) | Warm, attention-drawing — signals active engagement |
| **Background** | Deep dark (#0a0b0f) with subtle noise texture | Creates depth; the noise prevents the "flat digital" feel |

---

## 8. Key Interaction Patterns

### 8.1 Agent Card Click (Dashboard -> Agent Tab)
1. User clicks agent card
2. View transitions to Agent Tab View (smooth crossfade)
3. Clicked agent's tab is active in the tab strip
4. Conversation auto-scrolls to latest message

### 8.2 Token Streaming Animation
1. New tokens arrive via SSE
2. Text appends character-by-character with a blinking cursor
3. Smooth auto-scroll keeps latest content visible
4. Streaming speed counter updates in real-time
5. When streaming completes, cursor disappears and message finalizes

### 8.3 Agent Status Transitions
1. Status changes animate smoothly (color transitions)
2. Dashboard card and tab strip dot update simultaneously
3. Activity feed logs the transition
4. "Thinking" status shows a subtle loading animation

### 8.4 Intervention Flow
1. User toggles to Intervention mode
2. Input field slides in from bottom
3. User types and sends message
4. Message appears right-aligned in conversation
5. Agent acknowledges (visible in stream)
6. User can toggle back to Spectator to watch the result

---

## 9. Technical UX Considerations

### 9.1 WebSocket Connection Management
- Single WebSocket connection multiplexed across all agents (per Architect's recommendation)
- Reconnection with exponential backoff on disconnect
- Visual indicator when connection is lost (top banner: "Reconnecting...")

### 9.2 Performance
- Virtualized message lists (react-virtuoso) for conversations with 1000+ messages
- Debounced token streaming renders (batch 3-5 tokens per frame)
- Lazy-load agent detail panels until tab is activated
- Web Workers for message parsing if needed

### 9.3 State Management
- Zustand store with slices per agent
- Each agent's conversation, status, and mode stored independently
- Optimistic UI updates for interventions (show message immediately, confirm via server)

---

## 10. Future Considerations (Not in MVP)

- **Agent topology visualization** — Graph view showing agent relationships and message flow
- **Playback mode** — Replay a completed session at variable speed
- **Multi-team support** — Run multiple agent teams simultaneously
- **Keyboard shortcuts** — Quick-switch between agents (Ctrl+1..5), toggle mode (Ctrl+M)
- **Notification system** — Desktop notifications when agents need attention or encounter errors
