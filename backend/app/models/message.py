"""WebSocket message envelope models for the War Room.

Defines the standard message format for all WebSocket communication
between the backend and frontend. Messages are team-level (no per-agent
routing); everything flows through the lead agent.
"""

from datetime import datetime, timezone
from enum import Enum
from typing import Any, Union

from pydantic import BaseModel, ConfigDict, Field


class WSMessageType(str, Enum):
    """Valid WebSocket message types for the War Room.

    Attributes:
        LEAD_TOKEN: A chunk of streamed text from the lead agent.
        STATUS: A lead agent status change notification.
        ERROR: An error message.
        TASK_UPDATE: An optimistic task board update from stream parsing.
        TEAM_MESSAGE: An inter-agent message detected from stream parsing.
        MEMBER_STATUS: A team member status change.
        TOOL_USE: A generic tool use event from the lead agent.
    """

    LEAD_TOKEN = "lead_token"
    STATUS = "status"
    ERROR = "error"
    TASK_UPDATE = "task_update"
    TEAM_MESSAGE = "team_message"
    MEMBER_STATUS = "member_status"
    TOOL_USE = "tool_use"


class LeadTokenData(BaseModel):
    """Payload for lead narrative token messages.

    Attributes:
        text: The streamed text chunk from the lead agent.
    """

    text: str


class StatusData(BaseModel):
    """Payload for status-type messages.

    Attributes:
        status: The new status string (thinking, idle, error, done).
    """

    status: str


class ErrorData(BaseModel):
    """Payload for error-type messages.

    Attributes:
        message: Human-readable error description.
    """

    message: str


class TaskUpdateData(BaseModel):
    """Payload for optimistic task board updates from stream parsing.

    Attributes:
        id: Task identifier.
        subject: Task title.
        status: Task status (pending, in_progress, completed).
        owner: Agent assigned to the task.
        description: Task description.
    """

    id: str = ""
    subject: str = ""
    status: str = ""
    owner: str = ""
    description: str = ""


class TeamMessageData(BaseModel):
    """Payload for inter-agent message events.

    Serializes ``sender`` as ``"from"`` and ``recipient`` as ``"to"``
    to match the CLAUDE.md WebSocket contract and frontend types.

    Attributes:
        sender: Agent who sent the message (serialized as ``from``).
        recipient: Agent the message was sent to (serialized as ``to``).
        summary: Short summary of the message.
    """

    model_config = ConfigDict(populate_by_name=True)

    sender: str = Field(default="", serialization_alias="from")
    recipient: str = Field(default="", serialization_alias="to")
    summary: str = ""


class MemberStatusData(BaseModel):
    """Payload for team member status change events.

    Attributes:
        name: The member's name.
        status: The new status (spawning, active, idle).
    """

    name: str
    status: str


class ToolUseData(BaseModel):
    """Payload for generic tool use events.

    Attributes:
        name: The tool name.
        input: The tool input parameters.
    """

    name: str
    input: dict[str, Any] = Field(default_factory=dict)


WSMessageData = Union[
    LeadTokenData,
    StatusData,
    ErrorData,
    TaskUpdateData,
    TeamMessageData,
    MemberStatusData,
    ToolUseData,
]


class WSMessage(BaseModel):
    """Standard WebSocket message envelope for the War Room.

    All messages sent over the WebSocket follow this format.
    No per-agent routing — everything is team-level.

    Attributes:
        type: The message type discriminator.
        data: The message payload, varying by type.
        timestamp: ISO-8601 timestamp of when the message was created.
    """

    type: WSMessageType
    data: WSMessageData
    timestamp: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
