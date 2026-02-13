"""Filesystem poller for Claude Code team state.

Polls Claude Code's filesystem directories for authoritative team state:
- ``~/.claude/teams/{team_name}/config.json`` for team members
- ``~/.claude/teams/{team_name}/inboxes/{agent}.json`` for inter-agent messages
- ``~/.claude/tasks/{team_name}/{id}.json`` for task board state

Uses ``st_mtime`` for cheap change detection, diffs against the last known state,
and exposes the current snapshot via ``get_current_state()``.
"""

import asyncio
import json
import logging
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# War Room Pydantic models (authoritative filesystem state)
# ---------------------------------------------------------------------------


class WarRoomTask(BaseModel):
    """A single task from the Claude Code task board.

    Serializes ``blocked_by`` as ``blockedBy`` to match the frontend contract.

    Attributes:
        id: Task identifier (string, e.g. "1", "2").
        subject: Brief imperative title of the task.
        status: Task status (pending, in_progress, completed).
        owner: Agent name who owns this task, if assigned.
        blocked_by: Task IDs that must complete before this one can start.
    """

    model_config = ConfigDict(populate_by_name=True)

    id: str
    subject: str = ""
    status: str = "pending"
    owner: str | None = None
    blocked_by: list[str] = Field(default_factory=list, serialization_alias="blockedBy")


class AgentMessage(BaseModel):
    """An inter-agent message read from an inbox file.

    Field names match the frontend ``AgentMessage`` interface:
    ``sender`` serializes as ``from``, ``inbox`` serializes as ``to``,
    ``text`` serializes as ``content``.

    Attributes:
        id: Unique message identifier (generated from inbox + index).
        sender: The agent who sent the message (serialized as ``from``).
        inbox: The agent whose inbox contains this message (serialized as ``to``).
        summary: Short summary of the message.
        text: Full message text (serialized as ``content``).
        timestamp: ISO-8601 timestamp of when the message was sent.
    """

    model_config = ConfigDict(populate_by_name=True)

    id: str = ""
    sender: str = Field(default="", serialization_alias="from")
    inbox: str = Field(default="", serialization_alias="to")
    summary: str = ""
    text: str = Field(default="", serialization_alias="content")
    timestamp: str = ""


class TeamMember(BaseModel):
    """A team member from config.json.

    ``agent_type`` serializes as ``role`` to match the frontend contract.
    ``status`` defaults to ``"active"`` (filesystem has no status field;
    presence in config means the member exists and is presumed active).

    Attributes:
        name: Human-readable agent name.
        agent_type: Type of agent (serialized as ``role``).
        status: Member status (default "active").
        current_task: Currently assigned task subject (serialized as ``currentTask``).
        color: Display color assigned to this agent.
    """

    model_config = ConfigDict(populate_by_name=True)

    name: str = ""
    agent_type: str = Field(default="", serialization_alias="role")
    status: str = "active"
    current_task: str | None = Field(default=None, serialization_alias="currentTask")
    color: str = ""


class WarRoomState(BaseModel):
    """Complete war room state snapshot from the filesystem.

    Attributes:
        tasks: All tasks from the task board.
        messages: All inter-agent messages across all inboxes.
        members: All team members from config.json.
        lead_agent_id: The lead agent's identifier from config.json.
        team_name: The team name this state belongs to.
        last_updated: ISO-8601 timestamp of when this state was last refreshed.
    """

    tasks: list[WarRoomTask] = Field(default_factory=list)
    messages: list[AgentMessage] = Field(default_factory=list)
    members: list[TeamMember] = Field(default_factory=list)
    lead_agent_id: str = ""
    team_name: str = ""
    last_updated: str = ""


# ---------------------------------------------------------------------------
# Change event models (emitted when diffs are detected)
# ---------------------------------------------------------------------------


class StateChange(BaseModel):
    """Describes a change detected between two poll cycles.

    Attributes:
        change_type: Category of change (task_update, new_message, member_update).
        data: The changed object (WarRoomTask, AgentMessage, or TeamMember).
    """

    change_type: str
    data: dict[str, Any]


