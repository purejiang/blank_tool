import { BrowserWindow } from 'electron';
import fs from 'fs';
import path from 'path';
import log from 'electron-log';
import { IPC_CHANNEL_NAMES } from '../../shared/ipc/channels';
import type {
  RuntimeComponentProgress,
  RuntimeComponentStatus,
  RuntimeStatusSnapshot,
} from '../../shared/runtime/types';
import { PATH_CONFIG_DEFAULTS } from '../../shared/config/pathConfig';
import { getBaseDir, resolvePathFromBase } from '../python/paths';
import { getAppLocalDataPath } from '../utils/appPaths';
import { getConfigValue } from '../stores';
import {
  getPlatformKey,
  loadRuntimeManifest,
  parseRuntimeManifestText,
  selectPlatformComponents,
  type RuntimeComponent,
  type RuntimeManifest,
} from './manifest';
import {
  isComponentInstalled,
  readRuntimeState,
  writeRuntimeState,
} from './state';
import { installComponentArchive } from './extractor';
import { downloadToFile, fetchTextFromUrl } from './downloader';

export const RUNTIME_MANIFEST_FILENAME = 'runtime.manifest.json';

const EMIT_INTERVAL_MS = 100;
/** 网速采样窗口：间隔内的字节增量 / 时间差，避免逐块抖动的瞬时值 */
const SPEED_SAMPLE_MS = 500;

let status: RuntimeStatusSnapshot = {
  phase: 'idle',
  completed: [],
  pending: [],
  components: [],
  backgroundActive: false,
  updatedAt: Date.now(),
};

let ensurePromise: Promise<void> | null = null;
let backgroundRunning = false;
let lastEmitAt = 0;
let emitTimer: ReturnType<typeof setTimeout> | null = null;

export function getRuntimeStatus(): RuntimeStatusSnapshot {
  return {
    ...status,
    completed: [...status.completed],
    pending: [...status.pending],
    components: status.components.map((c) => ({ ...c })),
    current: status.current ? { ...status.current } : undefined,
  };
}

function sendStatus(snapshot: RuntimeStatusSnapshot): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue;
    try {
      win.webContents.send(IPC_CHANNEL_NAMES.runtimeStatus, snapshot);
    } catch { /* ignore */ }
  }
}

function flushStatus(): void {
  lastEmitAt = Date.now();
  sendStatus(getRuntimeStatus());
}

function emitStatus(force = false): void {
  if (force) {
    if (emitTimer) {
      clearTimeout(emitTimer);
      emitTimer = null;
    }
    flushStatus();
    return;
  }
  const elapsed = Date.now() - lastEmitAt;
  if (elapsed >= EMIT_INTERVAL_MS) {
    flushStatus();
    return;
  }
  if (emitTimer) return;
  emitTimer = setTimeout(() => {
    emitTimer = null;
    flushStatus();
  }, EMIT_INTERVAL_MS - elapsed);
}

function updateStatus(patch: Partial<RuntimeStatusSnapshot>, force = false): void {
  status = { ...status, ...patch, updatedAt: Date.now() };
  emitStatus(force);
}

/** 更新单个组件状态，并同步 completed / pending 派生列表。 */
function patchComponent(id: string, patch: Partial<RuntimeComponentStatus>, force = false): void {
  const components = status.components.map((c) => (c.id === id ? { ...c, ...patch } : c));
  status = {
    ...status,
    components,
    completed: components.filter((c) => c.state === 'installed').map((c) => c.id),
    pending: components.filter((c) => c.state !== 'installed').map((c) => c.id),
    updatedAt: Date.now(),
  };
  emitStatus(force);
}

/**
 * 判断运行模式：
 * - 本地 runtime 目录已存在（之前下载过 / 用户手动放置）→ 托管模式，根目录为它；
 * - 否则若随包/开发区 runtime 存在（mac 打包、开发环境）→ 非托管模式，不下载；
 * - 否则（全新安装的 Windows 包）→ 托管模式，根目录为 localData/runtime（下载目标）。
 */
function getRuntimeContext(): { runtimeRoot: string; managed: boolean } {
  const baseDir = getBaseDir();
  const localRoot = path.join(getAppLocalDataPath(), 'runtime');
  if (fs.existsSync(localRoot)) return { runtimeRoot: localRoot, managed: true };
  const bundledRoot = resolvePathFromBase(baseDir, PATH_CONFIG_DEFAULTS.runtime);
  if (fs.existsSync(bundledRoot)) return { runtimeRoot: bundledRoot, managed: false };
  return { runtimeRoot: localRoot, managed: true };
}

/** 用户数据目录的 runtime.manifest.json 可覆盖随包内置的那份。 */
function resolveDefaultManifestPath(): string {
  const override = path.join(getAppLocalDataPath(), RUNTIME_MANIFEST_FILENAME);
  if (fs.existsSync(override)) {
    log.info(`[runtime] Using manifest override: ${override}`);
    return override;
  }
  return path.join(getBaseDir(), RUNTIME_MANIFEST_FILENAME);
}

