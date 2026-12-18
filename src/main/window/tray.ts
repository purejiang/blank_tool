import { Tray, Menu, nativeImage, app } from 'electron';
import path from 'path';
import { getMainWindow, getTray, setTray } from '../state';
import { platform } from '../platform';

// electron-vite 的 ESM shim 注入 __dirname（指向 bundle 所在的 dist/main/）
function trayIconPath(fileName: string): string {
  return path.join(__dirname, 'assets', 'images', fileName);
}

export function createTray(): Tray {
  // 幂等：macOS 关窗 = 隐藏，`activate` 可能再次走到这里；重复 new Tray
  // 会在菜单栏叠出多个图标。
  const existing = getTray();
  if (existing && !existing.isDestroyed()) {
    return existing;
  }

  const { fileName, isTemplateImage } = platform.trayIcon();
  const iconImage = nativeImage.createFromPath(trayIconPath(fileName));
  if (isTemplateImage && !iconImage.isEmpty()) {
    // macOS template image：只取 alpha，随菜单栏明暗自动着色。
    iconImage.setTemplateImage(true);
  }

  const trayInstance = new Tray(iconImage.isEmpty() ? nativeImage.createEmpty() : iconImage);
  trayInstance.setToolTip('Blank Tool');

  const isZh = app.getLocale().startsWith('zh');

  const contextMenu = Menu.buildFromTemplate([
    {
      label: isZh ? '显示主窗口' : 'Show Window',
      click: () => {
        const mw = getMainWindow();
        if (mw) {
          mw.show();
          mw.focus();
        }
      }
    },
    {
      label: isZh ? '隐藏窗口' : 'Hide Window',
      click: () => {
        const mw = getMainWindow();
        if (mw) {
          mw.hide();
        }
      }
    },
    { type: 'separator' },
    {
      label: isZh ? '退出' : 'Quit',
      click: () => {
        app.quit();
      }
    }
  ]);

  trayInstance.setContextMenu(contextMenu);

  // macOS 不派发 tray 的 double-click（只在 Windows 上有效），保留不影响 mac。
  trayInstance.on('double-click', () => {
    const mw = getMainWindow();
    if (mw) {
      if (mw.isVisible()) {
        mw.hide();
      } else {
        mw.show();
        mw.focus();
      }
    }
  });

  setTray(trayInstance);
  return trayInstance;
}
