/**
 * 运行时组件下载状态（main → preload → renderer 共享）。
 *
 * - `phase` 只描述「后端启动所必需」的组件（manifest 里 `required: true`）的准备进度；
 *   全部就绪后进入 `ready`。
 * - 其余组件在 `ready` 之后由后台继续下载：`current.background === true`，
 *   期间 `backgroundActive` 为 true。
 * - `components` 给出清单里每个组件的实时状态/进度（设置页「运行环境」展示用）。
 */
export type RuntimePhase = 'idle' | 'preparing' | 'downloading' | 'extracting' | 'ready' | 'error';

export type RuntimeComponentState = 'pending' | 'downloading' | 'extracting' | 'installed' | 'failed';

export interface RuntimeComponentStatus {
  id: string;
  name: string;
  version: string;
  required: boolean;
  state: RuntimeComponentState;
  /** 0-100；已安装为 100 */
  percent: number;
  /** 组件安装到本地后的路径；仅已安装组件提供 */
  installPath?: string;
  received?: number;
  total?: number;
  /** 下载速度（字节/秒）；仅 state=downloading 时提供 */
  speed?: number;
  error?: string;
}

export interface RuntimeComponentProgress {
  id: string;
  name: string;
  version: string;
  /** true = 后台下载（不阻塞启动页） */
  background: boolean;
  /** 0-100；总大小未知时为 0 */
  percent: number;
  received?: number;
  total?: number;
  /** 下载速度（字节/秒） */
  speed?: number;
}

export interface RuntimeStatusSnapshot {
  phase: RuntimePhase;
  error?: string;
  current?: RuntimeComponentProgress;
  /** 已安装的组件 id（本次启动内） */
  completed: string[];
  /** 尚未安装的组件 id */
  pending: string[];
  /** 清单内所有组件的状态（与 manifest 顺序一致） */
  components: RuntimeComponentStatus[];
  /** 是否有后台下载任务在进行 */
  backgroundActive: boolean;
  updatedAt: number;
}