/** 设置 → 运行环境 → 运行时清单 配置的来源：'' = 内置，http(s):// = 远程链接，其它 = 本地文件路径。 */
function getConfiguredManifestSource(): string {
  try {
    const raw = getConfigValue('runtimeManifest');
    return typeof raw === 'string' ? raw.trim() : '';
  } catch {
    return '';
  }
}

function loadDefaultManifest(): RuntimeManifest {
  const manifestPath = resolveDefaultManifestPath();
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`未找到运行时配置文件: ${manifestPath}`);
  }
  return loadRuntimeManifest(manifestPath);
}

/**
 * 加载当前生效的运行时清单：
 * - 设置里配了来源：http(s) 拉远程文本、其它当本地文件读；加载/解析失败回退内置并记 warn；
 * - 未配置：沿用 <本地数据目录>/runtime.manifest.json 覆盖 → 随包内置 manifest。
 */
async function loadConfiguredManifest(): Promise<RuntimeManifest> {
  const source = getConfiguredManifestSource();
  if (!source) return loadDefaultManifest();

  try {
    if (/^https?:\/\//i.test(source)) {
      const text = await fetchTextFromUrl(source);
      return parseRuntimeManifestText(text, source);
    }
    if (!fs.existsSync(source)) {
      throw new Error(`文件不存在: ${source}`);
    }
    return loadRuntimeManifest(source);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.warn(`[runtime] Manifest source "${source}" unavailable (${message}); falling back to bundled manifest`);
    return loadDefaultManifest();
  }
}

async function loadComponents(): Promise<RuntimeComponent[]> {
  return selectPlatformComponents(await loadConfiguredManifest(), getPlatformKey());
}

/**
 * 计算组件安装后的本地路径（展示用）。
 * - file：dest
 * - extract：extract.to
 * - files：取首条映射的目标文件；多条映射时退为其公共父目录。
 */
export function componentInstallPath(component: RuntimeComponent, runtimeRoot: string): string {
  const join = (rel: string) => path.join(runtimeRoot, ...rel.split('/'));
  if (component.format === 'file' && component.dest) return join(component.dest);
  if (component.extract) return join(component.extract.to);
  if (component.files && component.files.length > 0) {
    if (component.files.length === 1) return join(component.files[0].to);
    const parts = component.files.map((f) => f.to.split('/'));
    const common: string[] = [];
    for (let i = 0; i < parts[0].length; i++) {
      const seg = parts[0][i];
      if (parts.every((p) => p[i] === seg)) common.push(seg);
      else break;
    }
    return path.join(runtimeRoot, ...common);
  }
  return runtimeRoot;
}

