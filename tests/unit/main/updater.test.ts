import { describe, it, expect, beforeEach, vi } from 'vitest'
import { UPDATE_ERROR_UNSUPPORTED_PLATFORM } from '@/shared/ipc/updateCodes'

// 平台适配层被替换成一个可切换的桩：这些用例描述的是「自动更新可用」的平台
// （Windows/AppImage）上的接线，以及 macOS 未签名构建的降级路径。
const { mockPlatform } = vi.hoisted(() => ({
  mockPlatform: { supportsAutoUpdate: true },
}))

vi.mock('@/main/platform', () => ({ platform: mockPlatform }))

const mockOn = vi.fn()
const mockAutoUpdater = {
  on: mockOn,
  checkForUpdates: vi.fn(),
  quitAndInstall: vi.fn(),
  logger: null as unknown,
  autoDownload: false,
  allowDowngrade: false,
  allowPrerelease: false,
}

vi.mock('electron-updater', () => ({
  autoUpdater: mockAutoUpdater,
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    // macOS/Linux 的 getAppLocalDataPath 走 app.getPath('home')（Windows 用
    // LOCALAPPDATA 环境变量），因此这个桩必须提供 getPath。
    getPath: vi.fn(() => '/tmp/bt-updater-test'),
  },
  BrowserWindow: {
    getAllWindows: vi.fn(() => []),
  },
}))

describe('updater', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    mockPlatform.supportsAutoUpdate = true
  })

  describe('initAutoUpdater', () => {
    it('configures updater with correct settings', async () => {
      const { initAutoUpdater } = await import('@/main/updater/updater')
      initAutoUpdater()

      expect(mockAutoUpdater.autoDownload).toBe(false)
      expect(mockAutoUpdater.allowDowngrade).toBe(false)
      expect(mockAutoUpdater.allowPrerelease).toBe(false)
    })

    it('registers all event listeners', async () => {
      const { initAutoUpdater } = await import('@/main/updater/updater')
      initAutoUpdater()

      const eventNames = mockOn.mock.calls.map((c: any[]) => c[0])
      expect(eventNames).toContain('update-available')
      expect(eventNames).toContain('update-not-available')
      expect(eventNames).toContain('download-progress')
      expect(eventNames).toContain('update-downloaded')
      expect(eventNames).toContain('error')
    })

    it('skips in dev mode', async () => {
      const { app: electronApp } = await import('electron')
      ;(electronApp as any).isPackaged = false

      const { initAutoUpdater } = await import('@/main/updater/updater')
      initAutoUpdater()

      expect(mockOn).toHaveBeenCalled()
    })

    it('does not re-initialize if already initialized', async () => {
      const { initAutoUpdater } = await import('@/main/updater/updater')
      initAutoUpdater()
      const callCount = mockOn.mock.calls.length
      initAutoUpdater()
      expect(mockOn.mock.calls.length).toBe(callCount)
    })

    it('does nothing on platforms without auto-update (unsigned macOS)', async () => {
      mockPlatform.supportsAutoUpdate = false
      const { initAutoUpdater } = await import('@/main/updater/updater')
      initAutoUpdater()
      expect(mockOn).not.toHaveBeenCalled()
    })
  })

  describe('checkForUpdatesManual', () => {
    it('reports UNSUPPORTED_PLATFORM instead of hitting electron-updater', async () => {
      mockPlatform.supportsAutoUpdate = false
      const { checkForUpdatesManual } = await import('@/main/updater/updater')

      const result = await checkForUpdatesManual()

      expect(result.updateAvailable).toBe(false)
      expect(result.error).toBe(UPDATE_ERROR_UNSUPPORTED_PLATFORM)
      expect(mockAutoUpdater.checkForUpdates).not.toHaveBeenCalled()
    })
  })

  describe('quitAndInstall', () => {
    it('calls autoUpdater.quitAndInstall', async () => {
      const { quitAndInstall } = await import('@/main/updater/updater')
      quitAndInstall()
      expect(mockAutoUpdater.quitAndInstall).toHaveBeenCalledWith(false, true)
    })
  })
})
