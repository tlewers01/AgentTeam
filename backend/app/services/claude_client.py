"""Lead Agent Client using claude-agent-sdk.

Wraps the ClaudeSDKClient to provide a focused interface for the War Room's
single lead agent. The lead agent uses Claude Code's built-in team tools
(TeamCreate, Task, SendMessage, TaskCreate, TaskUpdate) to orchestrate
a team of AI teammates.

Authentication is via ``claude login`` OAuth — no ANTHROPIC_API_KEY needed.
Team features require ``CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`` env var.
"""

import logging
from collections.abc import AsyncIterator
from enum import Enum
from typing import Any, Union

from claude_agent_sdk import (
    AssistantMessage,
    ClaudeAgentOptions,
    ClaudeSDKClient,
    ResultMessage,
    SystemMessage,
    TextBlock,
    ToolResultBlock,
    ToolUseBlock,
)
from claude_agent_sdk.types import StreamEvent

from app.config import Settings

logger = logging.getLogger(__name__)

# Team-related tool names the lead agent uses to orchestrate teammates.
TEAM_TOOL_NAMES = frozenset({
    "TeamCreate",
    "Task",
    "SendMessage",
    "TaskCreate",
    "TaskUpdate",
    "TaskList",
    "TaskGet",
})


class LeadAgentState(Enum):
    """Lifecycle states for the lead agent session."""

    IDLE = "idle"
    INITIALIZING = "initializing"
    READY = "ready"
    PROCESSING = "processing"
    ERROR = "error"
    TERMINATED = "terminated"


class ParsedStreamMessage:
    """Normalized message emitted by the lead agent stream.

    Provides a uniform envelope so the orchestrator doesn't need to
    import or inspect raw SDK types.

    Attributes:
        kind: Discriminator for the message type.
        data: Payload whose shape depends on ``kind``.
    """

    __slots__ = ("kind", "data")

    def __init__(self, kind: str, data: dict[str, Any]) -> None:
        self.kind = kind
        self.data = data

    def __repr__(self) -> str:
        return f"ParsedStreamMessage(kind={self.kind!r}, data_keys={list(self.data)})"


