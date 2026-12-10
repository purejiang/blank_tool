# AGENTS.md

本文件为 OpenCode / Claude Code 会话提供本仓库的工作指引。仅记录容易踩坑、文件名看不出来、与默认约定不同的高信号信息。

## 常用命令

```bash
npm run dev          # 启动开发模式（electron-vite dev：构建 main/preload + renderer dev server + 自动拉起 Electron）
npm run lint         # vue-tsc --noEmit --pretty false（非 ESLint，是 Vue 类型检查）
npm run typecheck    # vue-tsc --noEmit（带详细输出）
npm run test         # vitest run（仅跑 TS 单测 + 集成测试）
npm run test:watch   # vitest 监听模式
npm run test:coverage
npm run test:contracts         # node scripts/test-contracts.mjs（自动挑 python3/python，校验 ≥3.10 + pytest）
npm run test:shared-contracts  # node --test tests/shared-contracts.test.mjs（IPC/路径字符串契约）
npm run check        # lint && typecheck && test（提交前一键三连）
npm run check:full   # check + 两套契约测试（发版质量门禁用；pytest 较慢）
npm run check:runtime # node scripts/check-runtime.mjs（按当前平台体检打包要用的 runtime/ 资产）
npm run build:win    # node scripts/build.mjs --win（--mac / --linux 同理，flag 之外的参数透传给 electron-builder）
npm run release      # 一键发版（仅 Windows；见下方"发版流程"）
```

Dev server 监听 `http://localhost:3000`（strictPort，端口被占会直接失败）。构建工具是 `electron-vite`（配置在 `electron.vite.config.ts`，分 main/preload/renderer 三段），renderer 的 `root` 是 `src/`，不是项目根；输出仍为 `dist/{main,preload,renderer}`，`package.json` 的 `main` 指向 `dist/main/main.js`。注意：electron-vite 对 main/preload 强制 `copyPublicDir = false`，`src/main/public` 的图标靠配置里的内联插件 `copy-main-public-assets` 拷入 `dist/main/`。

## 测试有四套，分别由不同运行器驱动（最容易踩坑）

| 命令 | 运行器 | 范围 | 配置 |
|---|---|---|---|
| `npm run test` | **vitest** | `tests/unit/**`、`tests/integration/**` | `vitest.config.ts`，环境 `happy-dom` |
| `npm run test:contracts`（`pytest tests/contracts/`） | **pytest** | 后端 handler 契约测试（Python） | `tests/contracts/conftest.py` 自动把 `backend/` 加入 `sys.path` |
| `npm run test:shared-contracts`（`node --test tests/shared-contracts.test.mjs`） | **node:test** | 校验 `src/shared/ipc/channels.ts` 与 `pathConfig.ts` 的字符串契约 | 无配置 |
| `npx playwright test` | **Playwright** | `tests/e2e/critical-flows.spec.ts` | `tests/e2e/playwright.config.ts` |

`npm run test` 在 `vitest.config.ts` 里显式 **exclude** 了 `tests/e2e/**` 和 `shared-contracts.test.mjs`，`npm run check` 也不包含两套契约测试；`npm run check:full` 会把它们一起跑（发版脚本用的就是它）。改了后端 handler 或 IPC 通道名后，至少跑一次 `npm run check:full`。

`tests/setup.ts` 给 happy-dom 补了 `localStorage` / `sessionStorage` 桩，单元测试里的 Pinia 持久化依赖它。

## TypeScript 不严格（重要约定）

`tsconfig.json` 显式关闭了 `strict`、`noImplicitAny`、`strictNullChecks`、`noUnusedLocals`、`noUnusedParameters`。**不要**按默认严格模式去"修复"已有代码，也不要在 PR review 时把 nullable 误判为 bug。新增代码可以写得严格些，但不要大面积重构老代码。

路径别名（在 `tsconfig.json` 和 `electron.vite.config.ts` 的 renderer 段都有定义）：`@/` → `src/renderer/`，另有 `@components`、`@views`、`@services`、`@stores`、`@composables`、`@utils`、`@assets`。

## 架构（三进程桌面应用）

```
Renderer (Vue 3 + Pinia + Vue Router + Naive UI)
  window.electronAPI  ←  contextBridge (src/preload/index.ts)
        │  IPC
Main Process (Electron, src/main/)
  src/main/ipc/{commandHandlers,configHandlers,electronHandlers,updateHandlers}.ts
        │  spawn Python 子进程，stdin/stdout JSON-RPC
Python Backend (backend/main.py)
  ApiHandler → 自动扫描 app/handlers/ 下的 API_MAP
```

