"""Shared test fixtures for AgentTeam backend tests."""

import pytest
from fastapi.testclient import TestClient

from app.main import app


@pytest.fixture
def client() -> TestClient:
    """Create a FastAPI test client.

    Returns:
        A TestClient instance for the AgentTeam app.
    """
    return TestClient(app)
