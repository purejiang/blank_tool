import { ipcMain } from 'electron';
import { IPC_CHANNEL_NAMES } from '../../shared/ipc/channels';
import { getRuntimeStatus } from '../runtime/manager';

export function setupRuntimeHandlers(
  ensurePythonProcess?: () => Promise<unknown | null>
): void {
  ipcMain.handle(IPC_CHANNEL_NAMES.getRuntimeStatus, () => getRuntimeStatus());

  ipcMain.handle(IPC_CHANNEL_NAMES.runtimeEnsure, async () => {
    const proc = ensurePythonProcess ? await ensurePythonProcess() : null;
    const snapshot = getRuntimeStatus();
    if (!proc && snapshot.phase !== 'error') {
      return {
        ...snapshot,
        phase: 'error' as const,
        error: snapshot.error || '本地服务启动失败',
        updatedAt: Date.now(),
      };
    }
    return snapshot;
  });
}
