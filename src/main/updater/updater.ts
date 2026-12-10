import { autoUpdater } from 'electron-updater'
import { app } from 'electron'
import path from 'path'
import log from 'electron-log'
import { IPC_CHANNEL_NAMES } from '../../shared/ipc/channels'
import { UPDATE_ERROR_UNSUPPORTED_PLATFORM } from '../../shared/ipc/updateCodes'
import { getAppLocalDataPath, ensureDir } from '../utils/appPaths'
import { broadcastToAllWindows } from '../utils/broadcast'
import { platform } from '../platform'

let initialized = false
let isInstalling = false

export function isUpdateInstallInProgress(): boolean {
  return isInstalling
}

function normalizeReleaseNotes(notes: unknown): string {
  if (!notes) return ''
  if (typeof notes === 'string') return notes
  if (Array.isArray(notes)) return notes.map(n => typeof n === 'string' ? n : (n?.note ?? '')).join('\n')
  return ''
}

export function initAutoUpdater(): void {
  if (initialized) return
  initialized = true

  // macOS 未签名构建无法完成 electron-updater 的下载/安装（需要 Developer ID
  // 签名 + zip 产物 + latest-mac.yml）。渲染层会收到 UNSUPPORTED_PLATFORM，
  // 提示用户手动下载安装包。
  if (!platform.supportsAutoUpdate) {
    log.info('AutoUpdater: disabled on this platform (unsigned macOS build)')
    return
  }

  autoUpdater.logger = log
  autoUpdater.autoDownload = false
  autoUpdater.allowDowngrade = false
  autoUpdater.allowPrerelease = false
  // 更新下载目录统一到 LOCALAPPDATA
  const updateCacheDir = path.join(getAppLocalDataPath(), 'updates')
  ensureDir(updateCacheDir)
  ;(autoUpdater as unknown as { cacheDir?: string }).cacheDir = updateCacheDir

  autoUpdater.on('checking-for-update', () => {
    log.info('AutoUpdater: checking for update...')
  })

  autoUpdater.on('update-available', (info) => {
    log.info('AutoUpdater: update available', info.version)
    broadcastToAllWindows(IPC_CHANNEL_NAMES.updateAvailable, {
      version: info.version,
      releaseNotes: normalizeReleaseNotes(info.releaseNotes),
      releaseDate: info.releaseDate || '',
    })
  })

  autoUpdater.on('update-not-available', (info) => {
    log.info('AutoUpdater: already up to date', info.version)
    broadcastToAllWindows(IPC_CHANNEL_NAMES.updateNotAvailable, { version: info.version })
  })

  autoUpdater.on('download-progress', (p) => {
    broadcastToAllWindows(IPC_CHANNEL_NAMES.downloadProgress, {
      percent: p.percent,
      bytesPerSecond: p.bytesPerSecond,
      transferred: p.transferred,
      total: p.total,
    })
  })

  autoUpdater.on('update-downloaded', (info) => {
    log.info('AutoUpdater: update downloaded', info.version)
    broadcastToAllWindows(IPC_CHANNEL_NAMES.updateDownloaded, { version: info.version })
  })

  autoUpdater.on('error', (err) => {
    log.error('AutoUpdater: error', err)
    broadcastToAllWindows(IPC_CHANNEL_NAMES.updateError, { message: err.message })
  })
}

export async function checkForUpdatesManual(): Promise<{
  updateAvailable: boolean
  version?: string
  releaseNotes?: string
  error?: string
}> {
  if (!platform.supportsAutoUpdate) {
    return { updateAvailable: false, error: UPDATE_ERROR_UNSUPPORTED_PLATFORM }
  }
  try {
    const result = await autoUpdater.checkForUpdates()
    if (result?.updateInfo) {
      const latestVersion = result.updateInfo.version
      const currentVersion = app.getVersion()
      // Only prompt update if latest is actually newer
      if (latestVersion === currentVersion) {
        return { updateAvailable: false }
      }
      return {
        updateAvailable: true,
        version: latestVersion,
        releaseNotes: normalizeReleaseNotes(result.updateInfo.releaseNotes),
      }
    }
    return { updateAvailable: false }
  } catch (e: any) {
    const msg = e?.message || String(e)
    log.error('AutoUpdater: manual check failed:', msg)
    return { updateAvailable: false, error: msg }
  }
}

export async function autoCheckForUpdates(): Promise<void> {
  if (!platform.supportsAutoUpdate) return
  try {
    await autoUpdater.checkForUpdates()
  } catch {
    // "no update available" throws in electron-updater; silently ignore for auto-check
  }
}

export async function downloadUpdate(): Promise<void> {
  try {
    await autoUpdater.downloadUpdate()
  } catch (e: any) {
    log.error('AutoUpdater: download failed:', e.message)
    throw e
  }
}

export function quitAndInstall(): void {
  isInstalling = true
  autoUpdater.quitAndInstall(false, true)
}
