import { ipcMain, app, BrowserWindow } from 'electron';
import { IPC_CHANNEL_NAMES } from '../../shared/ipc/channels';
import { isUpdateInstallInProgress } from '../updater/updater';
import { getIsAppQuitting } from '../state';
import { platform } from '../platform';

let quitDialogResolver: ((action: string) => void) | null = null;
// `ipcMain.handle` can only be registered once per channel, while this function
// runs for every window the app creates (e.g. after `activate` on macOS).
let handlerRegistered = false;

export function setupQuitDialog(window: BrowserWindow): void {
  if (!handlerRegistered) {
    handlerRegistered = true;
    ipcMain.handle(IPC_CHANNEL_NAMES.respondQuitDialog, (_event, action: string) => {
      if (quitDialogResolver) {
        quitDialogResolver(action);
        quitDialogResolver = null;
      }
    });
  }

  window.on('close', async (e) => {
    if (isUpdateInstallInProgress()) return;
    // `app.quit()` (Cmd+Q, tray「退出」) fires `before-quit` first, which sets
    // this flag — the window must be allowed to close, otherwise a hide-on-close
    // platform would swallow the quit and the app could never exit.
    if (getIsAppQuitting()) return;

    // macOS convention: closing the window hides it; the app stays in the Dock
    // until the user quits explicitly.
    if (platform.hideOnWindowClose) {
      e.preventDefault();
      window.hide();
      return;
    }

    if (quitDialogResolver) return;
    e.preventDefault();
    window.webContents.send(IPC_CHANNEL_NAMES.showQuitDialog);
    const action = await new Promise<string>(resolve => { quitDialogResolver = resolve; });
    if (action === 'quit') {
      window.destroy();
      app.quit();
    } else if (action === 'minimize') {
      window.hide();
    }
  });
}
