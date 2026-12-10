#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Python backend main entry point.

- Reads JSON-RPC requests from stdin, writes responses to stdout.
- Supports health-check pings, stdin EOF reconnection, and graceful shutdown.
"""

import sys
import os
import json
import signal
import time
import threading
from pathlib import Path
from typing import Dict, Any
from concurrent.futures import ThreadPoolExecutor

# ------------------------------------------------------------------
# Interpreter version gate — runs BEFORE any `app.*` import
# ------------------------------------------------------------------

# 后端要求的最低 Python 版本：代码里用了 `dict | None` 这类 PEP 604 运行时注解
# （见 app/common/task_manager.py），3.9 及以下在 import 阶段就会抛 TypeError。
MIN_PYTHON = (3, 10)


def _ensure_python_version() -> None:
    """Fail fast with a readable message when the interpreter is too old.

    没有这条守卫时，旧解释器会让后端「导入即崩」：主进程只看到子进程立刻
    退出，界面上表现为「本地服务未运行」，日志里只有一行看不懂的
    TypeError。macOS 系统自带的 /usr/bin/python3 就是 3.9。
    """
    if sys.version_info >= MIN_PYTHON:
        return
    message = (
        f"Blank Tool backend requires Python {MIN_PYTHON[0]}.{MIN_PYTHON[1]}+, "
        f"but this interpreter is {sys.version.split()[0]} ({sys.executable}). "
        "macOS/Linux: install python3.10+ or point runtimeExecutable at the "
        "bundled runtime/python interpreter."
    )
    sys.stderr.write(message + "\n")
    sys.stderr.flush()
    raise SystemExit(2)


_ensure_python_version()

# Add backend directory to sys.path
sys.path.insert(0, os.path.abspath(os.path.dirname(__file__)))

from app.api_handler import ApiHandler
from app.utils.logger import Logger
from app.utils.env import ROOT, get_env, get_output_dir, load_dotenv, load_server_config, resolve_path
from app.protocol import ErrorCode

# Thread-safe lock for writing to stdout
stdout_lock = threading.Lock()

# Track the process start time for health-check uptime
_start_time = time.time()

# Sentinel to signal graceful shutdown
_shutdown_requested = threading.Event()

# Track pending request count for graceful drain
_pending_requests = 0
_pending_lock = threading.Lock()


def send_json(data: Dict[str, Any]):
    """Thread-safe JSON write to stdout."""
    with stdout_lock:
        sys.stdout.write(json.dumps(data) + '\n')
        sys.stdout.flush()


# ------------------------------------------------------------------
# Health check handler (injected into ApiHandler.api_map)
# ------------------------------------------------------------------

def _handle_health(params: dict, _stream_handler) -> dict:
    """Lightweight health-check returning status and uptime."""
    return {
        "status": "ok",
        "uptime": round(time.time() - _start_time, 2),
    }


# ------------------------------------------------------------------
# Bootstrap
# ------------------------------------------------------------------

def bootstrap():
    dotenv_keys = load_dotenv()
    load_server_config(override_keys=dotenv_keys)

    log_dir = get_env('BT_LOG_DIR')
    if not log_dir:
        # Dev fallback: backend/logs/
        log_dir = str(Path(ROOT) / "logs")

    log_level = get_env('BT_LOG_LEVEL', 'DEBUG')
    Logger.initialize(log_dir=log_dir, log_level=log_level)

    # One-time legacy orphan warning (T8)
    try:
        sentinel = os.path.join(log_dir, '.legacy-orphan-warned')
        if not os.path.exists(sentinel):
            cache_dir = get_env('BT_CACHE_DIR', './cache')
            resolved_cache = resolve_path(cache_dir)
            downloads_dir = os.path.join(resolved_cache, 'downloads')
            output_decompiled = os.path.join(get_output_dir(), 'decompiled')

            has_apks = (
                os.path.isdir(downloads_dir)
                and any(f.endswith('.apk') for f in os.listdir(downloads_dir))
            )
            has_decompiled = (
                os.path.isdir(output_decompiled)
                and bool(os.listdir(output_decompiled))
            )

            if has_apks or has_decompiled:
                logger = Logger.get_logger(__name__)
                logger.warning(
                    "检测到旧版下载/反编译产物在 Cache\\downloads 和 Output\\decompiled，"
                    "新版使用 Tasks\\{任务ID}\\ 目录，旧产物不会自动删除，可在设置中手动清除缓存。"
                )

            # Write sentinel so the warning fires only once
            os.makedirs(os.path.dirname(sentinel), exist_ok=True)
            Path(sentinel).touch()
    except Exception as e:
        Logger.get_logger("Bootstrap").warning(f"legacy orphan check skipped: {e}")


# ------------------------------------------------------------------
# Signal handling (graceful shutdown)
# ------------------------------------------------------------------

def _install_signal_handlers(executor: ThreadPoolExecutor, logger: Logger):
    """Register OS signal handlers for graceful shutdown.

    On SIGTERM / SIGINT the handler sets a shutdown flag, drains pending
    requests (with a 10 s grace period), then force-exits.
    """
    def _on_shutdown(signum, frame):
        if _shutdown_requested.is_set():
            # Second signal — force exit
            logger.warning(
                f"Second signal received (sig={signum}), forcing exit."
            )
            os._exit(1)
        logger.info(
            f"Received signal {signum}, initiating graceful shutdown..."
        )
        _shutdown_requested.set()

    for sig in (signal.SIGTERM, signal.SIGINT):
        try:
            signal.signal(sig, _on_shutdown)
        except (ValueError, AttributeError):
            # Signal handlers may not be supported on all platforms (e.g. Windows)
            pass


def _drain_pending(logger: Logger, timeout: float = 10.0):
    """Wait for in-flight requests to complete before exiting."""
    deadline = time.time() + timeout
    while time.time() < deadline:
        with _pending_lock:
            if _pending_requests <= 0:
                return
        time.sleep(0.1)
    logger.warning(
        f"Graceful shutdown timed out after {timeout}s "
        f"({_pending_requests} request(s) still pending)"
    )


def _recover_stale_capture(logger: Logger) -> None:
    """Undo device-side traffic-capture wiring left by a previous process.

    A capture killed without a chance to clean up leaves the device's global
    HTTP proxy pointing at a dead local proxy (no network). This runs once at
    startup so the device is restored even when the previous backend was
    killed hard — see ``app.automation.traffic.recover_stale_capture``.
    """
    try:
        from app.automation import traffic
        result = traffic.recover_stale_capture()
        for rec in result.get("restored") or []:
            logger.warning(
                "recovered stale traffic capture on "
                f"{rec.get('device_id')}: proxy={rec.get('proxy_restored')}, "
                f"reverse={rec.get('reverse_removed')}, "
                f"port_freed={rec.get('port_freed')}"
                + (f", error={rec['error']}" if rec.get("error") else "")
            )
    except Exception as e:  # recovery must never block startup
        logger.warning(f"stale traffic-capture recovery failed: {e}")


def _release_capture_on_shutdown(logger: Logger) -> None:
    """Restore device proxies + stop mitmdump on graceful shutdown."""
    try:
        from app.automation import traffic
        traffic.stop_all()
    except Exception as e:
        logger.warning(f"traffic capture shutdown cleanup failed: {e}")


# ------------------------------------------------------------------
# Main loop
# ------------------------------------------------------------------

def main():
    """Main loop: bootstrap, register handlers, process stdin lines."""
    try:
        bootstrap()
        api_handler = ApiHandler(send_response=send_json)
        logger = Logger.get_logger("Main")
        # Heal device state left behind by a previously killed backend
        # (a capture in flight when the app was force-closed leaves the
        # device's HTTP proxy pointing at a dead proxy).
        _recover_stale_capture(logger)
    except Exception as e:
        error_msg = f"Initialization failed: {e}"
        sys.stderr.write(error_msg + "\n")
        sys.stderr.flush()
        send_json({
            "id": None,
            "error": {"code": -32603, "message": error_msg},
        })
        sys.exit(1)

    # Inject health-check handler
    api_handler.api_map["health"] = _handle_health

    # Thread pool for request processing
    executor = ThreadPoolExecutor(max_workers=4)
    _install_signal_handlers(executor, logger)

    # Track submitted futures so we can drain on shutdown
    _futures = []

    def process_request(line: str):
        """Parse one JSON-RPC request line and dispatch to ApiHandler."""
        global _pending_requests
        request_id = None
        with _pending_lock:
            _pending_requests += 1
        try:
            request = json.loads(line)
            request_id = request.get("id")

            response = api_handler.handle_request(request)

            if response:
                send_json(response)

        except json.JSONDecodeError:
            send_json({
                "id": None,
                "error": {"code": ErrorCode.PARSE_ERROR, "message": "Parse error"},
            })
        except Exception as e:
            send_json({
                "id": request_id,
                "error": {
                    "code": ErrorCode.INTERNAL_ERROR,
                    "message": f"Internal error: {e}",
                },
            })
        finally:
            with _pending_lock:
                _pending_requests -= 1

    logger.info("Backend ready, reading from stdin...")

    # --- Primary read loop with EOF reconnection ---
    max_reconnect_attempts = 10
    reconnect_delay = 1.0

    while not _shutdown_requested.is_set():
        for line in sys.stdin:
            # Strip trailing whitespace / newline
            line = line.strip()
            if not line:
                continue
            future = executor.submit(process_request, line)
            _futures.append(future)
            # Prune completed futures to prevent unbounded memory growth
            if len(_futures) > 100:
                _futures[:] = [f for f in _futures if not f.done()]

        # stdin loop exited (EOF) — attempt reconnect
        logger.warning("stdin closed, attempting reconnect...")
        for attempt in range(1, max_reconnect_attempts + 1):
            if _shutdown_requested.is_set():
                break
            logger.info(
                f"Reconnect attempt {attempt}/{max_reconnect_attempts} "
                f"(waiting {reconnect_delay}s)"
            )
            time.sleep(reconnect_delay)
            # Reopen stdin — the main process may have connected a new pipe
            try:
                sys.stdin = open(0, 'r')
                logger.info("stdin reopened successfully")
                break  # Break out of reconnect loop, re-enter the for-loop
            except OSError:
                logger.warning("Failed to reopen stdin")
        else:
            # All reconnect attempts exhausted
            logger.error(
                f"Failed to reconnect stdin after {max_reconnect_attempts} "
                f"attempts, shutting down."
            )
            break

    # --- Graceful shutdown path ---
    logger.info("Shutting down...")
    _drain_pending(logger, timeout=10.0)
    # Restore any device-side capture wiring before the process goes away.
    _release_capture_on_shutdown(logger)
    executor.shutdown(wait=False)
    logger.info("Backend stopped.")


if __name__ == "__main__":
    main()
