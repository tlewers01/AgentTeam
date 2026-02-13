"""FastAPI application entry point for the War Room.

Creates the FastAPI app instance with CORS middleware configured
for the frontend dev server. Initializes service singletons
(session_manager, ws_hub, orchestrator) at module level. Uses
FastAPI lifespan events to manage filesystem poller shutdown.

IMPORTANT: On Windows, do NOT use ``uvicorn --reload``. The reload flag
forces SelectorEventLoop which does not support asyncio subprocess creation
(required by claude-agent-sdk). Use ``run.py`` instead, which provides
watchfiles-based reload with ProactorEventLoop.
"""

import logging
from contextlib import asynccontextmanager
from collections.abc import AsyncIterator

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import get_settings
from app.routers import teams
from app.routers.websocket import create_websocket_router
from app.services.agent_orchestrator import AgentOrchestrator
from app.services.session_manager import SessionManager
from app.services.ws_hub import WebSocketHub

logger = logging.getLogger(__name__)

settings = get_settings()

# Service singletons
session_manager = SessionManager()
ws_hub = WebSocketHub()
orchestrator = AgentOrchestrator(settings, ws_hub)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    """Manage application startup and shutdown lifecycle.

    On shutdown, stops all active filesystem pollers and cancels
    any running orchestrator tasks.

    Args:
        app: The FastAPI application instance.

    Yields:
        Control back to the framework between startup and shutdown.
    """
    logger.info("AgentTeam War Room starting up")
    yield
    logger.info("AgentTeam War Room shutting down")
    await session_manager.stop_all_pollers()


app = FastAPI(
    title="AgentTeam",
    description="Project War Room: observe and intervene on a Claude Code agent team",
    version="0.2.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Register routers
app.include_router(teams.router)
app.include_router(create_websocket_router(ws_hub))


@app.get("/api/health")
async def health_check() -> dict[str, str]:
    """Return a simple health check response.

    Returns:
        A dict with status "ok".
    """
    return {"status": "ok"}
