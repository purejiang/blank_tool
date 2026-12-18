import fs from 'fs';
import path from 'path';
import type { RuntimeComponent } from './manifest';

export const RUNTIME_STATE_FILENAME = '.installed.json';

export interface RuntimeStateEntry {
  version: string;
  installedAt: number;
}

export interface RuntimeState {
  components: Record<string, RuntimeStateEntry>;
}

export function getRuntimeStatePath(runtimeRoot: string): string {
  return path.join(runtimeRoot, RUNTIME_STATE_FILENAME);
}

export function createEmptyState(): RuntimeState {
  return { components: {} };
}

/** 读取已安装状态；文件缺失/损坏时视为空状态（会触发重新下载）。 */
export function readRuntimeState(runtimeRoot: string): RuntimeState {
  try {
    const raw = JSON.parse(fs.readFileSync(getRuntimeStatePath(runtimeRoot), 'utf8'));
    const components = raw && typeof raw === 'object' && raw.components && typeof raw.components === 'object'
      ? raw.components as Record<string, RuntimeStateEntry>
      : {};
    return { components };
  } catch {
    return createEmptyState();
  }
}

/** 写入已安装状态（尽量原子：先写临时文件再替换）。 */
export function writeRuntimeState(runtimeRoot: string, state: RuntimeState): void {
  fs.mkdirSync(runtimeRoot, { recursive: true });
  const statePath = getRuntimeStatePath(runtimeRoot);
  const tmpPath = `${statePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf8');
  try {
    fs.renameSync(tmpPath, statePath);
  } catch {
    try { fs.rmSync(statePath, { force: true }); } catch { /* ignore */ }
    fs.renameSync(tmpPath, statePath);
  }
}

function isDirectory(target: string): boolean {
  try { return fs.statSync(target).isDirectory(); } catch { return false; }
}

function isFile(target: string): boolean {
  try { return fs.statSync(target).isFile(); } catch { return false; }
}

/** 该组件对应的产物是否都已落盘（不看版本号）。 */
export function isComponentPresent(component: RuntimeComponent, runtimeRoot: string): boolean {
  if (component.dest) {
    return isFile(path.join(runtimeRoot, ...component.dest.split('/')));
  }
  if (component.files && component.files.length > 0) {
    return component.files.every((f) => isFile(path.join(runtimeRoot, ...f.to.split('/'))));
  }
  if (component.extract) {
    return isDirectory(path.join(runtimeRoot, ...component.extract.to.split('/')));
  }
  return false;
}

/** 版本号一致且产物存在才算已安装。 */
export function isComponentInstalled(
  component: RuntimeComponent,
  runtimeRoot: string,
  state: RuntimeState
): boolean {
  const entry = state.components[component.id];
  if (!entry || entry.version !== component.version) return false;
  return isComponentPresent(component, runtimeRoot);
}

/** 按安装状态拆分待安装 / 已安装组件（保持 manifest 顺序）。 */
export function splitPendingComponents(
  components: RuntimeComponent[],
  runtimeRoot: string,
  state: RuntimeState
): { pending: RuntimeComponent[]; installed: RuntimeComponent[] } {
  const pending: RuntimeComponent[] = [];
  const installed: RuntimeComponent[] = [];
  for (const comp of components) {
    if (isComponentInstalled(comp, runtimeRoot, state)) installed.push(comp);
    else pending.push(comp);
  }
  return { pending, installed };
}
