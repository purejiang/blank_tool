"""
Shared fixtures for backend contract tests.

Mock strategy:
- Monkey-patch ``ToolManager.get_tool`` to return a MagicMock that satisfies
  ``is_valid`` and ``tool_path`` checks so handler functions can execute without
  real tools on disk.
- Provide an ``api_handler`` fixture that captures ``send_response`` output.
"""
import atexit
import pytest
import sys
import os
import shutil
import tempfile
import time
from unittest.mock import MagicMock, patch

# Contract tests must not depend on a locally assembled runtime/ directory: it is
# gitignored and platform-specific (Windows .exe layout vs macOS/Linux layout).
# Several handlers call `ToolManager.instance()` at import time, and tool
# discovery resolves every default tool path through BT_RUNTIME_DIR — without a
# value the whole module collection fails on a fresh checkout (e.g. macOS).
_runtime_stub = tempfile.mkdtemp(prefix="bt-contract-runtime-")
os.environ.setdefault("BT_RUNTIME_DIR", _runtime_stub)
atexit.register(shutil.rmtree, _runtime_stub, ignore_errors=True)

# Ensure backend package is importable
backend_dir = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..", "backend")
)
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)


# ---------------------------------------------------------------------------
# Tool mocks
# ---------------------------------------------------------------------------

def _make_tool_mock(name: str = "mock_tool") -> MagicMock:
    """Return a MagicMock that looks like a valid, healthy tool."""
    tool = MagicMock()
    tool.name = name
    tool.is_valid = True
    tool.tool_path = f"/fake/path/{name}"
    tool.version = "1.0.0"
    return tool


def _make_tool_manager() -> MagicMock:
    """Return a MagicMock that acts like a ToolManager with a working get_tool."""
    mgr = MagicMock()
    mgr.get_tool.return_value = _make_tool_mock()

    # Also handle dictionary-style key errors gracefully
    def _get_tool_side_effect(tool_name):
        if tool_name in ("nonexistent", "missing"):
            return None
        return _make_tool_mock(tool_name)

    mgr.get_tool.side_effect = _get_tool_side_effect
    mgr.instance.return_value = mgr
    return mgr


@pytest.fixture
def mock_tool_manager() -> MagicMock:
    """A ToolManager mock that returns valid tools for known names."""
    mgr = _make_tool_manager()

    # Patch the instance() classmethod globally so ALL handlers see the mock
    with patch("app.tools.tool_manager.ToolManager.instance", return_value=mgr):
        yield mgr


# ---------------------------------------------------------------------------
# ApiHandler fixture
# ---------------------------------------------------------------------------

@pytest.fixture
def api_handler(mock_tool_manager):
    """API handler with mocked tool manager and captured responses."""
    from app.api_handler import ApiHandler

    responses = []

    def capture_response(data: dict):
        responses.append(data)

    handler = ApiHandler(send_response=capture_response)
    # Attach helpers for test assertions
    handler._captured = responses  # type: ignore[attr-defined]
    return handler


# ---------------------------------------------------------------------------
# Streaming helpers
# ---------------------------------------------------------------------------

@pytest.fixture
def stream_events(api_handler):
    """Collect the stream events emitted by ``@streaming`` handlers.

    Streaming handlers run in a background thread, so the JSON-RPC reply only
    carries ``{stream_id}``; everything else — including failures — arrives
    afterwards through ``send_response``.
    """

    def _wait(timeout: float = 15.0) -> list:
        """Block until the stream reports ``finished: True``."""
        deadline = time.time() + timeout
        while time.time() < deadline:
            if any(r.get("finished") is True for r in api_handler._captured):
                break
            time.sleep(0.01)
        else:
            raise AssertionError(
                f"stream did not finish within {timeout}s; "
                f"captured={api_handler._captured!r}"
            )
        return [
            r["result"]
            for r in api_handler._captured
            if r.get("finished") is False and isinstance(r.get("result"), dict)
        ]

    return _wait
