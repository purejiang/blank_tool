// ==================== 运行时下载 ====================
import { ipcRenderer } from 'electron';
import { IPC_CHANNEL_NAMES } from '../../shared/ipc/channels';
import { ipcInvoke } from '../core/ipcInvoke';
import type { RuntimeStatusSnapshot } from '../../shared/runtime/types';

const getRuntimeStatus = () =>
  ipcInvoke(IPC_CHANNEL_NAMES.getRuntimeStatus) as Promise<RuntimeStatusSnapshot>;

const runtimeEnsure = () =>
  ipcInvoke(IPC_CHANNEL_NAMES.runtimeEnsure) as Promise<RuntimeStatusSnapshot>;

const onRuntimeStatus = (callback: (snapshot: RuntimeStatusSnapshot) => void) => {
  const handler = (_event: Electron.IpcRendererEvent, data: RuntimeStatusSnapshot) => callback(data);
  ipcRenderer.on(IPC_CHANNEL_NAMES.runtimeStatus, handler);
  return () => ipcRenderer.removeListener(IPC_CHANNEL_NAMES.runtimeStatus, handler);
};

export const runtimeEventsApi = {
  getRuntimeStatus,
  runtimeEnsure,
  onRuntimeStatus,
};
