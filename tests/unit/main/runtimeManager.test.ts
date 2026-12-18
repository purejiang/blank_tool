import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { getPlatformKey } from '@/main/runtime/manifest'
import { getAppLocalDataPath } from '@/main/utils/appPaths'

const pathsState = vi.hoisted(() => ({ baseDir: '' }))
const runtimeConfig = vi.hoisted(() => ({ manifestSource: '' }))
const remoteManifest = vi.hoisted(() => ({ text: '', error: '' }))

vi.mock('@/main/stores', () => ({
  getConfigValue: (key: string) => (key === 'runtimeManifest' ? runtimeConfig.manifestSource : undefined),
}))

vi.mock('electron', async () => {
  const pathMod = await import('node:path')
  return {
    app: {
      isPackaged: false,
      getPath: () => process.env.BT_RUNTIME_TEST_HOME || pathMod.join(process.env.TMPDIR || '/tmp', 'bt-runtime-home'),
    },
    BrowserWindow: { getAllWindows: () => [] },
  }
})

vi.mock('electron-log', () => ({
  default: { info: () => undefined, warn: () => undefined, error: () => undefined },
}))

vi.mock('@/main/python/paths', async () => {
  const pathMod = await import('node:path')
  return {
    getBaseDir: () => pathsState.baseDir,
    resolvePathFromBase: (base: string, rel: string) => pathMod.join(base, rel),
  }
})

vi.mock('@/main/runtime/downloader', async () => {
  const fsp = await import('node:fs')
  const pathMod = await import('node:path')
  return {
    downloadToFile: async ({ url, destPath, onProgress }: any) => {
      if (url.includes('fail')) throw new Error('simulated network failure')
      onProgress?.(5, 10)
      onProgress?.(10, 10)
      fsp.mkdirSync(pathMod.dirname(destPath), { recursive: true })
      fsp.writeFileSync(destPath, url.includes('required') ? 'REQUIRED-BIN' : 'BACKGROUND-BIN')
    },
    fetchTextFromUrl: async () => {
      if (remoteManifest.error) throw new Error(remoteManifest.error)
      return remoteManifest.text
    },
  }
})

let tmp = ''
let baseDir = ''

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timeout')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bt-runtime-manager-'))
  baseDir = path.join(tmp, 'app')
  fs.mkdirSync(baseDir, { recursive: true })
  pathsState.baseDir = baseDir
  process.env.BT_RUNTIME_TEST_HOME = path.join(tmp, 'home')
  fs.mkdirSync(process.env.BT_RUNTIME_TEST_HOME, { recursive: true })
  vi.stubEnv('LOCALAPPDATA', path.join(tmp, 'localappdata'))
  runtimeConfig.manifestSource = ''
  remoteManifest.text = ''
  remoteManifest.error = ''
  vi.resetModules()
})

afterEach(() => {
  vi.unstubAllEnvs()
  delete process.env.BT_RUNTIME_TEST_HOME
  try { fs.rmSync(tmp, { recursive: true, force: true }) } catch { /* ignore */ }
})

function writeManifest(components: unknown[]) {
  const platformKey = getPlatformKey()
  fs.writeFileSync(
    path.join(baseDir, 'runtime.manifest.json'),
    JSON.stringify({ platforms: { [platformKey]: components } })
  )
}

describe('componentInstallPath', () => {
  it('按 manifest 规则计算安装路径：file / extract / files（单条与多条公共父目录）', async () => {
    const { componentInstallPath } = await import('@/main/runtime/manager')
    const root = '/runtimes'

    expect(componentInstallPath({ format: 'file', dest: 'apktool/apktool.jar' } as any, root))
      .toBe(path.join(root, 'apktool', 'apktool.jar'))
    expect(componentInstallPath({ format: 'tar.gz', extract: { to: 'python' } } as any, root))
      .toBe(path.join(root, 'python'))
    expect(componentInstallPath({ format: 'zip', files: [{ from: 'a/adb', to: 'adb/adb' }] } as any, root))
      .toBe(path.join(root, 'adb', 'adb'))
    expect(componentInstallPath({
      format: 'zip',
      files: [
        { from: 'a/aapt2', to: 'aapt/aapt2' },
        { from: 'a/zipalign', to: 'android/zipalign' },
      ],
    } as any, root)).toBe(root)
  })
})

