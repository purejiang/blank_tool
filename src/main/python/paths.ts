import { app } from 'electron';
import path from 'path';
import { promises as fs, existsSync } from 'fs';
import log from 'electron-log';
import { APP_CONFIG_KEYS, PATH_CONFIG_DEFAULTS } from '../../shared/config/pathConfig';
import { joinConfigPath } from '../utils/configPaths';
import { toNonEmptyString } from '../utils/strings';
import { getAppLocalDataPath } from '../utils/appPaths';

/**
 * 裸解释器名，走 PATH。macOS/Linux 通常只有 `python3`（系统自带的
 * `python` 往往不存在），Windows 安装包则是 `python`。
 */
const SYSTEM_PYTHON = process.platform === 'win32' ? 'python' : 'python3';

type AppStoreLike = { get(key: string): unknown };

export function getBaseDir(): string {
  return !app.isPackaged
    ? path.join(__dirname, '..', '..')
    : process.resourcesPath;
}

/**
 * Resolve a configured (usually relative) path against `baseDir`.
 * Absolute paths are returned untouched; relative paths are split on BOTH
 * separators (see `joinConfigPath`) so a value written by another platform —
 * or by an older build — still resolves. An empty input short-circuits to an
 * empty string so that "path not configured" stays distinguishable from
 * "resolved to baseDir".
 */
export function resolvePathFromBase(baseDir: string, targetPath: string): string {
  if (!targetPath) return targetPath;
  if (path.isAbsolute(targetPath)) return targetPath;
  return joinConfigPath(baseDir, targetPath);
}

/**
 * Absolute path of the configured Python interpreter.
 *
 * ``runtimeExecutable`` is RELATIVE TO ``runtime/`` (that is how the spawn path
 * is built below): a Windows distribution ships ``runtime/python/python.exe``,
 * a macOS/Linux one ships ``runtime/python/bin/python3``. Resolving it against
 * the app base instead yields ``<app>/python/...`` — a path that cannot exist
 * even in a packaged build, which is exactly the phantom path the settings
 * page used to display.
 *
 * An ABSOLUTE value (the user picked a system interpreter in the file dialog)
 * is returned untouched — joining it onto the runtime dir would silently
 * ignore the override.
 */
export function resolveRuntimeExecutableInRoot(runtimeRoot: string, runtimeExecutable: string): string {
  if (!runtimeExecutable) return '';
  if (path.isAbsolute(runtimeExecutable)) return runtimeExecutable;
  return joinConfigPath(runtimeRoot, runtimeExecutable);
}

export function resolveRuntimeExecutablePath(baseDir: string, runtimeExecutable: string): string {
  return resolveRuntimeExecutableInRoot(
    resolvePathFromBase(baseDir, PATH_CONFIG_DEFAULTS.runtime),
    runtimeExecutable
  );
}

/** 下载的运行时目录（首次启动按 runtime.manifest.json 安装到这里，可写）。 */
export function getLocalRuntimeDir(): string {
  return path.join(getAppLocalDataPath(), 'runtime');
}

/**
 * 实际生效的 runtime 根目录：
 * 1. 本地下载目录存在 → 用它；
 * 2. 否则用随包 / 开发区的 runtime（macOS 打包版、开发环境）；
 * 3. 都不存在 → 返回本地下载目录（由 runtime manager 创建并下载）。
 */
export function resolveRuntimeRoot(baseDir: string = getBaseDir()): string {
  const localRoot = getLocalRuntimeDir();
  if (existsSync(localRoot)) return localRoot;
  const bundledRoot = resolvePathFromBase(baseDir, PATH_CONFIG_DEFAULTS.runtime);
  if (existsSync(bundledRoot)) return bundledRoot;
  return localRoot;
}

export async function resolveServerPath(
  appStore: AppStoreLike,
  baseDir: string
): Promise<{ scriptPath: string; absServerDir: string }> {
  const serverDir = toNonEmptyString(appStore.get(APP_CONFIG_KEYS.server), PATH_CONFIG_DEFAULTS.server);
  const serverEntry = toNonEmptyString(appStore.get(APP_CONFIG_KEYS.serverEntry), PATH_CONFIG_DEFAULTS.serverEntry);

  let absServerDir = resolvePathFromBase(baseDir, serverDir);
  let scriptPath = path.join(absServerDir, serverEntry);
  try {
    await fs.access(scriptPath);
  } catch {
    const fallbackServerDir = resolvePathFromBase(baseDir, PATH_CONFIG_DEFAULTS.server);
    const fallbackScriptPath = path.join(fallbackServerDir, PATH_CONFIG_DEFAULTS.serverEntry);
    log.warn(`Configured server path invalid, fallback to: ${fallbackScriptPath}`);
    absServerDir = fallbackServerDir;
    scriptPath = fallbackScriptPath;
  }
  log.info(`Python Script Path: ${scriptPath}`);
  return { scriptPath, absServerDir };
}

export async function resolvePythonExecutable(
  appStore: AppStoreLike,
  baseDir: string
): Promise<{ pythonExecutable: string; absRuntimeDir: string }> {
  const runtimeExecutable = toNonEmptyString(appStore.get(APP_CONFIG_KEYS.runtimeExecutable), PATH_CONFIG_DEFAULTS.runtimeExecutable);

  // The runtime dir is not configurable — runtime/ is the container of the
  // bundled tools and always resolves from the shared default (or the
  // downloaded runtime directory under local app data).
  let pythonExecutable = SYSTEM_PYTHON;
  const absRuntimeDir = resolveRuntimeRoot(baseDir);
  const candidate = resolveRuntimeExecutableInRoot(absRuntimeDir, runtimeExecutable);
  try {
    await fs.access(candidate);
    pythonExecutable = candidate;
    log.info(`Using Python Runtime: ${pythonExecutable}`);
  } catch {
    const defaultCandidate = resolveRuntimeExecutableInRoot(absRuntimeDir, PATH_CONFIG_DEFAULTS.runtimeExecutable);
    try {
      await fs.access(defaultCandidate);
      pythonExecutable = defaultCandidate;
      log.warn(`Configured runtime path invalid, fallback to: ${pythonExecutable}`);
    } catch {
      log.warn(`Python runtime not found at ${candidate}, falling back to system ${SYSTEM_PYTHON}`);
    }
  }
  return { pythonExecutable, absRuntimeDir };
}
