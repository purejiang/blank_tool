/**
 * 主进程共享的路径默认值。
 *
 * 分隔符一律用正斜杠：`path.join` 在 Windows 上同样接受 `/`，而字面量 `\`
 * 在 macOS/Linux 上会被当成**文件名字符**而不是分隔符——旧默认值
 * `preload\index.mjs` 因此在 macOS 上解析成 `dist/preload\index.mjs` 这种
 * 不存在的单文件名，preload 加载失败，渲染层拿不到 `window.electronAPI`。
 * 每个相对路径在解析时还会再走一次分隔符归一化（见 main/utils/configPaths），
 * 以兼容旧配置里残留的反斜杠。
 *
 * 本模块只被主进程引用（渲染层拿的是 IPC 回传的已解析绝对路径），
 * 所以这里读 `process.platform` 是安全的；仍保留 typeof 守卫以防将来被
 * 渲染层误引用。
 */
const IS_WINDOWS = typeof process !== 'undefined' && process.platform === 'win32';

export const PATH_CONFIG_DEFAULTS = {
  // `runtime/` 是随应用分发的工具 + 解释器容器，不可由用户配置，
  // 因此只有这一个共享默认值（来源唯一）。
  runtime: 'runtime',
  server: 'backend',
  serverEntry: 'main.py',
  // 内置解释器：Windows 分发是 runtime/python/python.exe，
  // macOS/Linux 分发是 python-build-standalone 的 runtime/python/bin/python3。
  runtimeExecutable: IS_WINDOWS ? 'python/python.exe' : 'python/bin/python3',
  // 空 = 跟随应用自身运行的 Node（Electron 内置）。
  nodePath: '',
  devServerUrl: 'http://localhost:3000',
  rendererEntry: 'renderer/index.html',
  preloadCandidates: [
    'preload/index.mjs',
    'preload/preload.mjs',
    'preload/index.js',
    'preload/preload.js',
    'preload/index.cjs',
    'preload/preload.cjs'
  ]
} as const;

export const APP_CONFIG_KEYS = {
  server: 'server',
  serverEntry: 'serverEntry',
  runtimeExecutable: 'runtimeExecutable',
  nodePath: 'nodePath',
  devServerUrl: 'devServerUrl',
  rendererEntry: 'rendererEntry',
  preloadCandidates: 'preloadCandidates'
} as const;

export type WritableAppConfigKey =
  | 'app'
  | 'server'
  | 'serverEntry'
  | 'runtimeExecutable'
  | 'devServerUrl'
  | 'rendererEntry'
  | 'preloadCandidates'
  | 'commands'
  | 'logs'
  | 'output'
  | 'language'
  | 'theme'
  | 'timeout'
  | 'enableNotifications'
  | 'autoDeleteOutputOnTaskRemove'
  | 'useProxyForDownload'
  | 'automation'
  | 'adbPath'
  | 'aaptPath'
  | 'apktoolPath'
  | 'bundletoolPath'
  | 'javaPath'
  | 'nodePath'
  | 'signatureConfigs'
  | 'runtimeManifest'
