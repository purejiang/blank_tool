/**
 * python/paths — runtime path resolution.
 *
 * 三个曾经在 macOS 上出问题、且彼此相关的点：
 *
 *  1. `runtimeExecutable` 是相对 `runtime/` 的，设置页曾经按 app base 解析，
 *     显示成 `<app>/python/...` 这个永远不存在的路径。
 *  2. 绝对路径覆盖（用户用文件选择器挑的系统解释器）曾被拼到 runtime 目录下，
 *     `fs.access` 永远失败，用户的选择被静默忽略。
 *  3. 默认值与旧配置里的分隔符可能是 Windows 反斜杠；在 POSIX 上 `\` 不是
 *     分隔符，直接 `path.join` 会得到 `preload\index.mjs` 这种不存在的单文件名
 *     （macOS 上 preload 因此加载失败）。
 *
 * electron / electron-log 被 mock：只测纯解析逻辑 + fs 探测。
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import path from 'node:path'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'

vi.mock('electron', async () => {
  const os = await import('node:os')
  const path = await import('node:path')
  return {
    app: {
      isPackaged: false,
      getPath: () => path.join(os.tmpdir(), 'bt-paths-home'),
    },
  }
})
vi.mock('electron-log', () => ({
  default: { info: () => undefined, warn: () => undefined, error: () => undefined },
}))

import {
  resolvePathFromBase,
  resolveRuntimeExecutablePath,
  resolvePythonExecutable,
} from '@/main/python/paths'
import { PATH_CONFIG_DEFAULTS } from '@/shared/config/pathConfig'

// 裸解释器名：Windows 是 python，macOS/Linux 是 python3。
const SYSTEM_PYTHON = process.platform === 'win32' ? 'python' : 'python3'

let base = ''

beforeAll(() => {
  base = mkdtempSync(path.join(tmpdir(), 'bt-paths-'))
  // Windows 的 getAppLocalDataPath 走 LOCALAPPDATA；隔离掉真实用户目录，
  // 避免本机已下载的 runtime/ 影响「回退到系统解释器」等用例。
  vi.stubEnv('LOCALAPPDATA', path.join(tmpdir(), 'bt-paths-localappdata'))
})

afterAll(() => {
  vi.unstubAllEnvs()
  try { rmSync(base, { recursive: true, force: true }) } catch { /* windows lock */ }
})

/** 内置解释器在 runtime/ 下的相对路径（按当前平台默认值）。 */
function defaultRuntimeRel(): string {
  return PATH_CONFIG_DEFAULTS.runtimeExecutable.split(/[\\/]+/).join(path.sep)
}

function makeRuntimePython(rel = defaultRuntimeRel()): string {
  const target = path.join(base, 'runtime', rel)
  mkdirSync(path.dirname(target), { recursive: true })
  writeFileSync(target, 'stub')
  return target
}

describe('resolveRuntimeExecutablePath', () => {
  it('把 runtimeExecutable 解析到 runtime/ 下（与实际 spawn 的解释器一致）', () => {
    const out = resolveRuntimeExecutablePath(base, PATH_CONFIG_DEFAULTS.runtimeExecutable)
    expect(out).toBe(path.join(base, 'runtime', ...defaultRuntimeRel().split(path.sep)))
    // 绝不是「相对 app base」的那个假路径
    expect(out).not.toBe(path.join(base, ...defaultRuntimeRel().split(path.sep)))
  })

  it('绝对路径原样返回（用户用文件选择器挑的系统解释器）', () => {
    const abs = path.resolve(base, 'sys-python', 'python')
    expect(resolveRuntimeExecutablePath(base, abs)).toBe(abs)
  })

  it('空值返回空串（「未配置」与「解析成 baseDir」必须可区分）', () => {
    expect(resolveRuntimeExecutablePath(base, '')).toBe('')
  })

  it('去掉开头的 ./ 或 .\\，并兼容 Windows 分隔符', () => {
    const expected = path.join(base, 'runtime', 'python', 'python.exe')
    expect(resolveRuntimeExecutablePath(base, '.\\python\\python.exe')).toBe(expected)
    expect(resolveRuntimeExecutablePath(base, './python/python.exe')).toBe(expected)
  })

  it('resolvePathFromBase 保持原语义（绝对路径不动）', () => {
    const abs = path.resolve(base, 'x', 'y')
    expect(resolvePathFromBase(base, abs)).toBe(abs)
    expect(resolvePathFromBase(base, '.\\backend')).toBe(path.join(base, 'backend'))
  })

  it('旧配置的 Windows 风格相对路径在 POSIX 上也能解析', () => {
    // 这是 macOS 上 preload 加载失败的根因：`\` 在 POSIX 上是文件名字符。
    expect(resolvePathFromBase(base, 'preload\\index.mjs'))
      .toBe(path.join(base, 'preload', 'index.mjs'))
    expect(resolvePathFromBase(base, 'preload/index.mjs'))
      .toBe(path.join(base, 'preload', 'index.mjs'))
  })
})

describe('resolvePythonExecutable', () => {
  it('内置运行时存在时使用它', async () => {
    const expected = makeRuntimePython()
    const { pythonExecutable, absRuntimeDir } = await resolvePythonExecutable(
      { get: () => PATH_CONFIG_DEFAULTS.runtimeExecutable }, base,
    )
    expect(pythonExecutable).toBe(expected)
    expect(absRuntimeDir).toBe(path.join(base, 'runtime'))
  })

  it('配置的绝对覆盖存在时使用它（以前会被拼坏而静默忽略）', async () => {
    const abs = path.resolve(base, 'sys-python', 'python3')
    mkdirSync(path.dirname(abs), { recursive: true })
    writeFileSync(abs, 'stub')
    const { pythonExecutable } = await resolvePythonExecutable({ get: () => abs }, base)
    expect(pythonExecutable).toBe(abs)
  })

  it('配置无效时回退到内置默认路径', async () => {
    const expected = makeRuntimePython()
    const { pythonExecutable } = await resolvePythonExecutable(
      { get: () => path.join('python', 'missing-binary') }, base,
    )
    expect(pythonExecutable).toBe(expected)
  })

  it('旧配置的 Windows 风格路径也能命中内置解释器', async () => {
    const expected = makeRuntimePython(path.join('python', 'python.exe'))
    const { pythonExecutable } = await resolvePythonExecutable(
      { get: () => 'python\\python.exe' }, base,
    )
    expect(pythonExecutable).toBe(expected)
  })

  it('两者都不存在时回退到系统解释器（裸名，由 PATH 解析）', async () => {
    const empty = mkdtempSync(path.join(tmpdir(), 'bt-paths-empty-'))
    try {
      const { pythonExecutable } = await resolvePythonExecutable(
        { get: () => path.join('python', 'missing.exe') }, empty,
      )
      expect(pythonExecutable).toBe(SYSTEM_PYTHON)
    } finally {
      rmSync(empty, { recursive: true, force: true })
    }
  })
})