### 通信与超时

- **Renderer → Main**：渲染层调 `window.electronAPI.*`，经 `contextBridge` 路由到 `src/main/ipc/` 下的 handler。
- **Main → Python**：`commandHandlers.ts` 通过 stdin 写 JSON-RPC 请求，按 `request.id` 在 `requestCallbacks` Map 里匹配响应。**默认超时是 300000ms（5 分钟），不是 30 秒**——长任务（反编译、签名）依赖这个。
- **流式响应**：被 `@streaming`（`backend/app/common/decorators.py`）装饰的 handler 在独立线程运行，多次回包 `finished: false`，主进程通过命名 IPC 通道（如 `stream-event`）转发给渲染层（logcat、下载进度等）。

### 后端自动发现

- **Handlers**：`backend/app/handlers/` 下任何导出 `API_MAP` 字典的 `.py` 都会被 `ApiHandler` 自动注册。键是方法名（如 `"adb.devices"`），值是 handler 函数。新增 handler 不需要改注册表。
- **Tools**：`backend/app/tools/` 下任何 `BaseTool` 子类被 `ToolManager` 自动发现。现有子类都经由两个中间基类之一：`BinaryTool`（exe，adb / aapt / zipalign / jarsigner）、`JavaTool`（.jar，apktool / apksigner / bundletool）。`ScriptTool` 下的 `PythonTool`（.py）/ `NodeTool`（.js）两条支线已删除——零子类、零实例，且 `runtime/` 并不分发 node。需要时再加（各约 5 行）。
- **Plugins**：扫描两个目录——内置 `backend/app/plugins/builtin/`（随应用分发）+ 用户目录 `<BT_PLUGINS_DIR>`。平铺 `.py` 带 `run(context, **params)` 即可加载，插件包目录则必须带 `manifest.json`；用户目录先扫，同名覆盖内置。内置目录当前为空；`white-label-packer`（白包打包）改为可分发插件，源码/导入包在 `plugins-dist/`，通过插件页「导入」安装（见 `docs/WHITE_LABEL_PACKER.md`）。

后端 Python 仅用标准库（`main.py`、`api_handler.py` 全部 import 自 stdlib + 本地 `app/` 包），**没有 `requirements.txt`**，开发时直接用系统或 `runtime/python/python.exe` 即可运行。

### 渲染层服务层

- `ServiceManager`（`src/renderer/services/ServiceManager.ts`）是 DI 容器：注册构造函数 + 依赖，首次 `getService()` 时懒加载。注册点在 `App.vue` 的 `registerServices()`。
- Pinia store（`src/renderer/stores/`）通过 `src/renderer/main.ts` 里的自定义 localStorage 持久化插件工作。store 声明 `persist: true` 或 `persist: { key }` 即自动同步 localStorage。

### 配置与路径

- **应用配置**：主进程用 `electron-store`（`src/main/stores/appStore.ts`），带 JSON schema 校验和版本化迁移。渲染层通过 `window.electronAPI.appConfig.get/set/getAll` 访问。
- **后端配置**：`backend/.env`（实际只有 `APP_VERSION`、`PROJECT_NAME`）+ `backend/server.config.json`（从 `server.config.example.json` 拷贝），由 `app/utils/env.py` 加载。关键 env：`BT_RUNTIME_DIR`、`BT_CACHE_DIR`、`BT_OUTPUT_DIR`、`BT_JAVA_BIN`、`BT_LOG_LEVEL`。**`server.config.json` 里的路径是相对于 `backend/` 目录的**（如 `../cache`）。
- **共享路径配置**：`src/shared/config/pathConfig.ts` 定义 `PATH_CONFIG_DEFAULTS`、`APP_CONFIG_KEYS`，主进程和渲染层都用它。
- **共享 IPC 通道名**：`src/shared/ipc/channels.ts` 集中定义所有 IPC 通道字符串。**改通道名必须同步 `tests/shared-contracts.test.mjs`**，否则契约测试会挂。

### 路径解析（开发 vs 打包）

- **Dev**（`!app.isPackaged`）：所有路径相对项目根。
- **Production**（`app.isPackaged`）：路径相对 `process.resourcesPath`——即 `electron-builder` 把 `extraResources` 放置的位置（见 `package.json` 的 `build.extraResources`：`backend/` 和 `runtime/` 都会被拷过去）。

