"""WebSocket endpoint for real-time War Room streaming.

Provides the WebSocket connection that streams lead agent narrative tokens
and team events (task updates, messages, member status) to the connected
browser client. Interventions are sent via REST, not WebSocket.
"""

import logging

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.services.ws_hub import WebSocketHub

logger = logging.getLogger(__name__)

router = APIRouter()


def create_websocket_router(ws_hub: WebSocketHub) -> APIRouter:
    """Create the WebSocket router with injected dependencies.

    Args:
        ws_hub: The WebSocket hub instance for managing connections.

    Returns:
        A FastAPI APIRouter with the WebSocket endpoint configured.
    """

    @router.websocket("/ws/{team_id}")
    async def websocket_endpoint(websocket: WebSocket, team_id: str) -> None:
        """Handle a WebSocket connection for a War Room team session.

        Registers the connection with the hub and keeps it alive until
        the client disconnects. Messages are sent to the client by the
        hub's background writer task; this endpoint just holds the
        connection open and listens for client disconnection.

        The client does not send data over WebSocket — interventions use
        the REST ``POST /api/teams/{team_id}/intervene`` endpoint.

        Args:
            websocket: The incoming WebSocket connection.
            team_id: The team session identifier from the URL path.
        """
        await ws_hub.register(team_id, websocket)
        try:
            while True:
                # Keep the connection alive. The client doesn't send
                # data over WebSocket (interventions use REST), but we
                # need to await receive to detect disconnection.
                await websocket.receive_text()
        except WebSocketDisconnect:
            logger.info("Client disconnected from team %s", team_id)
        finally:
            await ws_hub.unregister(team_id)

    return router
