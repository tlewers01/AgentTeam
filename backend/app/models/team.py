"""Team and War Room Pydantic models.

Defines the data structures for the War Room architecture: a single lead
agent orchestrating a team of Claude Code teammates. Filesystem poller
models (WarRoomTask, AgentMessage, TeamMember, WarRoomState) are defined
in ``app.services.filesystem_poller`` and re-exported here for convenience.
"""

from enum import Enum
from uuid import UUID, uuid4

from pydantic import BaseModel, Field


class TeamStatus(str, Enum):
    """Possible states for a team session.

    Attributes:
        PENDING: Team created, lead agent not yet started.
        RUNNING: Lead agent is active and streaming.
        COMPLETED: Lead agent finished (all turns exhausted or stopped).
        ERROR: Lead agent encountered a fatal error.
    """

    PENDING = "pending"
    RUNNING = "running"
    COMPLETED = "completed"
    ERROR = "error"


class LeadAgent(BaseModel):
    """State for the lead agent in a War Room team.

    Attributes:
        session_id: Claude Code SDK session identifier.
        status: Current lifecycle status (idle, thinking, error, done).
        accumulated_text: Lead narrative tokens accumulated for WS catchup.
    """

    session_id: str | None = None
    status: str = "idle"
    accumulated_text: str = ""


class Team(BaseModel):
    """A War Room team session.

    A team consists of a single lead agent (managed by the orchestrator)
    and zero or more teammates (discovered from the filesystem poller).
    The team_name is used as the directory name under ``~/.claude/teams/``.

    Attributes:
        id: Unique identifier for this team session.
        team_name: Claude Code team name (filesystem directory name).
        project_description: The user's project description / initial prompt.
        lead: State of the lead agent.
        status: Current team status.
    """

    id: UUID = Field(default_factory=uuid4)
    team_name: str = ""
    project_description: str = ""
    lead: LeadAgent = Field(default_factory=LeadAgent)
    status: TeamStatus = TeamStatus.PENDING
