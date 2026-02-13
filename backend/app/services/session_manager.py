"""In-memory session manager for War Room teams.

Manages the lifecycle of team sessions: creation, retrieval, and deletion.
Each team has a single lead agent (managed by the orchestrator) and zero
or more teammates (discovered from the filesystem poller). All state is
stored in-memory using a dict protected by asyncio.Lock.
"""

import asyncio
import logging
from uuid import uuid4

from app.models.team import LeadAgent, Team, TeamStatus
from app.services.filesystem_poller import FilesystemPoller, WarRoomState

logger = logging.getLogger(__name__)


class SessionManager:
    """Manages in-memory War Room team sessions.

    Thread-safe via asyncio.Lock. Stores active team sessions keyed by
    team_id string. Each team has an associated filesystem poller that
    reads authoritative state from ``~/.claude/teams/`` and ``~/.claude/tasks/``.

    Attributes:
        _teams: Mapping of team_id to Team instances.
        _pollers: Mapping of team_id to FilesystemPoller instances.
        _lock: Async lock protecting shared state.
    """

    def __init__(self) -> None:
        """Initialize the session manager with empty state."""
        self._teams: dict[str, Team] = {}
        self._pollers: dict[str, FilesystemPoller] = {}
        self._lock = asyncio.Lock()

    async def create_team(
        self,
        project_description: str,
        team_name: str | None = None,
    ) -> Team:
        """Create a new team session with a lead agent placeholder.

        Args:
            project_description: The user's project description / prompt.
            team_name: Optional Claude Code team name. If not provided,
                one is generated from the team UUID.

        Returns:
            The newly created Team in PENDING status.
        """
        team_id = uuid4()
        name = team_name or f"warroom-{str(team_id)[:8]}"

        team = Team(
            id=team_id,
            team_name=name,
            project_description=project_description,
            lead=LeadAgent(),
            status=TeamStatus.PENDING,
        )

        async with self._lock:
            self._teams[str(team_id)] = team

        logger.info("Created team %s (name=%s)", team_id, name)
        return team

    async def get_team(self, team_id: str) -> Team | None:
        """Retrieve a team by its ID.

        Args:
            team_id: The string UUID of the team to retrieve.

        Returns:
            The Team if found, None otherwise.
        """
        async with self._lock:
            return self._teams.get(team_id)

    async def delete_team(self, team_id: str) -> bool:
        """Delete a team session and stop its filesystem poller.

        Args:
            team_id: The string UUID of the team to delete.

        Returns:
            True if the team was found and deleted, False otherwise.
        """
        async with self._lock:
            team = self._teams.pop(team_id, None)
            poller = self._pollers.pop(team_id, None)

        if poller is not None:
            await poller.stop()

        if team is not None:
            logger.info("Deleted team %s", team_id)
            return True
        return False

    async def update_team_status(self, team_id: str, status: TeamStatus) -> None:
        """Update the overall status of a team.

        Args:
            team_id: The string UUID of the team.
            status: The new team status.
        """
        async with self._lock:
            team = self._teams.get(team_id)
            if team is not None:
                team.status = status

    async def update_lead_status(self, team_id: str, status: str) -> None:
        """Update the lead agent's status.

        Args:
            team_id: The string UUID of the team.
            status: The new lead agent status (idle, thinking, error, done).
        """
        async with self._lock:
            team = self._teams.get(team_id)
            if team is not None:
                team.lead.status = status

    async def append_lead_text(self, team_id: str, text: str) -> None:
        """Append streamed text to the lead agent's accumulated output.

        Used for WebSocket catchup when a client reconnects.

        Args:
            team_id: The string UUID of the team.
            text: The text chunk to append.
        """
        async with self._lock:
            team = self._teams.get(team_id)
            if team is not None:
                team.lead.accumulated_text += text

    # ------------------------------------------------------------------
    # Filesystem poller management
    # ------------------------------------------------------------------

    def start_poller(self, team_id: str, team_name: str) -> FilesystemPoller:
        """Create and start a filesystem poller for a team.

        Args:
            team_id: The team session identifier.
            team_name: The Claude Code team name (directory name).

        Returns:
            The started FilesystemPoller instance.
        """
        poller = FilesystemPoller(team_name=team_name)
        poller.start()
        self._pollers[team_id] = poller
        logger.info("Started filesystem poller for team %s (name=%s)", team_id, team_name)
        return poller

    def get_poller(self, team_id: str) -> FilesystemPoller | None:
        """Get the filesystem poller for a team.

        Args:
            team_id: The team session identifier.

        Returns:
            The FilesystemPoller if one exists, None otherwise.
        """
        return self._pollers.get(team_id)

    async def get_warroom_state(self, team_id: str) -> WarRoomState | None:
        """Get the current war room state from the filesystem poller.

        Delegates to the poller's ``get_current_state()`` method for
        authoritative task, message, and member data.

        Args:
            team_id: The team session identifier.

        Returns:
            The current WarRoomState snapshot, or None if no poller exists.
        """
        poller = self._pollers.get(team_id)
        if poller is None:
            return None
        return poller.get_current_state()

    async def stop_all_pollers(self) -> None:
        """Stop all active filesystem pollers.

        Called during application shutdown.
        """
        for team_id, poller in list(self._pollers.items()):
            await poller.stop()
            logger.info("Stopped poller for team %s", team_id)
        self._pollers.clear()