function ensureWorkDir(runtimeRoot: string): string {
  const dir = path.join(runtimeRoot, '.tmp');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

async function installComponent(
  component: RuntimeComponent,
  runtimeRoot: string,
  background: boolean
): Promise<void> {
  const workDir = ensureWorkDir(runtimeRoot);
  const safeVersion = component.version.replace(/[^A-Za-z0-9._-]+/g, '_');
  const archivePath = path.join(workDir, `${component.id}-${safeVersion}.download`);
  const baseCurrent: RuntimeComponentProgress = {
    id: component.id,
    name: component.name,
    version: component.version,
    background,
    percent: 0,
  };

  if (background) updateStatus({ current: baseCurrent }, true);
  else updateStatus({ phase: 'downloading', current: baseCurrent }, true);
  patchComponent(
    component.id,
    { state: 'downloading', percent: 0, received: undefined, total: undefined, speed: undefined, error: undefined },
    true
  );

  log.info(`[runtime] Downloading ${component.id}@${component.version}: ${component.url}`);
  let sampleAt = Date.now();
  let sampleReceived = 0;
  let speed = 0;
  try {
    await downloadToFile({
      url: component.url,
      destPath: archivePath,
      sha256: component.sha256,
      onProgress: (received, total) => {
        const now = Date.now();
        const elapsed = now - sampleAt;
        if (elapsed >= SPEED_SAMPLE_MS) {
          const instant = ((received - sampleReceived) * 1000) / elapsed;
          speed = speed > 0 ? Math.round((speed + instant) / 2) : Math.round(instant);
          sampleAt = now;
          sampleReceived = received;
        }
        const percent = total > 0 ? Math.min(99, Math.floor((received / total) * 100)) : 0;
        const sizeFields = { received, total: total || undefined, speed: speed > 0 ? speed : undefined };
        status = {
          ...status,
          current: status.current && status.current.id === component.id
            ? { ...status.current, percent, ...sizeFields }
            : status.current,
          components: status.components.map((c) =>
            c.id === component.id ? { ...c, percent, ...sizeFields } : c
          ),
          updatedAt: Date.now(),
        };
        emitStatus();
      },
    });

    if (background) updateStatus({ current: { ...baseCurrent, percent: 100 } }, true);
    else updateStatus({ phase: 'extracting', current: { ...baseCurrent, percent: 100 } }, true);
    patchComponent(component.id, { state: 'extracting', percent: 100, speed: undefined }, true);

    await installComponentArchive(archivePath, component, runtimeRoot, workDir);
    try { fs.rmSync(archivePath, { force: true }); } catch { /* ignore */ }

    const state = readRuntimeState(runtimeRoot);
    state.components[component.id] = { version: component.version, installedAt: Date.now() };
    writeRuntimeState(runtimeRoot, state);

    log.info(`[runtime] Installed ${component.id}@${component.version}`);
    updateStatus({ current: undefined }, true);
    patchComponent(
      component.id,
      { state: 'installed', percent: 100, speed: undefined, error: undefined, installPath: componentInstallPath(component, runtimeRoot) },
      true
    );
  } catch (err) {
    try { fs.rmSync(archivePath, { force: true }); } catch { /* ignore */ }
    const message = err instanceof Error ? err.message : String(err);
    updateStatus({ current: undefined }, true);
    patchComponent(component.id, { state: 'failed', error: message, percent: 0, speed: undefined }, true);
    throw new Error(`${component.name}: ${message}`);
  }
}

function startBackgroundDownloads(components: RuntimeComponent[], runtimeRoot: string): void {
  if (backgroundRunning) return;
  backgroundRunning = true;
  updateStatus({ backgroundActive: true }, true);

  void (async () => {
    const failed = new Set<string>();
    try {
      for (;;) {
        const byId = new Map(status.components.map((c) => [c.id, c]));
        const next = components.find(
          (c) => !c.required && !failed.has(c.id) && byId.get(c.id)?.state !== 'installed'
        );
        if (!next) break;
        try {
          await installComponent(next, runtimeRoot, true);
        } catch (err) {
          failed.add(next.id);
          const message = err instanceof Error ? err.message : String(err);
          log.error(`[runtime] Background install failed for ${next.id}:`, message);
        }
      }
    } finally {
      backgroundRunning = false;
      updateStatus({ backgroundActive: false, current: undefined }, true);
    }
  })();
}

async function runRequiredPreparation(): Promise<void> {
  const ctx = getRuntimeContext();
  if (!ctx.managed) {
    updateStatus(
      {
        phase: 'ready',
        error: undefined,
        current: undefined,
        completed: [],
        pending: [],
        components: [],
        backgroundActive: false,
      },
      true
    );
    return;
  }

  updateStatus(
    { phase: 'preparing', error: undefined, current: undefined, completed: [], pending: [], components: [] },
    true
  );
  try {
    const components = await loadComponents();
    if (components.length === 0) {
      updateStatus({ phase: 'ready', error: undefined }, true);
      return;
    }
    const runtimeRoot = ctx.runtimeRoot;
    fs.mkdirSync(runtimeRoot, { recursive: true });

    const state = readRuntimeState(runtimeRoot);
    const installedMap = new Map<string, boolean>();
    const initial: RuntimeComponentStatus[] = components.map((comp) => {
      const installed = isComponentInstalled(comp, runtimeRoot, state);
      installedMap.set(comp.id, installed);
      return {
        id: comp.id,
        name: comp.name,
        version: comp.version,
        required: comp.required,
        state: installed ? 'installed' : 'pending',
        percent: installed ? 100 : 0,
        ...(installed ? { installPath: componentInstallPath(comp, runtimeRoot) } : {}),
      };
    });
    status = {
      ...status,
      components: initial,
      completed: initial.filter((c) => c.state === 'installed').map((c) => c.id),
      pending: initial.filter((c) => c.state !== 'installed').map((c) => c.id),
      updatedAt: Date.now(),
    };
    emitStatus(true);

    for (const comp of components) {
      if (!comp.required || installedMap.get(comp.id)) continue;
      await installComponent(comp, runtimeRoot, false);
    }

    updateStatus({ phase: 'ready', error: undefined, current: undefined }, true);

    if (status.pending.length > 0) {
      startBackgroundDownloads(components, runtimeRoot);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error('[Runtime] Required runtime preparation failed:', message);
    updateStatus({ phase: 'error', error: message, current: undefined }, true);
    throw err;
  }
}

/** 确保后端启动所必需的运行时组件就绪（下载/校验/解压）；失败会抛错并写入 error 状态。 */
export async function ensureRequiredRuntime(): Promise<void> {
  if (ensurePromise) return ensurePromise;
  ensurePromise = runRequiredPreparation().finally(() => {
    ensurePromise = null;
  });
  return ensurePromise;
}