class LeadAgentClient:
    """Async wrapper around ``ClaudeSDKClient`` for the War Room lead agent.

    Manages a single SDK session whose lead agent orchestrates a team of
    Claude Code teammates. Provides methods to start the session, stream
    parsed messages, send user interventions, and shut down.

    The stream yields ``ParsedStreamMessage`` objects with the following
    ``kind`` values:

    * ``"text"`` — lead narrative token (``data["text"]``)
    * ``"tool_use"`` — lead used a tool (``data["name"]``, ``data["input"]``,
      ``data["id"]``)
    * ``"tool_result"`` — tool execution result (``data["tool_use_id"]``,
      ``data["content"]``, ``data["is_error"]``)
    * ``"result"`` — turn completed (``data["subtype"]``, ``data["usage"]``,
      ``data["duration_ms"]``, ``data["is_error"]``, ``data["session_id"]``)
    * ``"system"`` — SDK system event (``data["subtype"]``, ``data["message"]``,
      ``data["raw"]``)
    * ``"stream_event"`` — real-time token delta (``data["event"]``)
    * ``"error"`` — an exception occurred (``data["error"]``,
      ``data["error_type"]``)

    Attributes:
        state: Current lifecycle state of the lead agent session.
        session_id: Claude Code SDK session identifier (captured on init).
    """

    def __init__(self, settings: Settings) -> None:
        """Initialize the lead agent client.

        Args:
            settings: Application settings with Claude SDK configuration.
        """
        self._settings = settings
        self._client: ClaudeSDKClient | None = None
        self.state = LeadAgentState.IDLE
        self.session_id: str | None = None

    async def start_session(self, system_prompt: str | None = None) -> None:
        """Create the SDK client, connect, and transition to READY.

        Args:
            system_prompt: Optional system prompt for the lead agent. If
                provided, instructs the lead to use team tools for
                orchestration.

        Raises:
            RuntimeError: If a session is already active or connection fails.
        """
        if self._client is not None:
            raise RuntimeError("Lead agent session already active")

        self.state = LeadAgentState.INITIALIZING
        logger.info("Starting lead agent session (model=%s)", self._settings.claude_model)

        try:
            options_kwargs: dict[str, Any] = {
                "permission_mode": self._settings.claude_permission_mode,
                "include_partial_messages": True,
                "model": self._settings.claude_model,
                "max_budget_usd": self._settings.claude_max_budget_usd,
                "max_turns": self._settings.claude_max_turns,
                "env": {"CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS": "1"},
            }
            if self._settings.claude_cwd:
                options_kwargs["cwd"] = str(self._settings.claude_cwd)
            if system_prompt:
                options_kwargs["system_prompt"] = system_prompt

            options = ClaudeAgentOptions(**options_kwargs)
            self._client = ClaudeSDKClient(options=options)
            await self._client.__aenter__()

            self.state = LeadAgentState.READY
            logger.info("Lead agent session ready")

        except Exception as exc:
            self.state = LeadAgentState.ERROR
            logger.error("Failed to start lead agent session: %s", exc)
            raise RuntimeError(f"Failed to start lead agent session: {exc}") from exc

    async def send_message(self, prompt: str) -> None:
        """Send a user message (or intervention) to the lead agent.

        The response is consumed via ``receive_stream()``.

        Args:
            prompt: The message text to send to the lead.

        Raises:
            RuntimeError: If the session is not in READY state.
        """
        if self._client is None:
            raise RuntimeError("Lead agent session not started")
        if self.state != LeadAgentState.READY:
            raise RuntimeError(
                f"Cannot send message in state {self.state.value}; wait for current turn to finish"
            )

        self.state = LeadAgentState.PROCESSING
        logger.info("Sending message to lead agent (%d chars)", len(prompt))

        try:
            await self._client.query(prompt)
        except Exception as exc:
            self.state = LeadAgentState.ERROR
            raise RuntimeError(f"Failed to send message to lead agent: {exc}") from exc

    async def receive_stream(self) -> AsyncIterator[ParsedStreamMessage]:
        """Iterate over parsed messages from the lead agent's current turn.

        Yields ``ParsedStreamMessage`` objects until a final ``ResultMessage``
        is received, at which point the session transitions back to READY.

        Yields:
            Parsed stream messages (text, tool_use, tool_result, result,
            system, stream_event, or error).

        Raises:
            RuntimeError: If the session has no active client.
        """
        if self._client is None:
            raise RuntimeError("Lead agent session not started")

        try:
            async for message in self._client.receive_response():
                parsed = self._parse_message(message)
                if parsed is not None:
                    for msg in parsed:
                        yield msg
        except Exception as exc:
            self.state = LeadAgentState.ERROR
            logger.error("Stream error: %s", exc)
            yield ParsedStreamMessage(
                kind="error",
                data={"error": str(exc), "error_type": type(exc).__name__},
            )
        finally:
            if self.state not in (LeadAgentState.ERROR, LeadAgentState.TERMINATED):
                self.state = LeadAgentState.READY

    async def interrupt(self) -> None:
        """Interrupt the lead agent's current turn.

        Used before sending an intervention message so the lead stops its
        current output and processes the new user input.
        """
        if self._client is None:
            return
        try:
            await self._client.interrupt()
            logger.info("Lead agent interrupted")
        except Exception as exc:
            logger.warning("Interrupt failed: %s", exc)

    async def stop(self) -> None:
        """Gracefully terminate the lead agent session."""
        self.state = LeadAgentState.TERMINATED
        if self._client is not None:
            try:
                await self._client.__aexit__(None, None, None)
            except Exception as exc:
                error_str = str(exc)
                if "cancel scope" not in error_str.lower():
                    logger.error("Error closing SDK client: %s", exc)
            finally:
                self._client = None
        logger.info("Lead agent session stopped")

    @property
    def is_active(self) -> bool:
        """Whether the session is initialized and usable."""
        return self.state in (LeadAgentState.READY, LeadAgentState.PROCESSING)

    @property
    def is_processing(self) -> bool:
        """Whether a turn is currently being processed."""
        return self.state == LeadAgentState.PROCESSING

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    def _parse_message(
        self, message: Union[AssistantMessage, SystemMessage, ResultMessage, StreamEvent, Any]
    ) -> list[ParsedStreamMessage] | None:
        """Convert a raw SDK message into one or more ``ParsedStreamMessage`` objects.

        Only lead-agent messages (``parent_tool_use_id is None``) are emitted
        for narrative text blocks. Tool use/result blocks are always emitted
        so the orchestrator can detect team operations regardless of origin.

        Args:
            message: A raw message from ``ClaudeSDKClient.receive_response()``.

        Returns:
            A list of parsed messages, or ``None`` if the message should be
            skipped.
        """
        results: list[ParsedStreamMessage] = []

        if isinstance(message, AssistantMessage):
            is_lead = getattr(message, "parent_tool_use_id", None) is None
            for block in message.content:
                if isinstance(block, TextBlock) and is_lead:
                    results.append(
                        ParsedStreamMessage(kind="text", data={"text": block.text})
                    )
                elif isinstance(block, ToolUseBlock):
                    results.append(
                        ParsedStreamMessage(
                            kind="tool_use",
                            data={
                                "name": block.name,
                                "input": block.input if isinstance(block.input, dict) else {},
                                "id": block.id,
                                "is_team_tool": block.name in TEAM_TOOL_NAMES,
                            },
                        )
                    )
                elif isinstance(block, ToolResultBlock):
                    content = None
                    if hasattr(block, "content") and block.content:
                        if isinstance(block.content, list) and block.content:
                            first = block.content[0]
                            if isinstance(first, dict):
                                content = first.get("text")
                            elif hasattr(first, "text"):
                                content = first.text
                        elif isinstance(block.content, str):
                            content = block.content
                    results.append(
                        ParsedStreamMessage(
                            kind="tool_result",
                            data={
                                "tool_use_id": block.tool_use_id,
                                "content": content,
                                "is_error": getattr(block, "is_error", False),
                            },
                        )
                    )

        elif isinstance(message, StreamEvent):
            results.append(
                ParsedStreamMessage(kind="stream_event", data={"event": message.event})
            )

        elif isinstance(message, ResultMessage):
            # Capture session_id from the result
            msg_session_id = getattr(message, "session_id", None)
            if msg_session_id and not self.session_id:
                self.session_id = msg_session_id
                logger.info("Captured session_id: %s", self.session_id)

            is_final = message.subtype in ("complete", "stopped", "error", "success", None)
            results.append(
                ParsedStreamMessage(
                    kind="result",
                    data={
                        "subtype": message.subtype,
                        "is_error": message.is_error,
                        "duration_ms": message.duration_ms,
                        "usage": message.usage,
                        "session_id": msg_session_id,
                        "is_final": is_final,
                    },
                )
            )
            if is_final:
                self.state = LeadAgentState.READY
                logger.info("Turn complete (subtype=%s)", message.subtype)

        elif isinstance(message, SystemMessage):
            subtype = getattr(message, "subtype", None)
            raw_data = None
            msg_text = subtype or ""
            if hasattr(message, "data") and message.data:
                if isinstance(message.data, dict):
                    raw_data = message.data
                    msg_text = (
                        message.data.get("message")
                        or message.data.get("text")
                        or str(message.data)
                    )
                    # Capture session_id from init
                    if subtype == "init" and "session_id" in message.data:
                        if not self.session_id:
                            self.session_id = message.data["session_id"]
                            logger.info("Captured session_id from init: %s", self.session_id)
                else:
                    msg_text = str(message.data)

            results.append(
                ParsedStreamMessage(
                    kind="system",
                    data={"subtype": subtype, "message": msg_text, "raw": raw_data},
                )
            )

        return results if results else None
