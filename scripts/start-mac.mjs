// ============================================================
// scripts/start-mac.mjs — 启动构建好的 macOS .app（不经过 LaunchServices）
//
// 为什么要这个脚本：在 macOS 26+/Apple Silicon 上实测，**未签名（或仅 ad-hoc）
// 的 Electron bundle 通过 Finder / `open` 启动会立即退出**（用 pristine 的
// Electron.app 也能复现，与业务代码无关）。直接执行 bundle 内的可执行文件则正常。
// 自用阶段用这个脚本启动；需要 Finder 双击分发给别人时，必须 Developer ID 签名 +
// 公证（见 docs/MACOS.md §5）。
//
// 另外会剥掉 ELECTRON_RUN_AS_NODE：从 Electron 宿主进程（如 DSH）继承到该变量时，
// Electron 会以 Node 模式运行并立刻退出。
//
// Usage:
//   node scripts/start-mac.mjs                 # 默认 build/mac-arm64/Blank Tool.app
//   node scripts/start-mac.mjs "/Applications/Blank Tool.app"
// ============================================================

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

if (process.platform !== 'darwin') {
  console.error('[start:mac] 仅支持 macOS')
  process.exit(1)
}

const appPath = process.argv[2]
  ? resolve(process.argv[2])
  : resolve(root, 'build/mac-arm64/Blank Tool.app')

const binary = resolve(appPath, 'Contents/MacOS/Blank Tool')
if (!existsSync(binary)) {
  console.error(`[start:mac] 未找到构建产物：${binary}`)
  console.error('           先运行：npm run build:mac -- --dir')
  process.exit(1)
}

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

// stdio 用 ignore 而不是 inherit：GUI app 是长驻进程，继承父进程管道会让
// `npm run start:mac`（以及任何包着它的 shell 管道）永远不返回。
// 应用自己的日志在 ~/Library/Caches/blank_tool/logs/electron.log。
const child = spawn(binary, [], { env, stdio: 'ignore', detached: true })
child.unref()

console.log(`[start:mac] launched ${binary} (pid ${child.pid})`)
console.log('[start:mac] logs: ~/Library/Caches/blank_tool/logs/electron.log')
