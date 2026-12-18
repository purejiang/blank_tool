"""
Contract tests for platform-dependent default tool paths.

Windows 分发与 macOS/Linux 分发的 runtime/ 布局不同（.exe 后缀、解释器位置）。
这些默认路径决定打包版能不能找到工具；历史上出过「非 Windows 上 apksigner
没有 .jar 后缀 → JavaTool 直接抛 不符合脚本扩展名」的 bug。
"""
import os

import pytest


@pytest.fixture()
def registry(tmp_path, monkeypatch):
    """A real ToolRegistry rooted at an empty runtime dir (no probing happens)."""
    monkeypatch.setenv("BT_RUNTIME_DIR", str(tmp_path))
    from app.tools.tool_manager import ToolRegistry
    return ToolRegistry()


def _simulate(monkeypatch, system):
    """Pretend `platform.system()` returns *system* inside tool_manager."""
    monkeypatch.setattr("app.tools.tool_manager.platform.system", lambda: system)


def test_apksigner_is_a_jar_on_every_platform(registry, monkeypatch):
    # apksigner 在所有平台都是 build-tools/lib/apksigner.jar；JavaTool 只认 .jar。
    for system in ("Windows", "Darwin", "Linux"):
        _simulate(monkeypatch, system)
        assert registry._default_tool_path("apksigner").endswith("apksigner.jar")


def test_aapt_resolves_to_aapt2_on_every_platform(registry, monkeypatch):
    _simulate(monkeypatch, "Windows")
    assert registry._default_tool_path("aapt").endswith("aapt2.exe")
    for system in ("Darwin", "Linux"):
        _simulate(monkeypatch, system)
        assert registry._default_tool_path("aapt").endswith("aapt2")


def test_binary_names_follow_platform(registry, monkeypatch):
    _simulate(monkeypatch, "Darwin")
    assert registry._default_tool_path("adb").endswith(os.path.join("adb", "adb"))
    assert registry._default_tool_path("zipalign").endswith(
        os.path.join("android", "zipalign")
    )
    assert registry._default_tool_path("jarsigner").endswith(
        os.path.join("jre", "bin", "jarsigner")
    )

    _simulate(monkeypatch, "Windows")
    assert registry._default_tool_path("adb").endswith("adb.exe")
    assert registry._default_tool_path("zipalign").endswith("zipalign.exe")
    assert registry._default_tool_path("jarsigner").endswith("jarsigner.exe")
