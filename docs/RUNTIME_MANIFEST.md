# 运行时组件清单（runtime.manifest.json）

Windows 安装包不再内嵌 `runtime/`：首次启动时按 `runtime.manifest.json` 自动下载缺失的运行时组件（Python / JDK / adb / Android 工具等）到本地数据目录，之后直接复用。

- 构建时随包分发：`runtime.manifest.json` 通过 `build.extraResources` 拷到 `resources/runtime.manifest.json`。
- **可覆盖**：若存在 `<本地数据目录>/runtime.manifest.json` 则优先使用（Windows 为 `%LOCALAPPDATA%\blank_tool\runtime.manifest.json`，macOS 为 `~/Library/Caches/blank_tool/runtime.manifest.json`），改完重启应用即生效，无需重新打包。
- 下载目录：`<本地数据目录>/runtime/`；已安装版本记录在 `<该目录>/.installed.json`。
- 开发环境 / macOS 打包版仍使用仓库或安装包内自带的 `runtime/`（存在时不做下载）。

## 清单来源（设置页可改）

设置 → 运行环境 →「运行时清单」可以把清单来源改为三种之一，保存在 app-config 的 `runtimeManifest`（字符串），**重启应用后生效**：

| 值 | 含义 |
|---|---|
| `''`（默认） | 随包内置的 `runtime.manifest.json`（上面「可覆盖」的 `<本地数据目录>/runtime.manifest.json` 仍作为内置路径下的优先覆盖） |
| `http(s)://...` | 启动时从该 URL 拉取 manifest 文本（15s 超时、2 MiB 上限） |
| 其它非空字符串 | 当作本地文件路径读取 |

设置来源加载/解析失败（远程不可达、非 2xx、JSON 非法、本地文件不存在）会记 warn 并**回退到内置清单**，不阻塞启动。该设置只影响「托管模式」（包里没有 `runtime/`、需要下载）的启动准备；包内已带 `runtime/` 时（非托管模式）不读清单、不下载。

## 构建：不带 runtime 的安装包

`npm run build:mac -- --download-runtime`（或 `--linux`）会在打包时把 `runtime/` 从该平台的 `extraResources` 里移除（`runtime.manifest.json` 仍由 `build.extraResources` 随包），并跳过 `check-runtime` 强校验。装到机器上首次启动即走下载流程（安装包因此小一份 Python/JRE/adb 的体积）。

## 清单结构

```json
{
  "platforms": {
    "win": [ /* 组件数组，按顺序处理 */ ],
    "mac": [ /* 组件数组，按顺序处理 */ ],
    "linux": []
  }
}
```

当前仓库自带 `win`（x64）与 `mac`（Apple Silicon / arm64）两套完整清单；`linux` 暂空。

每个组件字段：

| 字段 | 必填 | 说明 |
|---|---|---|
| `id` | 是 | 唯一标识（字母/数字/`._-`），也用作已安装状态键 |
| `version` | 是 | 任意字符串；与 `.installed.json` 中记录不一致时重新下载 |
| `name` | 否 | 展示名（下载进度里显示），缺省用 `id` |
| `required` | 否 | `true` = 后端启动必需（阻塞启动页，如 Python）；其余在后台下载 |
| `format` | 是 | `zip` / `tar.gz` / `file` |
| `url` | 是 | http(s) 下载地址 |
| `sha256` | 否 | 64 位十六进制，提供则下载后校验（建议填） |
| `dest` | `file` 必填 | 文件保存到 `runtime/` 下的相对路径 |
| `extract` | 压缩包二选一 | `{ "to": "python", "strip": 1 }`：整包解压到 `runtime/to`，`strip` 为去掉的顶层目录层数；可选 `from`（相对路径）在 strip 之后再下钻一层子目录，如 macOS JDK 的 `{ "strip": 2, "from": "Home" }` 表示取 `jdk-xx/Contents/Home/*` |
| `files` | 压缩包二选一（仅 zip） | `[{ "from": "android-15/aapt2.exe", "to": "aapt/aapt2.exe" }]`：只拷贝压缩包内指定文件 |

所有 `to` / `from` 路径都相对 `runtime/`（或压缩包根），禁止绝对路径与 `..`。

## 增删改

- **加组件**：在对应平台数组里加一项即可；下载完成后后端按 `BT_RUNTIME_DIR` 下的约定路径查找（见 `backend/app/tools/tool_manager.py` 的 `_default_tool_path`）。
- **删组件**：从数组移除即可，不会下载；已下载文件仍在本地，如需彻底清掉可删 `<本地数据目录>/runtime/` 下对应目录及 `.installed.json` 里对应条目。
- **改版本 / 地址**：改 `version`（触发重新安装）与 `url` / `sha256`。注意：正在运行的进程会占用 `python/`、`jre/` 等文件（Windows 上无法覆盖），这类更新建议在下次启动时生效——`required` 组件在启动页阶段更新，非必需组件在后台更新，若被占用会记录失败并在下次启动重试。
- **镜像 / 内网源**：把 `url` 换成自己的镜像地址（`sha256` 不变）即可。

## 启动流程

1. 主进程创建窗口，渲染层启动页进入「准备运行时」阶段（`runtime-ensure` IPC）。
2. 主进程读取清单，安装 `required: true` 的组件（下载 → sha256 校验 → 解压 → 写状态），进度通过 `runtime-status` 事件推给启动页。
3. 必需组件就绪后拉起 Python 后端；其余组件转入后台依次下载，不阻塞进入主界面。
   后台下载期间右下角会显示带进度条的应用内通知（`正在下载运行时组件`），完成后转为「运行时组件就绪」/失败通知，并发送一条系统通知（受设置「系统通知」开关控制）。
4. 设置 → 运行环境 → 「运行时组件」实时列出每个组件的状态（等待下载 / 下载中 xx% / 解压中 / 已安装 / 下载失败）与进度条；后台下载结束后自动刷新工具探测结果（`fetchTools(true)`）。

失败时启动页显示错误与「重试」按钮；重试会重新执行未完成的步骤（失败组件会在下次应用启动时再次尝试）。
