"""REST API endpoints for War Room team management.

Provides endpoints to create teams (project description + launch),
retrieve team status, get war room state (tasks, messages, members),
send interventions to the lead agent, and delete teams.
"""

import asyncio
import logging

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.models.team import TeamStatus

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/teams", tags=["teams"])


# ------------------------------------------------------------------
# Request/Response schemas
# ------------------------------------------------------------------


class CreateTeamRequest(BaseModel):
    """Request body for creating a new War Room team.

    Attributes:
        project_description: Description of the project for the lead agent.
        team_name: Optional Claude Code team name override.
    """

    project_description: str = Field(..., min_length=1)
    team_name: str | None = None


class InterventionRequest(BaseModel):
    """Request body for sending an intervention to the lead agent.

    Attributes:
        message: The user's intervention message text.
    """

    message: str = Field(..., min_length=1)


class TeamResponse(BaseModel):
    """Response body for team endpoints.

    Attributes:
        id: The team's UUID as a string.
        team_name: Claude Code team name.
        status: The team's current status.
        lead_status: The lead agent's current status.
    """

    id: str
    team_name: str
    status: str
    lead_status: str


# ------------------------------------------------------------------
# Endpoints
# ------------------------------------------------------------------


@router.post("", response_model=TeamResponse, status_code=201)
async def create_team(request: CreateTeamRequest) -> TeamResponse:
    """Create a new War Room team and start the lead agent.

    Spawns a lead agent that will orchestrate a Claude Code team based
    on the project description. The orchestrator runs as a background
    task so this endpoint returns immediately.

    Args:
        request: The team creation request with project description.

    Returns:
        The created team with its ID and initial status.
    """
    from app.main import orchestrator, session_manager

    team = await session_manager.create_team(
        project_description=request.project_description,
        team_name=request.team_name,
    )
    team_id = str(team.id)

    await session_manager.update_team_status(team_id, TeamStatus.RUNNING)

    # Start the filesystem poller for this team
    session_manager.start_poller(team_id, team.team_name)

    # Run orchestrator as a background task so the response returns immediately
    asyncio.create_task(
        orchestrator.run_team(
            team_id,
            request.project_description,
            team_name=team.team_name,
        ),
        name=f"team-{team_id}",
    )

    logger.info("Team %s created and lead agent starting", team_id)
    return TeamResponse(
        id=team_id,
        team_name=team.team_name,
        status=team.status.value,
        lead_status=team.lead.status,
    )


@router.get("/{team_id}", response_model=TeamResponse)
async def get_team(team_id: str) -> TeamResponse:
    """Get the current status of a team.

    Args:
        team_id: The UUID string of the team to retrieve.

    Returns:
        The team's current state.

    Raises:
        HTTPException: If the team is not found.
    """
    from app.main import session_manager

    team = await session_manager.get_team(team_id)
    if team is None:
        raise HTTPException(status_code=404, detail="Team not found")

    return TeamResponse(
        id=str(team.id),
        team_name=team.team_name,
        status=team.status.value,
        lead_status=team.lead.status,
    )


@router.get("/{team_id}/warroom")
async def get_warroom_state(team_id: str) -> dict:
    """Get the current War Room state from the filesystem poller.

    Returns authoritative task board, message feed, and member data
    read from ``~/.claude/teams/`` and ``~/.claude/tasks/``.

    Args:
        team_id: The UUID string of the team.

    Returns:
        A dict with tasks, messages, members, lead_agent_id, team_name,
        and last_updated fields.

    Raises:
        HTTPException: If the team is not found or has no poller.
    """
    from app.main import session_manager

    team = await session_manager.get_team(team_id)
    if team is None:
        raise HTTPException(status_code=404, detail="Team not found")

    state = await session_manager.get_warroom_state(team_id)
    if state is None:
        return {
            "tasks": [],
            "messages": [],
            "members": [],
            "lead_agent_id": "",
            "team_name": team.team_name,
            "last_updated": "",
        }

    return state.model_dump(by_alias=True)


@router.post("/{team_id}/intervene")
async def intervene(team_id: str, request: InterventionRequest) -> dict[str, str]:
    """Send an intervention message to the lead agent.

    The lead agent processes the message and decides how to act on it,
    potentially relaying it to teammates.

    Args:
        team_id: The UUID string of the team.
        request: The intervention request with the user's message.

    Returns:
        A confirmation dict with status "intervention_sent".

    Raises:
        HTTPException: If the team is not found or the lead is not running.
    """
    from app.main import orchestrator, session_manager

    team = await session_manager.get_team(team_id)
    if team is None:
        raise HTTPException(status_code=404, detail="Team not found")

    try:
        await orchestrator.intervene(team_id, request.message)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    logger.info("Intervention sent to lead in team %s", team_id)
    return {"status": "intervention_sent"}


@router.delete("/{team_id}", status_code=204)
async def delete_team(team_id: str) -> None:
    """Delete a team and stop the lead agent.

    Args:
        team_id: The UUID string of the team to delete.

    Raises:
        HTTPException: If the team is not found.
    """
    from app.main import orchestrator, session_manager

    team = await session_manager.get_team(team_id)
    if team is None:
        raise HTTPException(status_code=404, detail="Team not found")

    await orchestrator.cancel_team(team_id)
    await session_manager.delete_team(team_id)
    logger.info("Team %s deleted", team_id)
