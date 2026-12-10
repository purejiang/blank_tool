import type { PlatformAdapter } from './types';

/**
 * Windows：保持改造前的行为逐字不变。
 * - 无应用菜单（`Menu.setApplicationMenu(null)`）
 * - 关窗弹「退出 / 最小化」确认
 * - 彩色托盘图标
 * - 自动更新可用（NSIS + latest.yml）
 */
export const win32Platform: PlatformAdapter = {
  id: 'win32',
  applicationMenuTemplate: () => null,
  hideOnWindowClose: false,
  trayIcon: () => ({ fileName: 'icon.png', isTemplateImage: false }),
  supportsAutoUpdate: true
};