# ---------------------------------------------------------------------------
# Filesystem Poller
# ---------------------------------------------------------------------------


class FilesystemPoller:
    """Polls Claude Code's filesystem for authoritative team state.

    Reads team configuration, task files, and inbox files from the Claude Code
    filesystem directories. Uses ``st_mtime`` for cheap change detection so
    unchanged files are skipped. Detected changes are pushed to an async
    callback. The full current state is available via ``get_current_state()``.

    Args:
        team_name: The Claude Code team name (directory name under ``~/.claude/teams/``).
        poll_interval: Seconds between polling cycles (default 1.5).
        on_change: Optional async callback invoked with a list of ``StateChange``
            objects each time changes are detected.
    """

    def __init__(
        self,
        team_name: str,
        poll_interval: float = 1.5,
        on_change: Any | None = None,
    ) -> None:
        """Initialize the filesystem poller.

        Args:
            team_name: The Claude Code team name used as directory name.
            poll_interval: Seconds between polling cycles.
            on_change: Optional async callable receiving ``list[StateChange]``.
        """
        self._team_name = team_name
        self._poll_interval = poll_interval
        self._on_change = on_change

        # Filesystem paths (Windows-safe via pathlib)
        claude_home = Path.home() / ".claude"
        self._teams_dir = claude_home / "teams" / team_name
        self._tasks_dir = claude_home / "tasks" / team_name
        self._inboxes_dir = self._teams_dir / "inboxes"
        self._config_path = self._teams_dir / "config.json"

        # Internal state
        self._current_state = WarRoomState(team_name=team_name)
        self._mtime_cache: dict[str, float] = {}
        self._task: asyncio.Task[None] | None = None
        self._running = False

    def start(self) -> None:
        """Start the background polling loop.

        Creates an asyncio task that polls the filesystem at the configured
        interval. Safe to call multiple times; subsequent calls are no-ops
        if the poller is already running.
        """
        if self._running:
            logger.debug("Poller for team '%s' is already running", self._team_name)
            return

        self._running = True
        self._task = asyncio.create_task(
            self._poll_loop(), name=f"fs-poller-{self._team_name}"
        )
        logger.info(
            "Filesystem poller started for team '%s' (interval=%.1fs)",
            self._team_name,
            self._poll_interval,
        )

    async def stop(self) -> None:
        """Stop the background polling loop and wait for it to finish.

        Cancels the internal asyncio task and awaits its completion.
        Safe to call even if the poller is not running.
        """
        self._running = False
        if self._task is not None:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None
        logger.info("Filesystem poller stopped for team '%s'", self._team_name)

    def get_current_state(self) -> WarRoomState:
        """Return the most recent war room state snapshot.

        Returns:
            The last successfully polled ``WarRoomState``. If no poll has
            completed yet, returns an empty state with the team name set.
        """
        return self._current_state

    @property
    def is_running(self) -> bool:
        """Whether the polling loop is currently active."""
        return self._running

    # ------------------------------------------------------------------
    # Internal: polling loop
    # ------------------------------------------------------------------

    async def _poll_loop(self) -> None:
        """Main polling loop. Runs until ``stop()`` is called or cancelled."""
        while self._running:
            try:
                changes = await self._poll_once()
                if changes and self._on_change is not None:
                    await self._on_change(changes)
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception(
                    "Error during filesystem poll for team '%s'", self._team_name
                )
            await asyncio.sleep(self._poll_interval)

    async def _poll_once(self) -> list[StateChange]:
        """Execute a single poll cycle, reading all filesystem state.

        Reads config, tasks, and inboxes. Uses ``st_mtime`` to skip unchanged
        files. Computes diffs against the previous state and returns a list
        of ``StateChange`` objects.

        Returns:
            A list of state changes detected in this cycle. Empty if nothing changed.
        """
        changes: list[StateChange] = []

        new_members, new_lead = await self._read_config()
        new_tasks = await self._read_tasks()
        new_messages = await self._read_inboxes()

        # Diff: members
        old_members_by_name = {m.name: m for m in self._current_state.members}
        for member in new_members:
            old = old_members_by_name.get(member.name)
            if old is None or old != member:
                changes.append(
                    StateChange(
                        change_type="member_update",
                        data=member.model_dump(),
                    )
                )

        # Detect removed members
        new_member_names = {m.name for m in new_members}
        for old_name in old_members_by_name:
            if old_name not in new_member_names:
                changes.append(
                    StateChange(
                        change_type="member_removed",
                        data={"name": old_name},
                    )
                )

        # Diff: tasks
        old_tasks_by_id = {t.id: t for t in self._current_state.tasks}
        for task in new_tasks:
            old = old_tasks_by_id.get(task.id)
            if old is None or old != task:
                changes.append(
                    StateChange(
                        change_type="task_update",
                        data=task.model_dump(),
                    )
                )

        # Detect removed tasks
        new_task_ids = {t.id for t in new_tasks}
        for old_id in old_tasks_by_id:
            if old_id not in new_task_ids:
                changes.append(
                    StateChange(
                        change_type="task_removed",
                        data={"id": old_id},
                    )
                )

        # Diff: messages (append-only — detect new messages by count per inbox)
        old_msg_count = len(self._current_state.messages)
        if len(new_messages) > old_msg_count:
            for msg in new_messages[old_msg_count:]:
                changes.append(
                    StateChange(
                        change_type="new_message",
                        data=msg.model_dump(),
                    )
                )

        # Update current state
        self._current_state = WarRoomState(
            tasks=new_tasks,
            messages=new_messages,
            members=new_members,
            lead_agent_id=new_lead,
            team_name=self._team_name,
            last_updated=datetime.now(timezone.utc).isoformat(),
        )

        if changes:
            logger.debug(
                "Poll cycle for team '%s': %d change(s) detected",
                self._team_name,
                len(changes),
            )

        return changes

    # ------------------------------------------------------------------
    # Internal: file readers
    # ------------------------------------------------------------------

    async def _read_config(self) -> tuple[list[TeamMember], str]:
        """Read team config.json for member list and lead agent ID.

        Returns:
            A tuple of (members list, lead_agent_id string). Returns
            ([], "") if the file does not exist or cannot be parsed.
        """
        if not self._config_path.exists():
            return [], ""

        if not self._has_changed(str(self._config_path)):
            return self._current_state.members, self._current_state.lead_agent_id

        try:
            raw = await self._read_json(self._config_path)
            if raw is None:
                return self._current_state.members, self._current_state.lead_agent_id

            lead_agent_id = raw.get("leadAgentId", "")
            members_raw = raw.get("members", [])
            members = []
            for m in members_raw:
                members.append(
                    TeamMember(
                        name=str(m.get("name", "")),
                        agent_type=str(m.get("agentType", "")),
                        color=str(m.get("color", "")),
                    )
                )
            return members, str(lead_agent_id)
        except Exception:
            logger.warning(
                "Failed to parse config.json for team '%s'", self._team_name, exc_info=True
            )
            return self._current_state.members, self._current_state.lead_agent_id

    async def _read_tasks(self) -> list[WarRoomTask]:
        """Read all task JSON files from the tasks directory.

        Returns:
            A list of ``WarRoomTask`` objects. Returns the previous state
            for any individual file that fails to parse.
        """
        if not self._tasks_dir.exists():
            return []

        tasks: list[WarRoomTask] = []
        old_tasks_by_id = {t.id: t for t in self._current_state.tasks}

        try:
            task_files = sorted(self._tasks_dir.glob("*.json"))
        except OSError:
            logger.warning("Failed to list task files for team '%s'", self._team_name)
            return list(self._current_state.tasks)

        for task_file in task_files:
            task_id = task_file.stem

            if not self._has_changed(str(task_file)):
                old = old_tasks_by_id.get(task_id)
                if old is not None:
                    tasks.append(old)
                    continue

            try:
                raw = await self._read_json(task_file)
                if raw is None:
                    old = old_tasks_by_id.get(task_id)
                    if old is not None:
                        tasks.append(old)
                    continue

                tasks.append(
                    WarRoomTask(
                        id=str(raw.get("id", task_id)),
                        subject=str(raw.get("subject", "")),
                        status=str(raw.get("status", "pending")),
                        owner=raw.get("owner"),
                        blocked_by=[str(b) for b in raw.get("blockedBy", [])],
                    )
                )
            except Exception:
                logger.warning(
                    "Failed to parse task file '%s' for team '%s'",
                    task_file.name,
                    self._team_name,
                    exc_info=True,
                )
                old = old_tasks_by_id.get(task_id)
                if old is not None:
                    tasks.append(old)

        return tasks

    async def _read_inboxes(self) -> list[AgentMessage]:
        """Read all inbox JSON files and merge into a single message list.

        Messages are collected from all agent inboxes and sorted by timestamp
        so the message feed displays chronologically.

        Returns:
            A sorted list of ``AgentMessage`` objects across all inboxes.
        """
        if not self._inboxes_dir.exists():
            return []

        all_messages: list[AgentMessage] = []

        try:
            inbox_files = list(self._inboxes_dir.glob("*.json"))
        except OSError:
            logger.warning("Failed to list inbox files for team '%s'", self._team_name)
            return list(self._current_state.messages)

        any_inbox_changed = False
        for inbox_file in inbox_files:
            if self._has_changed(str(inbox_file)):
                any_inbox_changed = True
                break

        # If no inbox file changed, return cached messages
        if not any_inbox_changed and self._current_state.messages:
            return list(self._current_state.messages)

        for inbox_file in inbox_files:
            inbox_name = inbox_file.stem

            try:
                raw = await self._read_json(inbox_file)
                if raw is None:
                    continue

                # Inbox file is a JSON array of message objects
                if not isinstance(raw, list):
                    logger.warning(
                        "Inbox file '%s' is not a list for team '%s'",
                        inbox_file.name,
                        self._team_name,
                    )
                    continue

                for idx, msg_raw in enumerate(raw):
                    all_messages.append(
                        AgentMessage(
                            id=f"{inbox_name}-{idx}",
                            inbox=inbox_name,
                            sender=str(msg_raw.get("from", "")),
                            text=str(msg_raw.get("text", msg_raw.get("content", ""))),
                            summary=str(msg_raw.get("summary", "")),
                            timestamp=str(msg_raw.get("timestamp", "")),
                        )
                    )
            except Exception:
                logger.warning(
                    "Failed to parse inbox file '%s' for team '%s'",
                    inbox_file.name,
                    self._team_name,
                    exc_info=True,
                )

        # Sort by timestamp for chronological display
        all_messages.sort(key=lambda m: m.timestamp)
        return all_messages

    # ------------------------------------------------------------------
    # Internal: utilities
    # ------------------------------------------------------------------

    def _has_changed(self, file_path: str) -> bool:
        """Check if a file's mtime has changed since the last poll.

        Uses ``os.stat().st_mtime`` for cheap change detection. Updates the
        internal mtime cache if the file has changed.

        Args:
            file_path: Absolute path to the file to check.

        Returns:
            True if the file has been modified since the last check or is new.
        """
        try:
            current_mtime = Path(file_path).stat().st_mtime
        except OSError:
            # File may have been deleted or is inaccessible
            return True

        last_mtime = self._mtime_cache.get(file_path)
        if last_mtime is None or current_mtime != last_mtime:
            self._mtime_cache[file_path] = current_mtime
            return True

        return False

    async def _read_json(self, path: Path) -> Any | None:
        """Read and parse a JSON file safely.

        Runs the file I/O in a thread executor to avoid blocking the event
        loop. Wraps all operations in try/except since files may be mid-write
        by Claude Code processes.

        Args:
            path: Path to the JSON file to read.

        Returns:
            The parsed JSON content (dict or list), or None if the file
            could not be read or parsed.
        """
        loop = asyncio.get_running_loop()
        try:
            content = await loop.run_in_executor(None, path.read_text, "utf-8")
            return json.loads(content)
        except (OSError, json.JSONDecodeError, UnicodeDecodeError) as exc:
            logger.debug(
                "Could not read JSON from '%s': %s", path, exc
            )
            return None