describe('runtime manager', () => {
  it('先安装 required 组件；就绪后自动转入后台下载其余组件', async () => {
    writeManifest([
      {
        id: 'python', name: 'Python', version: '1', required: true, format: 'file',
        url: 'https://x/required', dest: 'python/python.exe',
      },
      {
        id: 'apktool', name: 'Apktool', version: '1', format: 'file',
        url: 'https://x/bg', dest: 'apktool/apktool.jar',
      },
    ])
    const manager = await import('@/main/runtime/manager')

    await manager.ensureRequiredRuntime()
    const afterRequired = manager.getRuntimeStatus()
    expect(afterRequired.phase).toBe('ready')
    expect(afterRequired.completed).toContain('python')
    // 组件级状态：required 已完成，后台组件仍在进行/等待
    const pythonStatus = afterRequired.components.find((c) => c.id === 'python')
    expect(pythonStatus?.state).toBe('installed')
    expect(pythonStatus?.required).toBe(true)

    await waitFor(() => {
      const status = manager.getRuntimeStatus()
      return !status.backgroundActive && status.pending.length === 0 && status.completed.length === 2
    })
    const runtimeRoot = path.join(getAppLocalDataPath(), 'runtime')
    const stateJson = JSON.parse(fs.readFileSync(path.join(runtimeRoot, '.installed.json'), 'utf8'))
    expect(Object.keys(stateJson.components)).toEqual(expect.arrayContaining(['python', 'apktool']))
    expect(fs.readFileSync(path.join(runtimeRoot, 'python', 'python.exe'), 'utf8')).toBe('REQUIRED-BIN')
    expect(fs.readFileSync(path.join(runtimeRoot, 'apktool', 'apktool.jar'), 'utf8')).toBe('BACKGROUND-BIN')
    const finalStatus = manager.getRuntimeStatus()
    expect(finalStatus.components.every((c) => c.state === 'installed')).toBe(true)
  })

  it('required 组件下载失败时进入 error 状态并抛错', async () => {
    writeManifest([
      {
        id: 'python', name: 'Python', version: '1', required: true, format: 'file',
        url: 'https://x/fail', dest: 'python/python.exe',
      },
    ])
    const manager = await import('@/main/runtime/manager')
    await expect(manager.ensureRequiredRuntime()).rejects.toThrow(/Python.*simulated network failure/)
    const status = manager.getRuntimeStatus()
    expect(status.phase).toBe('error')
    expect(status.error).toMatch(/simulated network failure/)
    expect(status.components[0].state).toBe('failed')
    expect(status.components[0].error).toMatch(/simulated network failure/)
  })

  it('随包/开发环境 runtime 存在时直接就绪，不读取 manifest', async () => {
    fs.mkdirSync(path.join(baseDir, 'runtime'), { recursive: true })
    const manager = await import('@/main/runtime/manager')
    await manager.ensureRequiredRuntime()
    const status = manager.getRuntimeStatus()
    expect(status.phase).toBe('ready')
    expect(status.pending).toEqual([])
    expect(status.backgroundActive).toBe(false)
  })

  it('设置里的远程 manifest 链接：从 URL 拉取组件清单', async () => {
    runtimeConfig.manifestSource = 'https://mirror.example.com/runtime.manifest.json'
    remoteManifest.text = JSON.stringify({
      platforms: {
        [getPlatformKey()]: [
          {
            id: 'remote-tool', name: 'Remote Tool', version: '1', required: true, format: 'file',
            url: 'https://x/required', dest: 'remote-tool/tool.bin',
          },
        ],
      },
    })
    const manager = await import('@/main/runtime/manager')
    await manager.ensureRequiredRuntime()
    const status = manager.getRuntimeStatus()
    expect(status.phase).toBe('ready')
    expect(status.components.map((c) => c.id)).toEqual(['remote-tool'])
    expect(status.components[0].state).toBe('installed')
    const runtimeRoot = path.join(getAppLocalDataPath(), 'runtime')
    expect(fs.readFileSync(path.join(runtimeRoot, 'remote-tool', 'tool.bin'), 'utf8')).toBe('REQUIRED-BIN')
  })

  it('远程 manifest 拉取失败时回退内置清单', async () => {
    runtimeConfig.manifestSource = 'https://mirror.example.com/runtime.manifest.json'
    remoteManifest.error = 'simulated manifest failure'
    writeManifest([
      {
        id: 'python', name: 'Python', version: '1', required: true, format: 'file',
        url: 'https://x/required', dest: 'python/python.exe',
      },
    ])
    const manager = await import('@/main/runtime/manager')
    await manager.ensureRequiredRuntime()
    const status = manager.getRuntimeStatus()
    expect(status.phase).toBe('ready')
    expect(status.components.map((c) => c.id)).toEqual(['python'])
    expect(status.components[0].state).toBe('installed')
  })

  it('设置里的本地 manifest 文件路径：读取指定文件', async () => {
    const manifestFile = path.join(tmp, 'custom-runtime.manifest.json')
    fs.writeFileSync(manifestFile, JSON.stringify({
      platforms: {
        [getPlatformKey()]: [
          {
            id: 'bundletool', name: 'bundletool', version: '1', required: true, format: 'file',
            url: 'https://x/required', dest: 'bundletool/bundletool.jar',
          },
        ],
      },
    }))
    runtimeConfig.manifestSource = manifestFile
    const manager = await import('@/main/runtime/manager')
    await manager.ensureRequiredRuntime()
    const status = manager.getRuntimeStatus()
    expect(status.phase).toBe('ready')
    expect(status.components.map((c) => c.id)).toEqual(['bundletool'])
  })

  it('本地 manifest 文件不存在时回退内置清单', async () => {
    runtimeConfig.manifestSource = path.join(tmp, 'missing.manifest.json')
    writeManifest([
      {
        id: 'python', name: 'Python', version: '1', required: true, format: 'file',
        url: 'https://x/required', dest: 'python/python.exe',
      },
    ])
    const manager = await import('@/main/runtime/manager')
    await manager.ensureRequiredRuntime()
    const status = manager.getRuntimeStatus()
    expect(status.phase).toBe('ready')
    expect(status.components.map((c) => c.id)).toEqual(['python'])
  })
})