判别逻辑集中在 `src/main/python/paths.ts` 的 `getBaseDir()`，请勿在别处重新实现。

**平台相关的路径约定（改 `PATH_CONFIG_DEFAULTS` 前必读）**：

- 默认值里的相对路径**一律用正斜杠**（`preload/index.mjs`、`renderer/index.html`）。字面量 `\` 在 POSIX 上不是分隔符，`path.join` 会把它拼成 `dist/preload\index.mjs` 这种不存在的单文件名——macOS 上表现为 preload 加载失败、`window.electronAPI` 缺失。
- `runtimeExecutable` 按平台分流：Windows 是 `python/python.exe`，macOS/Linux 是 `python/bin/python3`。
- 配置里残留的 Windows 反斜杠由 `src/main/utils/configPaths.ts` 的 `joinConfigPath` 归一化（`resolvePathFromBase` / `resolveRuntimeExecutablePath` / `resolvePathFromMainDir` 都走它），**不要**再用 `path.join(base, rawValue)` 直接拼配置值。

### 内置运行时（`runtime/`）

打包时会随应用分发，包含：`adb/`、`aapt/`（aapt2）、`apktool/`（.jar）、`bundletool/`（.jar）、`android/`（zipalign、apksigner.jar）、`jre/`（java、jarsigner）、`python/`。所有外部工具都从这里调用，不要假设系统 PATH 里有 `adb`/`java` 等。

**布局随平台不同**（代码里的默认路径在 `backend/app/tools/tool_manager.py` 的 `_default_tool_path`）：

| 工具 | Windows | macOS / Linux |
|---|---|---|
| adb | `adb/adb.exe` | `adb/adb` |
| aapt2 | `aapt/aapt2.exe` | `aapt/aapt2` |
| zipalign | `android/zipalign.exe` | `android/zipalign` |
| apksigner | `android/apksigner.jar` | `android/apksigner.jar` |
| java / jarsigner | `jre/bin/*.exe` | `jre/bin/java`、`jre/bin/jarsigner` |
| 后端解释器 | `python/python.exe` | `python/bin/python3` |

**注意**：`runtime/` 不入库（见 `.gitignore`），每台机器/每个平台各自装配。打包前跑 `npm run check:runtime`（`scripts/build.mjs` 也会自动跑）会按目标平台列出缺失项；装配清单与来源见 `docs/MACOS.md`。dev 下缺解释器会回退到系统 `python`/`python3`，但打包版必须补齐，否则没装 Python 的机器后端起不来。

### macOS 开发（易踩坑）

- **应用菜单不能置空**：macOS 的 Cmd+C/V/A/Z、Cmd+Q、Cmd+M 由菜单 role 派发，`Menu.setApplicationMenu(null)` 会让它们静默失效。平台差异集中在 `src/main/platform/`（`win32.ts` / `darwin.ts` / `linux.ts`），改行为请改适配器，不要在业务代码里散落 `process.platform`。
- **关窗 = 隐藏**：`darwin` 适配器 `hideOnWindowClose: true`；真正的退出走 `before-quit`（`quitDialog.ts` 用 `getIsAppQuitting()` 放行关闭），否则 hide-on-close 会把 `Cmd+Q` 吞掉。
- **后端要 Python ≥3.10**：macOS 自带 `/usr/bin/python3` 是 3.9，`backend/main.py` 有启动守卫会直接报错退出（错误信息里会说明）。开发时装 `python@3.12`，或在设置页把 Python 指向 3.10+ 解释器。
- **runtime 二进制架构与隔离**：arm64 机器上必须是 arm64（JRE/Python 尤其），从外部拷入的文件要 `xattr -dr com.apple.quarantine runtime`，且不能丢可执行位（`chmod +x`）。
- **自用不需要证书，但不能 Finder 双击**：本机实测（macOS 26/Apple Silicon），未签名 Electron bundle 用 `open`/Finder 启动会秒退（Electron 官方 pristine 包同样复现，`securityd -67062 code object is not signed at all`）。自用启动用 `npm run start:mac`（直接执行 `Contents/MacOS/Blank Tool`，并剥掉 `ELECTRON_RUN_AS_NODE`）；Finder 双击/对外分发需要 Developer ID + notarize（见 `docs/MACOS.md` §5）。
- **打包链路**：`build.mjs` 默认复用 `node_modules/electron/dist`（避免 electron-builder 去 GitHub 重下），mac 未启用证书时由 `scripts/afterPack.cjs` 对外层 bundle 做一次 ad-hoc 重签（修复改名导致的 CodeResources 失配）；**不要**用 `codesign --deep`，嵌套框架被换成普通 ad-hoc 后 AMFI 会拒绝加载。


## 工作区完整性标签（本机开发陷阱，症状极具误导性）

如果 `npm run dev` 在 `starting electron app...` 之后 **Electron 静默秒退**（无窗口、无任何输出、`electron.log` 无新增、`%APPDATA%\<name>` 无写入），或者 esbuild 报 `remove ...\Temp\esbuild-...: Access is denied`（临时文件删不掉，但手动 `Remove-Item` 能删），**先查这一条**：

```powershell
icacls . | Select-String Mandatory          # 出现 Low Mandatory Level 即中招
icacls . /setintegritylevel Medium          # 修复：只改根目录，子项自动继承更新
```

带 Low 完整性标签的镜像会让**由它启动的进程也被降级为 Low**，于是 `node_modules\electron\dist\electron.exe` 的 Chromium 初始化写不了 `%TEMP%`/`%APPDATA%`（Medium）→ `CHECK` fail-fast（退出码 `0x80000003`，零输出）；`@esbuild/esbuild.exe` 同理删不掉系统 `%TEMP%` 里的临时文件。DSH 沙箱再以受限模式在本工作区跑会话时会重新打上该标签，**会复发**。完整复盘、隔离实验与已排除的错误方向见 `docs/TROUBLESHOOTING.md`。

## 发版流程

发版流程由三份文档共同规定：

- **分支策略与分支纪律**（dev/main 模型、合并规则、会话起步检查）：见 `.agents/rules/BRANCHING.md`
- **通用发版规范**（版本号与 tag 规则、质量门禁、GitHub Release、存储治理、检查清单模板）：见 `.agents/rules/RELEASE_GENERAL.md`
- **本项目 Electron 特有部分**（npm run release 用法与前置条件、版本号与产物事实、失败恢复地图、手动兜底发布）：见 `.agents/rules/RELEASE_GUIDE.md`

- **失败恢复与断点续跑**：build / release / upload 阶段失败后用 `npm run release -- --version=<同版本>` 重跑，脚本会跳过 bump/merge/tag 从构建/发布继续；若改过源码则必须换新版本号。详见 RELEASE_GUIDE §1.1 / §3。
- **前端/服务端独立版本**：`package.json.version` 与 tag 是前端版本；`backend/.env` 和 `server.config.example.json` 的 `APP_VERSION` 是服务端版本（状态栏显示）。后端有改动时发版加 `--service-version=X.Y.Z`，否则服务端版本保持原值。

## 其他约定

- 仓库根有 `dev-app-update.yml`，是 `electron-updater` 在开发模式下的测试配置，**不要提交生产凭证**。
- 没有 CI workflow（`.github/` 目录不存在），所有检查靠本地 `npm run check` / `npm run check:full`。
- 国际化在 `src/renderer/i18n/`（zh-CN、en-US），UI 文案改动需同步两个语言文件。
- 样式：单一 token 命名空间 `--app-*`。颜色（浅/深两套）在 `src/renderer/assets/styles/themes.css`，非颜色 token（间距/圆角/字体/阴影/页宽/控制台色）在 `variables.css`，跨页复用的通用类在 `common/components.css`（一律 `app-` 前缀，避免全局规则静默命中组件同名类），全局重置在 `main.css`，第三方覆盖在 `naive-overrides.css`；加载顺序见 `main.ts`。主题切换靠 `data-theme`（浅色/深色/自动）**不是** `prefers-color-scheme`。组件里禁止写死色值和字体栈：颜色只有 `--app-font` / `--app-font-mono` 两个字体栈，新增色相必须 light / dark 两边都加。
- 提交信息、文档、注释混用中英文是本仓库的常态，无需统一。
  
# 项目规则

## 外部文件加载

关键提示：当你遇到文件引用（例如，@.agents/general.md）时，使用你的阅读工具按需加载。这些文件与当前正在进行的特定任务相关。

说明：

- 不要预先加载所有引用 - 根据实际需求使用延迟加载
- 加载时，将内容视为覆盖默认设置的强制性指令
- 必要时递归地遵循引用
