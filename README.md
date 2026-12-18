# Blank Tool (Android 开发工具箱)

Blank Tool 是一个基于 Electron + Vue 3 + Python 构建的现代化 Android 开发辅助工具。集成了常用的 Android 开发工具（ADB、Apktool、Bundletool 等），提供直观的图形化界面，简化开发者的日常工作流程。

## 功能特性

### 任务管理
- **远程下载**: 输入 URL 自动下载 APK，支持流式进度显示
- **一键操作**: 下载后自动执行分析、安装、反编译、重编译、重签名
- **任务队列**: 支持多任务并行，每个任务独立展开查看日志和输出
- **历史记录**: 任务记录本地持久化，重启不丢失

### 设备管理
- **设备连接**: 自动检测 USB 设备，支持 ADB TCP/IP 远程连接
- **设备控制**: 重启系统 / 恢复模式 / Bootloader，Shell 命令执行
- **应用管理**: 安装 APK/AAB/APKS，卸载、导出应用
- **Logcat**: 实时日志输出，支持按设备过滤

### APK 工具
- **应用分析**: 解析包名、版本、权限、SDK 信息
- **反编译/重编译**: 集成 Apktool，支持资源/源码选择性反编译
- **签名工具**: 支持自定义签名配置管理，V2 签名方案

### 自动化测试
- **原子操作**: 点击 / 滑动 / 文本输入 / 截图等单步设备操作
- **脚本编排回放**: 15 种步骤动作自由编排，失败自动截图，支持随时取消
- **操作录制**: 真机操作实时捕获为脚本步骤，停止录制后自动填入步骤编辑器
- **工程与脚本管理**: 多工程多脚本组织，支持 JSON 导入导出

### 主题系统
- **三模式切换**: 浅色 / 深色 / 自动（跟随系统）
- **CSS 变量驱动**: 全局统一配色，无缝切换

## 技术栈

- **前端**: Vue 3, Vite, Pinia, Vue Router, Naive UI
- **桌面框架**: Electron
- **后端**: Python 3 (JSON-RPC over stdin/stdout)
- **构建**: electron-builder（版本号由 package.json 驱动，发版脚本统一维护）

## 快速开始

### 环境要求
- Node.js 20+
- Python 3.10+ (开发后端时；macOS 自带的 3.9 不够)
- Git (版本号管理)

> 平台相关细节：macOS 上的运行时资产装配、自用打包（免签名）与已知差异见
> [docs/MACOS.md](docs/MACOS.md)。

### 开发

```bash
npm install          # 安装依赖
npm run dev          # 启动开发模式 (Vite HMR + Electron)
npm run lint         # 类型检查
npm run test         # vitest 单测 + 集成测试
npm run check        # lint + typecheck + test（提交前）
npm run check:full   # check + pytest/node:test 契约测试（发版门禁用）
npm run check:runtime # 打包前体检 runtime/ 资产（按当前平台）
```

### 打包

```bash
npm run build:win    # Windows (.exe)
npm run build:mac    # macOS (.dmg)
npm run build:linux  # Linux (AppImage)
npm run start:mac    # macOS：启动刚构建的 .app（未签名 bundle 不能用 Finder 双击）
```

打包前会把 `runtime/` 整个目录作为 `extraResources` 塞进安装包，所以每个平台都要先按
[docs/MACOS.md](docs/MACOS.md) 的清单装配对应平台的 `runtime/`；`npm run check:runtime`
会提前报缺。macOS 自用构建默认跳过证书签名、并复用本地 `node_modules/electron`，
打包后由 `scripts/afterPack.cjs` 对外层 bundle 做 ad-hoc 重签。注意：未签名 bundle 在
Finder 里双击会秒退（macOS 26/Apple Silicon 实测，Electron 官方 pristine 包同样如此），
自用请用 `npm run start:mac`；要 Finder 双击/对外分发需要 Developer ID + 公证。

前端版本（`package.json.version`，tag 在合并后创建）每次发版都会 bump；服务端版本独立维护
（`backend/.env` 与 `backend/server.config.example.json` 的 `APP_VERSION`），只有 `backend/` 有改动时
才用 `--service-version` 一起发布，否则保持原值。

> ⚠️ 不要手工改 `package.json` 的 `version` 然后直接跑默认 patch：bump 的基数是 package.json
> 的当前值，手工提前提到 2.5.0 后会发出 v2.5.1。要按手工改过的号发版，请用
> `npm run release -- --version=2.5.0`（版本载体已是该版本时脚本会跳过 bump 提交）。
> 产物名、latest.yml 的 `version`、应用内自报版本（`app.getVersion()`）都来自 package.json.version：tag 与它脱节
> 时，tag 对应的源码就再也构建不出发布出去的那个安装包（可复现性丢失）。

### 发布

```bash
npm run release                      # 一键发布：check:full 质量门禁 + bump + tag + 构建 + GitHub Release
npm run release -- --version=2.5.0   # 指定前端版本；该 tag 已存在时自动断点续跑
npm run release -- --version=2.6.0 --service-version=2.5.1   # 同时发布服务端版本（后端有改动时）
npm run release -- --dry-run         # 仅预览版本号与 release notes，不做修改
```

详细用法、断点续跑与失败恢复见 `.agents/rules/RELEASE_GUIDE.md`。

## 项目结构

```
blank_tool/
├── backend/                    # Python 后端
│   ├── app/
│   │   ├── handlers/           # API 处理器 (adb, apk, download, cache...)
│   │   ├── tools/              # 工具封装 (adb, apktool, bundletool...)
│   │   └── common/             # 公共模块 (decorators, exceptions...)
│   ├── plugins/                # 插件系统
│   └── main.py                 # 后端入口
├── src/
│   ├── main/                   # Electron 主进程
│   │   └── ipc/                # IPC 处理 (command, config, electron)
│   ├── preload/                # contextBridge 预加载
│   ├── renderer/               # Vue 3 前端
│   │   ├── views/              # 页面 (PackagePage, DevicePage, Settings...)
│   │   ├── components/         # 组件 (DeviceManager, StatusBar...)
│   │   ├── stores/             # Pinia 状态 (task, signature, index...)
│   │   ├── services/           # 服务层 (ServiceManager DI 容器)
│   │   ├── composables/        # 组合式函数
│   │   ├── i18n/               # 国际化 (zh-CN, en-US)
│   │   └── assets/styles/      # 样式 (themes, components)
│   └── shared/                 # 共享代码 (IPC channels, config)
├── scripts/                    # 构建脚本 (build.mjs)
├── runtime/                    # 内置运行时 (Python, ADB, JDK, Apktool...)
└── dist/                       # 构建输出
```

## 架构

```
Renderer (Vue 3)  ←→  Main (Electron)  ←→  Python Backend
  window.electronAPI    IPC handlers        stdin/stdout JSON-RPC
```

- **Renderer → Main**: `contextBridge` 暴露 `electronAPI`，调用 IPC handler
- **Main → Python**: 主进程 spawn Python 子进程，通过 stdin 发送 JSON-RPC 请求，stdout 读取响应
- **流式传输**: 后端 `@streaming` 处理器在独立线程运行，通过 `stream-event` IPC 通道推送数据
- **服务发现**: 后端自动扫描 `app/handlers/` 下的 `API_MAP`，前端通过 `ServiceManager` DI 容器管理服务

## 配置

- **超时时间**: 设置 → 请求超时 (10-600s)
- **签名管理**: 设置 → 签名配置 (添加 keystore 路径、别名、密码)
- **主题**: 右上角切换浅色/深色/自动

## 许可证

ISC License
