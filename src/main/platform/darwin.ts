import type { PlatformAdapter } from './types';

/**
 * macOS：
 * - 安装最小应用菜单（App / Edit / Window）。不能像 Windows 那样把菜单置空：
 *   Cmd+C/V/A/Z 由 Edit 菜单的 role 派发，Cmd+Q / Cmd+M 由 App / Window 菜单派发。
 * - 关窗 = 隐藏窗口（Dock 里仍可激活，Cmd+Q 或托盘「退出」才真正退出）。
 *   真正的退出走 `before-quit`，由 quitDialog 的状态位放行关闭。
 * - 托盘用单色 template 图标（22pt，@2x 由 Electron 自动匹配）。
 * - 自动更新关闭：未签名构建无法完成 electron-updater 的下载安装。
 */
export const darwinPlatform: PlatformAdapter = {
  id: 'darwin',
  applicationMenuTemplate: () => [
    // 显式 label：菜单栏标题默认取 `app.name`（package.json 的 name = "blank_tool"），
    // 直接显示成小写下划线名。bundle 的 CFBundleName 是 productName "Blank Tool"。
    { label: 'Blank Tool', role: 'appMenu' },
    { role: 'editMenu' },
    { role: 'windowMenu' }
  ],
  hideOnWindowClose: true,
  trayIcon: () => ({ fileName: 'iconTemplate.png', isTemplateImage: true }),
  supportsAutoUpdate: false
};
