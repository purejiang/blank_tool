import os
from typing import List

from app.tools.base_tool import JavaTool


class Apksigner(JavaTool):
    """apksigner 封装"""

    def _validate_tool(self) -> bool:
        if not self.tool_path or not os.path.exists(self.tool_path):
            return False
        
        command = ["--help"]
        result = self.execute(command)
        output = result.get("stdout", "") if isinstance(result, dict) else ""
        return "apksigner" in output.lower()

    def _get_possible_tool_names(self) -> List[str]:
        # 所有平台分发形态都是 build-tools/lib/apksigner.jar；非 Windows 也
        # 保留裸名，方便用户把某个可执行包装脚本挂到 PATH 上。
        return ["apksigner.jar", "apksigner"]

    def _get_tool_version(self) -> str:
        """获取 apksigner 工具版本"""
        if not self.tool_path or not os.path.exists(self.tool_path):
            return ""
        
        command = ["version"]
        result = self.execute(command)
        stdout = result.get("stdout", "") if isinstance(result, dict) else ""
        stderr = result.get("stderr", "") if isinstance(result, dict) else ""
        output = f"{stdout}\n{stderr}"
        import re
        match = re.search(r"(\d[\d\.-]+)", output)
        if match:
            return match.group(1).strip()
        return output.strip()

    def get_name(self) -> str:
        return "apksigner"
