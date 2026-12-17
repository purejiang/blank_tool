import path from 'path';
import { spawn, ChildProcessWithoutNullStreams } from 'child_process';
import log from 'electron-log';
import { appStore } from '../stores/index';
import { getAppLocalDataPath, ensureDir } from '../utils/appPaths';
import {
  getPythonProcess, setPythonProcess,
  getStartPythonPromise, setStartPythonPromise,
  getIsAppQuitting
} from '../state';
import { getBaseDir, resolveServerPath, resolvePythonExecutable } from './paths';
import { buildBackendEnv, RUNTIME_OVERRIDE_KEYS } from './backendEnv';
import { createStderrCapturer } from './stderrCapture';
import { isProcessWritable } from './processHealth';
import { ensureRequiredRuntime } from '../runtime/manager';

export async function startPythonService(): Promise<ChildProcessWithoutNullStreams | null> {
  if (getIsAppQuitting()) {
    return null;
  }
  // 首次启动 / 版本升级后可能需要下载运行时（见 runtime.manifest.json）；
  // 后端依赖 Python 运行时，必须在 spawn 之前就绪。
  try {
    await ensureRequiredRuntime();
  } catch (e) {
    log.error('准备运行时失败:', e);
    return null;
  }
  const baseDir = getBaseDir();
  const { scriptPath } = await resolveServerPath(appStore, baseDir);
  const { pythonExecutable, absRuntimeDir } = await resolvePythonExecutable(appStore, baseDir);

  try {
    const localDataPath = getAppLocalDataPath();
    const cacheDir = path.join(localDataPath, 'cache');
    const outputDir = path.join(localDataPath, 'output');
    const tasksDir = path.join(localDataPath, 'tasks');
    // script automation runs get their own root — sibling of tasks/, not
    // interleaved with it (they carry categorized artifacts + a report)
    const autoTasksDir = path.join(localDataPath, 'auto_tasks');
    const logsDir = path.join(localDataPath, 'logs');
    // user plugin dir — drop .py files here, plugin.reload picks them up
    const pluginsDir = path.join(localDataPath, 'plugins');
    ensureDir(cacheDir);
    ensureDir(outputDir);
    ensureDir(tasksDir);
    ensureDir(autoTasksDir);
    ensureDir(logsDir);
    ensureDir(pluginsDir);

    const logsConfig = appStore.get('logs') as { level?: string } | undefined;
    const logLevel = logsConfig?.level || 'info';

    const env = buildBackendEnv(
        {
            ...process.env,
            BT_RUNTIME_DIR: absRuntimeDir || '',
            BT_CACHE_DIR: cacheDir,
            BT_TASKS_DIR: tasksDir,
            BT_AUTO_TASKS_DIR: autoTasksDir,
            BT_PLUGINS_DIR: pluginsDir,
            BT_OUTPUT_DIR: outputDir,
            BT_LOG_DIR: logsDir,
            BT_LOG_LEVEL: logLevel
        },
        {
            javaBin: (appStore.get(RUNTIME_OVERRIDE_KEYS.java) as string) || '',
            nodeBin: (appStore.get(RUNTIME_OVERRIDE_KEYS.node) as string) || ''
        }
    );
    log.info(`Spawning Python process with: ${pythonExecutable} ${scriptPath}`);
    const proc = spawn(pythonExecutable, [scriptPath], { env });
    setPythonProcess(proc);
  } catch (e) {
    log.error('启动 Python 进程失败:', e);
    setPythonProcess(null);
    return null;
  }

  const proc = getPythonProcess()!;
  proc.on('error', (err) => {
    log.error('Python 进程错误:', err);
  });

  // Ring buffer for Python stderr — forensic record, only dumped on crash.
  // Python's own logger (StreamHandler→stderr + DailyRotatingFileHandler→backend-*.log)
  // already records every line; relaying it again here was the source of duplication.
  const capturer = createStderrCapturer(proc);

  proc.on('close', (code, signal) => {
    capturer.dumpOnClose(code, signal);
    setPythonProcess(null);
  });
  return proc;
}

export async function ensurePythonService(): Promise<ChildProcessWithoutNullStreams | null> {
  if (getIsAppQuitting()) {
    return null;
  }
  if (isProcessWritable(getPythonProcess())) {
    return getPythonProcess();
  }
  if (!getStartPythonPromise()) {
    setStartPythonPromise(startPythonService().finally(() => {
      setStartPythonPromise(null);
    }));
  }
  return await getStartPythonPromise()!;
}
