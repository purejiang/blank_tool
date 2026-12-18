import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { log } from '@utils/logger'
import { formatDownloaded, formatSpeed } from '@utils/format'
import { notifySystem } from '@utils/systemNotify'
import serviceManager from '@services/ServiceManager'
import i18n from '../i18n'
import type { RuntimeStatusSnapshot } from '../../shared/runtime/types'
import { useToolStore } from './toolStore'

/**
 * 运行时组件下载状态（全局订阅 runtime-status 事件）。
 *
 * - `status.components` 供设置页「运行环境」展示每个组件的进度/状态；
 * - 后台下载期间用应用内通知（NotificationService）展示总进度，结束/失败后
 *   转为完成/失败通知，同时发一条系统通知（受「系统通知」开关控制）；
 * - 全部结束后刷新工具探测结果。
 */
export const useRuntimeStore = defineStore('runtime', () => {
  const status = ref<RuntimeStatusSnapshot | null>(null)
  const components = computed(() => status.value?.components || [])
  const backgroundActive = computed(() => status.value?.backgroundActive === true)

  let unsubscribe: (() => void) | null = null
  let initPromise: Promise<void> | null = null
  let sawBackground = false
  let notificationId: number | null = null
  let lastNotificationAt = 0

  async function getNotificationService(): Promise<any | null> {
    try {
      return await serviceManager.getService('notification')
    } catch {
      return null
    }
  }

  function backgroundComponents(snapshot: RuntimeStatusSnapshot) {
    return (snapshot.components || []).filter((c) => !c.required)
  }

  function summarize(snapshot: RuntimeStatusSnapshot) {
    const bg = backgroundComponents(snapshot)
    const total = bg.length
    const done = bg.filter((c) => c.state === 'installed').length
    const active = bg.find((c) => c.state === 'downloading' || c.state === 'extracting')
    let fraction = done
    if (active) fraction += Math.max(0, Math.min(1, (active.percent || 0) / 100))
    const percent = total > 0 ? Math.round((fraction / total) * 100) : 0
    return { total, done, percent, active }
  }

  async function handleBackground(snapshot: RuntimeStatusSnapshot): Promise<void> {
    const { t } = i18n.global
    const bg = backgroundComponents(snapshot)
    if (bg.length === 0) return

    if (snapshot.backgroundActive) {
      const wasSaw = sawBackground
      sawBackground = true
      const now = Date.now()

      if (notificationId === null) {
        const ns = await getNotificationService()
        if (ns && notificationId === null) {
          notificationId = ns.loading(t('runtime.backgroundTitle'), t('runtime.backgroundPreparing'))
        }
      }
      if (!wasSaw || now - lastNotificationAt >= 200) {
        lastNotificationAt = now
        const sum = summarize(snapshot)
        const ns = await getNotificationService()
        if (ns && notificationId !== null) {
          let message: string
          if (sum.active) {
            const base = t('runtime.backgroundProgress', {
              name: sum.active.name,
              size: formatDownloaded(sum.active.received, sum.active.total),
              percent: Math.round(sum.active.percent || 0),
              done: sum.done,
              total: sum.total,
            })
            const speed = formatSpeed(sum.active.speed)
            message = speed ? `${base} · ${speed}` : base
          } else {
            message = t('runtime.backgroundProgressIdle', { done: sum.done, total: sum.total })
          }
          ns.updateLoading(notificationId, t('runtime.backgroundTitle'), message, sum.percent)
        }
      }
      return
    }

    if (!sawBackground) return
    sawBackground = false
    lastNotificationAt = 0

    const failed = bg.filter((c) => c.state === 'failed')
    const ns = await getNotificationService()
    if (failed.length > 0) {
      const names = failed.map((c) => c.name).join(', ')
      const title = t('runtime.backgroundFailedTitle')
      const message = t('runtime.backgroundFailedMessage', { names })
      if (ns && notificationId !== null) {
        ns.failLoading(notificationId, title, message, undefined, 8000)
      } else if (ns) {
        ns.error(title, message, 8000)
      }
      void notifySystem(title, message)
    } else {
      const title = t('runtime.backgroundDoneTitle')
      const message = t('runtime.backgroundDoneMessage')
      if (ns && notificationId !== null) {
        ns.completeLoading(notificationId, title, message, undefined, 5000)
      } else if (ns) {
        ns.success(title, message, 5000)
      }
      void notifySystem(title, message)
    }
    notificationId = null

    useToolStore().fetchTools(true).catch((e) => log.error('Tool refresh after runtime download failed:', e))
  }

  function applySnapshot(snapshot: RuntimeStatusSnapshot): void {
    if (!snapshot) return
    status.value = snapshot
    void handleBackground(snapshot).catch((e) => log.error('runtime notification failed:', e))
  }

  async function init(): Promise<void> {
    if (initPromise) return initPromise
    initPromise = (async () => {
      const api = window.electronAPI as any
      if (typeof api?.onRuntimeStatus === 'function' && !unsubscribe) {
        unsubscribe = api.onRuntimeStatus((snapshot: RuntimeStatusSnapshot) => applySnapshot(snapshot))
      }
      if (typeof api?.getRuntimeStatus === 'function') {
        try {
          const snapshot = await api.getRuntimeStatus() as RuntimeStatusSnapshot
          if (snapshot) applySnapshot(snapshot)
        } catch { /* ignore */ }
      }
    })()
    return initPromise
  }

  return { status, components, backgroundActive, init, applySnapshot }
})
