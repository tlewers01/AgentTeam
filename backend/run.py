"""Development server launcher for Windows.

uvicorn's ``--reload`` flag forces SelectorEventLoop on Windows, which breaks
``asyncio.create_subprocess_exec`` (required by claude-agent-sdk). This script
runs uvicorn WITHOUT ``--reload`` so it uses ProactorEventLoop, and provides
optional watchfiles-based auto-restart as a workaround.

Usage:
    python run.py              # Start server (no auto-reload)
    python run.py --watch      # Start server with file-watching restart
"""

import argparse
import subprocess
import sys
import time


def run_server() -> int:
    """Run uvicorn without --reload (uses ProactorEventLoop on Windows)."""
    return subprocess.call(
        [sys.executable, "-m", "uvicorn", "app.main:app", "--port", "8000"],
    )


def run_with_watch() -> None:
    """Run uvicorn and restart on file changes using watchfiles."""
    try:
        from watchfiles import run_process
    except ImportError:
        print("watchfiles not installed. Install with: pip install watchfiles")
        print("Falling back to no-reload mode.\n")
        run_server()
        return

    print("Starting War Room backend with file watching (ProactorEventLoop)...")
    print("Watching: app/ for *.py changes\n")

    run_process(
        "app",
        target=_uvicorn_target,
        callback=_on_change,
        watch_filter=_python_filter,
    )


def _uvicorn_target() -> None:
    """Target function for watchfiles process."""
    import uvicorn

    uvicorn.run("app.main:app", port=8000)


def _on_change(changes: set) -> None:
    """Log file changes that trigger restart."""
    for change_type, path in changes:
        print(f"  [reload] {change_type.name}: {path}")


def _python_filter(change: str, path: str) -> bool:
    """Only watch Python files."""
    return path.endswith(".py")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="AgentTeam War Room dev server")
    parser.add_argument(
        "--watch", action="store_true", help="Auto-restart on file changes (requires watchfiles)"
    )
    args = parser.parse_args()

    if args.watch:
        run_with_watch()
    else:
        sys.exit(run_server())
