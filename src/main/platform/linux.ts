import type { PlatformAdapter } from './types';

/**
 * Linux：沿用 Windows 的菜单/关窗策略（无应用菜单、关窗确认），
 * AppImage 由 electron-updater 支持，因此保留自动更新。
 */
export const linuxPlatform: PlatformAdapter = {
  id: 'linux',
  applicationMenuTemplate: () => null,
  hideOnWindowClose: false,
  trayIcon: () => ({ fileName: 'icon.png', isTemplateImage: false }),
  supportsAutoUpdate: true
};
