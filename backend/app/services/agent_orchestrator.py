"""Agent orchestrator for single-lead stream loop.

Manages the lifecycle of the War Room's lead agent: starting the session,
running the main stream loop that parses lead narrative and team events,
handling user interventions, and shutting down.

The lead agent uses Claude Code's built-in team tools (TeamCreate, Task,
SendMessage, TaskCreate, TaskUpdate) to orchestrate teammates. This
orchestrator parses those tool invocations from the stream and pushes
optimistic updates to connected frontends via the WebSocket hub.
"""

import asyncio
import logging

from app.config import Settings
from app.services.claude_client import LeadAgentClient, LeadAgentState, ParsedStreamMessage
from app.services.ws_hub import WebSocketHub

logger = logging.getLogger(__name__)

# Default system prompt template for the lead agent.
# {team_name} is replaced with the actual Claude Code team name at runtime
# so the poller and the lead agent use the same directory.
DEFAULT_LEAD_SYSTEM_PROMPT = """\
You are the lead agent in a Project War Room. You orchestrate a team of AI \
teammates to accomplish a software engineering project.

IMPORTANT: When creating your team, you MUST use the team name "{team_name}". \
Do not choose a different name.

Your workflow:
1. Analyze the project description and break it into tasks using TaskCreate.
2. Create a team named "{team_name}" using TeamCreate.
3. Spawn teammates using the Task tool with team_name="{team_name}".
4. Assign tasks to teammates using TaskUpdate (set owner).
5. Monitor progress by reading task status and messages.
6. Coordinate by sending messages to teammates via SendMessage.
7. Report progress and results back to the user.

Always use the built-in team tools (TaskCreate, TaskUpdate, TaskList, \
SendMessage, Task) to coordinate work. Do not try to do all the work yourself \
— delegate to teammates and synthesize their output.
"""


