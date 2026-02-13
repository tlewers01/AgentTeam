"""Application configuration via Pydantic BaseSettings.

Loads settings from environment variables and .env file.
All Claude Code SDK configuration is managed here.
"""

from pathlib import Path

from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    """Application settings loaded from environment variables.

    Configures the Claude Code SDK client, team orchestration limits,
    and backend server options. No ANTHROPIC_API_KEY needed — authentication
    is handled by ``claude login`` OAuth.

    Attributes:
        claude_model: Model identifier for Claude Code CLI.
        claude_permission_mode: Permission mode for the lead agent SDK client.
        claude_max_budget_usd: Maximum spend per lead agent session in USD.
        claude_max_turns: Maximum conversation turns per lead agent session.
        claude_home: Path to the Claude home directory (``~/.claude``).
        max_agents_per_team: Maximum number of team members the lead may spawn.
        cors_origins: Allowed CORS origins for the frontend dev server.
    """

    claude_model: str = "claude-sonnet-4-5-20250929"
    claude_permission_mode: str = "bypassPermissions"
    claude_max_budget_usd: float = 5.00
    claude_max_turns: int = 100
    claude_home: Path = Path.home() / ".claude"
    claude_cwd: Path | None = None  # Working directory for the lead agent (repo path)
    max_agents_per_team: int = 4
    cors_origins: list[str] = ["http://localhost:5173"]

    model_config = {
        "env_file": ".env",
        "env_file_encoding": "utf-8",
    }


def get_settings() -> Settings:
    """Create and return a Settings instance.

    Returns:
        A Settings object populated from environment variables.
    """
    return Settings()
