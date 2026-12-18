import path from 'path';

/**
 * 配置路径的分隔符归一化。
 *
 * 配置里的相对路径（`runtime`、`preload/index.mjs`、`python/bin/python3`）可能
 * 来自三种地方：内置默认值、用户手填、以及**旧版本在另一平台上写入的值**（例如
 * Windows 版写下的 `preload\index.mjs`）。
 *
 * 在 POSIX 上 `\` 不是分隔符而是合法文件名字符，直接 `path.join` 会得到
 * `dist/preload\index.mjs` 这种**永远不存在**的单文件名——macOS 上 preload
 * 因此加载失败、渲染层拿不到 `window.electronAPI`。这里统一按两种分隔符切分。
 */
export function splitConfigPath(targetPath: string): string[] {
  return targetPath.split(/[\\/]+/).filter(Boolean);
}

/** 把配置里的相对路径解析到 `baseDir` 下；`..` / `.` 交给 `path.join` 归一化。 */
export function joinConfigPath(baseDir: string, targetPath: string): string {
  const segments = splitConfigPath(targetPath);
  return segments.length > 0 ? path.join(baseDir, ...segments) : baseDir;
}