class AgentOrchestrator:
    """Manages the lead agent's stream loop and routes events to the WebSocket hub.

    The orchestrator owns a single ``LeadAgentClient`` instance. When
    ``run_team()`` is called it sends the initial project prompt and
    enters the main stream loop. Each ``ParsedStreamMessage`` is classified
    and dispatched:

    * ``text`` -> ``ws_hub.send_lead_token()``
    * ``tool_use`` with team tool -> ``ws_hub.send_task_update()`` /
      ``send_team_message()`` / ``send_member_status()``
    * ``tool_use`` (any) -> ``ws_hub.send_tool_use()``
    * ``result`` -> ``ws_hub.send_status()``
    * ``error`` -> ``ws_hub.send_error()``

    Attributes:
        _settings: Application configuration.
        _ws_hub: WebSocket hub for pushing messages to frontends.
        _lead_client: The lead agent SDK client (created per team).
        _stream_task: Background asyncio task running the stream loop.
    """

    def __init__(self, settings: Settings, ws_hub: WebSocketHub) -> None:
        """Initialize the orchestrator.

        Args:
            settings: Application settings for SDK configuration.
            ws_hub: WebSocket hub for sending messages to connected clients.
        """
        self._settings = settings
        self._ws_hub = ws_hub
        self._lead_client: LeadAgentClient | None = None
        self._stream_task: asyncio.Task[None] | None = None
        self._team_id: str | None = None

    @property
    def lead_client(self) -> LeadAgentClient | None:
        """The current lead agent client, if any."""
        return self._lead_client

    @property
    def is_running(self) -> bool:
        """Whether the lead agent stream loop is currently active."""
        return (
            self._stream_task is not None
            and not self._stream_task.done()
        )

    async def run_team(
        self,
        team_id: str,
        project_prompt: str,
        team_name: str | None = None,
        system_prompt: str | None = None,
    ) -> None:
        """Start the lead agent and kick off the main stream loop.

        Creates a ``LeadAgentClient``, starts its session, sends the project
        prompt, and launches a background task that consumes the stream.

        Args:
            team_id: Unique identifier for this team session.
            project_prompt: The user's project description / initial prompt.
            team_name: Claude Code team name (used in system prompt so the
                lead creates the team with the correct name for filesystem
                polling).
            system_prompt: Optional override for the lead agent's system prompt.
                Defaults to ``DEFAULT_LEAD_SYSTEM_PROMPT``.

        Raises:
            RuntimeError: If a team is already running on this orchestrator.
        """
        if self.is_running:
            raise RuntimeError("A team is already running on this orchestrator")

        self._team_id = team_id
        self._lead_client = LeadAgentClient(self._settings)

        # Format the team name into the system prompt so the lead agent
        # creates the Claude Code team with the name our poller expects.
        name = team_name or f"warroom-{team_id[:8]}"
        prompt = system_prompt or DEFAULT_LEAD_SYSTEM_PROMPT.format(team_name=name)
        await self._lead_client.start_session(system_prompt=prompt)

        # Send the project prompt to the lead
        await self._lead_client.send_message(project_prompt)

        # Notify frontend that lead is thinking
        await self._ws_hub.send_status(team_id, "thinking")

        # Launch the stream loop as a background task
        self._stream_task = asyncio.create_task(
            self._stream_loop(team_id),
            name=f"lead-stream-{team_id}",
        )
        logger.info("Lead agent stream started for team %s", team_id)

    async def intervene(self, team_id: str, message: str) -> None:
        """Send a user intervention to the lead agent.

        If the lead is currently processing, interrupts it first. Sends
        the user's message and starts consuming the new response stream.

        Args:
            team_id: The team session identifier.
            message: The user's intervention message text.

        Raises:
            RuntimeError: If no lead client exists for this team.
        """
        if self._lead_client is None:
            raise RuntimeError("No lead agent running")

        # Interrupt if currently processing
        if self._lead_client.is_processing:
            await self._lead_client.interrupt()
            # Wait briefly for the current stream to wind down
            if self._stream_task and not self._stream_task.done():
                try:
                    await asyncio.wait_for(
                        asyncio.shield(self._stream_task), timeout=3.0
                    )
                except asyncio.TimeoutError:
                    logger.warning("Stream task did not finish within timeout after interrupt")

        # Wait for the lead to be ready
        for _ in range(20):  # Up to 2 seconds
            if self._lead_client.state == LeadAgentState.READY:
                break
            await asyncio.sleep(0.1)

        # Send the intervention
        await self._lead_client.send_message(message)
        await self._ws_hub.send_status(team_id, "thinking")

        # Launch a new stream loop
        self._stream_task = asyncio.create_task(
            self._stream_loop(team_id),
            name=f"lead-stream-{team_id}-intervention",
        )
        logger.info("Intervention sent to lead for team %s", team_id)

    async def cancel_team(self, team_id: str) -> None:
        """Stop the lead agent and cancel the stream loop.

        Args:
            team_id: The team session identifier.
        """
        if self._stream_task and not self._stream_task.done():
            self._stream_task.cancel()
            try:
                await self._stream_task
            except asyncio.CancelledError:
                pass
            self._stream_task = None

        if self._lead_client is not None:
            await self._lead_client.stop()
            self._lead_client = None

        self._team_id = None
        await self._ws_hub.send_status(team_id, "done")
        logger.info("Team %s cancelled", team_id)

    # ------------------------------------------------------------------
    # Stream loop
    # ------------------------------------------------------------------

    async def _stream_loop(self, team_id: str) -> None:
        """Main loop that consumes the lead agent's stream and routes events.

        Iterates over ``ParsedStreamMessage`` objects from the lead client
        and dispatches each to the appropriate ws_hub method.

        Args:
            team_id: The team session identifier.
        """
        if self._lead_client is None:
            return

        try:
            async for msg in self._lead_client.receive_stream():
                await self._dispatch_message(team_id, msg)
        except asyncio.CancelledError:
            logger.info("Stream loop cancelled for team %s", team_id)
            raise
        except Exception as exc:
            logger.error("Stream loop error for team %s: %s", team_id, exc)
            await self._ws_hub.send_error(team_id, str(exc))

    async def _dispatch_message(self, team_id: str, msg: ParsedStreamMessage) -> None:
        """Route a single parsed message to the appropriate ws_hub sender.

        Args:
            team_id: The team session identifier.
            msg: The parsed message from the lead agent stream.
        """
        if msg.kind == "text":
            await self._ws_hub.send_lead_token(team_id, msg.data["text"])

        elif msg.kind == "tool_use":
            tool_name = msg.data["name"]
            tool_input = msg.data.get("input", {})

            # Always broadcast the raw tool_use event
            await self._ws_hub.send_tool_use(team_id, tool_name, tool_input)

            # Route team-specific tools to specialized senders
            if tool_name in ("TaskCreate", "TaskUpdate"):
                await self._ws_hub.send_task_update(team_id, tool_input)
            elif tool_name == "SendMessage":
                await self._ws_hub.send_team_message(team_id, tool_input)
            elif tool_name == "Task":
                # A teammate is being spawned
                member_name = tool_input.get("name", tool_input.get("description", "unknown"))
                await self._ws_hub.send_member_status(team_id, member_name, "spawning")

        elif msg.kind == "tool_result":
            # Tool results are informational; no specialized WS message needed.
            pass

        elif msg.kind == "result":
            if msg.data.get("is_final"):
                status = "error" if msg.data.get("is_error") else "idle"
                await self._ws_hub.send_status(team_id, status)

        elif msg.kind == "stream_event":
            # Real-time token delta — could be forwarded for even smoother
            # streaming in the future. Currently the "text" messages from
            # AssistantMessage are sufficient.
            pass

        elif msg.kind == "system":
            # System messages (e.g., init) are informational for the backend.
            subtype = msg.data.get("subtype")
            if subtype == "init":
                logger.info("Lead agent initialized (session=%s)", msg.data.get("raw", {}).get("session_id"))

        elif msg.kind == "error":
            await self._ws_hub.send_error(team_id, msg.data.get("error", "Unknown error"))
