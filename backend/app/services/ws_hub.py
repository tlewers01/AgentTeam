"""WebSocket hub for the War Room.

Manages WebSocket connections and sends War Room messages (lead tokens,
task updates, team messages, member status, tool use, errors) over a
single connection per team session. Uses an asyncio.Queue and a background
writer task to drain messages to the client.
"""

import asyncio
import logging
from typing import Any

from fastapi import WebSocket, WebSocketDisconnect

from app.models.message import (
    ErrorData,
    LeadTokenData,
    MemberStatusData,
    StatusData,
    TaskUpdateData,
    TeamMessageData,
    ToolUseData,
    WSMessage,
    WSMessageType,
)

logger = logging.getLogger(__name__)


class WebSocketHub:
    """Manages multiplexed WebSocket connections for War Room teams.

    One WebSocket connection per team session. Messages from the lead agent
    stream and filesystem poller are funneled through a shared asyncio.Queue
    and sent over the single connection.

    Attributes:
        _connections: Mapping of team_id to active WebSocket.
        _queues: Mapping of team_id to the shared outbound message queue.
        _writer_tasks: Mapping of team_id to the background writer task.
    """

    def __init__(self) -> None:
        """Initialize the WebSocket hub with empty connection maps."""
        self._connections: dict[str, WebSocket] = {}
        self._queues: dict[str, asyncio.Queue[WSMessage]] = {}
        self._writer_tasks: dict[str, asyncio.Task[None]] = {}

    async def register(self, team_id: str, websocket: WebSocket) -> None:
        """Register a new WebSocket connection for a team.

        Accepts the WebSocket handshake, creates a message queue,
        and starts a background writer task to drain the queue.

        Args:
            team_id: The unique team session identifier.
            websocket: The FastAPI WebSocket connection to register.
        """
        await websocket.accept()
        self._connections[team_id] = websocket
        self._queues[team_id] = asyncio.Queue()
        self._writer_tasks[team_id] = asyncio.create_task(
            self._writer_loop(team_id)
        )
        logger.info("WebSocket registered for team %s", team_id)

    async def unregister(self, team_id: str) -> None:
        """Unregister and clean up a team's WebSocket connection.

        Cancels the background writer task and removes the connection,
        queue, and task references.

        Args:
            team_id: The team session identifier to clean up.
        """
        if team_id in self._writer_tasks:
            self._writer_tasks[team_id].cancel()
            try:
                await self._writer_tasks[team_id]
            except asyncio.CancelledError:
                pass
            del self._writer_tasks[team_id]

        self._connections.pop(team_id, None)
        self._queues.pop(team_id, None)
        logger.info("WebSocket unregistered for team %s", team_id)

    # ------------------------------------------------------------------
    # War Room message senders
    # ------------------------------------------------------------------

    async def send_lead_token(self, team_id: str, text: str) -> None:
        """Enqueue a lead agent narrative token.

        Args:
            team_id: The team session identifier.
            text: The streamed text chunk from the lead.
        """
        msg = WSMessage(
            type=WSMessageType.LEAD_TOKEN,
            data=LeadTokenData(text=text),
        )
        await self._enqueue(team_id, msg)

    async def send_status(self, team_id: str, status: str) -> None:
        """Enqueue a lead agent status change.

        Args:
            team_id: The team session identifier.
            status: The new status (thinking, idle, error, done).
        """
        msg = WSMessage(
            type=WSMessageType.STATUS,
            data=StatusData(status=status),
        )
        await self._enqueue(team_id, msg)

    async def send_error(self, team_id: str, message: str) -> None:
        """Enqueue an error message.

        Args:
            team_id: The team session identifier.
            message: Human-readable error description.
        """
        msg = WSMessage(
            type=WSMessageType.ERROR,
            data=ErrorData(message=message),
        )
        await self._enqueue(team_id, msg)

    async def send_task_update(self, team_id: str, task_data: dict[str, Any]) -> None:
        """Enqueue an optimistic task board update from stream parsing.

        Args:
            team_id: The team session identifier.
            task_data: Dict with task fields (id, subject, status, owner, etc.)
                from the ToolUseBlock input of TaskCreate/TaskUpdate.
        """
        msg = WSMessage(
            type=WSMessageType.TASK_UPDATE,
            data=TaskUpdateData(
                id=str(task_data.get("taskId", task_data.get("id", ""))),
                subject=str(task_data.get("subject", "")),
                status=str(task_data.get("status", "")),
                owner=str(task_data.get("owner", "")),
                description=str(task_data.get("description", "")),
            ),
        )
        await self._enqueue(team_id, msg)

    async def send_team_message(self, team_id: str, message_data: dict[str, Any]) -> None:
        """Enqueue an inter-agent message event from stream parsing.

        Args:
            team_id: The team session identifier.
            message_data: Dict with message fields (recipient, content, summary)
                from the ToolUseBlock input of SendMessage.
        """
        msg = WSMessage(
            type=WSMessageType.TEAM_MESSAGE,
            data=TeamMessageData(
                sender=str(message_data.get("from", message_data.get("sender", "lead"))),
                recipient=str(message_data.get("recipient", message_data.get("to", ""))),
                summary=str(message_data.get("summary", "")),
            ),
        )
        await self._enqueue(team_id, msg)

    async def send_member_status(
        self, team_id: str, name: str, status: str
    ) -> None:
        """Enqueue a team member status change event.

        Args:
            team_id: The team session identifier.
            name: The member's name.
            status: The new status (spawning, active, idle).
        """
        msg = WSMessage(
            type=WSMessageType.MEMBER_STATUS,
            data=MemberStatusData(name=name, status=status),
        )
        await self._enqueue(team_id, msg)

    async def send_tool_use(
        self, team_id: str, tool_name: str, tool_input: dict[str, Any]
    ) -> None:
        """Enqueue a generic tool use event.

        Args:
            team_id: The team session identifier.
            tool_name: Name of the tool being invoked.
            tool_input: Input parameters passed to the tool.
        """
        msg = WSMessage(
            type=WSMessageType.TOOL_USE,
            data=ToolUseData(name=tool_name, input=tool_input),
        )
        await self._enqueue(team_id, msg)

    # ------------------------------------------------------------------
    # Connection utilities
    # ------------------------------------------------------------------

    def is_connected(self, team_id: str) -> bool:
        """Check if a team has an active WebSocket connection.

        Args:
            team_id: The team session identifier to check.

        Returns:
            True if the team has a registered connection.
        """
        return team_id in self._connections

    # ------------------------------------------------------------------
    # Internal
    # ------------------------------------------------------------------

    async def _enqueue(self, team_id: str, message: WSMessage) -> None:
        """Add a message to the team's outbound queue.

        Silently drops the message if no queue exists for the team.

        Args:
            team_id: The team session identifier.
            message: The WebSocket message to enqueue.
        """
        queue = self._queues.get(team_id)
        if queue is not None:
            await queue.put(message)

    async def _writer_loop(self, team_id: str) -> None:
        """Background task that drains the message queue and sends over WebSocket.

        Runs until cancelled or the WebSocket connection drops. On send
        failure, the connection is cleaned up automatically.

        Args:
            team_id: The team session identifier this writer serves.
        """
        queue = self._queues.get(team_id)
        ws = self._connections.get(team_id)
        if queue is None or ws is None:
            return

        try:
            while True:
                message = await queue.get()
                try:
                    await ws.send_json(message.model_dump(mode="json", by_alias=True))
                except (WebSocketDisconnect, RuntimeError) as exc:
                    logger.warning(
                        "WebSocket send failed for team %s: %s", team_id, exc
                    )
                    break
        except asyncio.CancelledError:
            logger.debug("Writer loop cancelled for team %s", team_id)
            raise
