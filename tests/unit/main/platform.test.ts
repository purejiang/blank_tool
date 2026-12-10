/**
 * 平台适配层：macOS 与 Windows 的行为差异集中在这里。
 *
 * 这些断言钉住三件在 macOS 上会「静默失效」的事：
 *  - 应用菜单不能为 null（否则 Cmd+C/V/A/Z、Cmd+Q 没有 role 派发）；
 *  - 关窗要隐藏而不是退出；
 *  - 未签名构建不支持自动更新。
 */
import { describe, it, expect } from 'vitest'

import { resolvePlatform } from '@/main/platform'

describe('platform adapter', () => {
  it('win32 保持改造前行为：无菜单、关窗确认、自动更新开启', () => {
    const win = resolvePlatform('win32')
    expect(win.applicationMenuTemplate()).toBeNull()
    expect(win.hideOnWindowClose).toBe(false)
    expect(win.supportsAutoUpdate).toBe(true)
    expect(win.trayIcon()).toEqual({ fileName: 'icon.png', isTemplateImage: false })
  })

  it('darwin 安装 App/Edit/Window 菜单（标准快捷键由 role 派发）', () => {
    const mac = resolvePlatform('darwin')
    const template = mac.applicationMenuTemplate()
    expect(template).not.toBeNull()
    const roles = (template || []).map(item => item.role)
    expect(roles).toContain('appMenu')
    expect(roles).toContain('editMenu')
    expect(roles).toContain('windowMenu')
  })

  it('darwin 关窗即隐藏，且自动更新关闭（未签名构建）', () => {
    const mac = resolvePlatform('darwin')
    expect(mac.hideOnWindowClose).toBe(true)
    expect(mac.supportsAutoUpdate).toBe(false)
    expect(mac.trayIcon()).toEqual({ fileName: 'iconTemplate.png', isTemplateImage: true })
  })

  it('linux 沿用无菜单 + 关窗确认策略，保留 AppImage 自动更新', () => {
    const linux = resolvePlatform('linux')
    expect(linux.applicationMenuTemplate()).toBeNull()
    expect(linux.hideOnWindowClose).toBe(false)
    expect(linux.supportsAutoUpdate).toBe(true)
  })

  it('未知平台回落到 linux 策略', () => {
    expect(resolvePlatform('freebsd' as NodeJS.Platform).id).toBe('linux')
  })
})
