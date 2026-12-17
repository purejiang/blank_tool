import fsp from 'fs/promises';
import path from 'path';
import extract from 'extract-zip';
import * as tar from 'tar';
import type { RuntimeComponent } from './manifest';

function toFsPath(root: string, rel: string): string {
  return path.join(root, ...rel.split('/'));
}

async function replaceFile(src: string, target: string): Promise<void> {
  await fsp.mkdir(path.dirname(target), { recursive: true });
  await fsp.rm(target, { force: true });
  try {
    await fsp.rename(src, target);
  } catch (e: any) {
    if (e?.code !== 'EXDEV') throw e;
    await fsp.copyFile(src, target);
    await fsp.rm(src, { force: true });
  }
}

async function replaceDirectory(src: string, target: string): Promise<void> {
  await fsp.mkdir(path.dirname(target), { recursive: true });
  await fsp.rm(target, { recursive: true, force: true });
  try {
    await fsp.rename(src, target);
  } catch (e: any) {
    if (e?.code !== 'EXDEV') throw e;
    await fsp.cp(src, target, { recursive: true });
    await fsp.rm(src, { recursive: true, force: true });
  }
}

/** 按 strip 层数向下找唯一的顶层目录（如 python/、jdk-21.x/）。 */
async function resolveStrippedRoot(tmpDir: string, strip: number, componentId: string): Promise<string> {
  let current = tmpDir;
  for (let level = 0; level < strip; level++) {
    const entries = (await fsp.readdir(current, { withFileTypes: true }))
      .filter((e) => e.name !== '__MACOSX' && e.name !== '.DS_Store');
    const dirs = entries.filter((e) => e.isDirectory());
    if (entries.length !== 1 || dirs.length !== 1) {
      throw new Error(
        `[runtime] ${componentId}: 压缩包目录结构不符合预期（strip=${strip} 需要单一顶层目录，实际 ${entries.length} 项）`
      );
    }
    current = path.join(current, dirs[0].name);
  }
  return current;
}

/**
 * 把已下载的压缩包/文件安装到 runtimeRoot。
 * - file：移到 dest
 * - zip / tar.gz + extract：解压后按 strip 去掉顶层目录移到 to
 * - zip + files：只拷贝映射指定的文件
 */
export async function installComponentArchive(
  archivePath: string,
  component: RuntimeComponent,
  runtimeRoot: string,
  workDir: string
): Promise<void> {
  if (component.format === 'file') {
    const target = toFsPath(runtimeRoot, component.dest!);
    await replaceFile(archivePath, target);
    return;
  }

  const tmpDir = path.join(workDir, `extract-${component.id}-${Date.now()}`);
  await fsp.mkdir(tmpDir, { recursive: true });
  try {
    if (component.format === 'zip') {
      await extract(archivePath, { dir: tmpDir });
    } else {
      await tar.x({ file: archivePath, cwd: tmpDir });
    }

    if (component.files) {
      for (const mapping of component.files) {
        const src = path.join(tmpDir, ...mapping.from.split('/'));
        const dst = toFsPath(runtimeRoot, mapping.to);
        await fsp.mkdir(path.dirname(dst), { recursive: true });
        await fsp.rm(dst, { force: true });
        try {
          await fsp.copyFile(src, dst);
          // copyFile 不保证保留 Unix 可执行位（macOS/Linux 的 adb/aapt2 依赖它）
          const st = await fsp.stat(src);
          await fsp.chmod(dst, st.mode & 0o777).catch(() => {});
        } catch (e: any) {
          throw new Error(
            `[runtime] ${component.id}: 压缩包内未找到 ${mapping.from} (${e?.code || e?.message || e})`
          );
        }
      }
      return;
    }

    if (component.extract) {
      let sourceRoot = await resolveStrippedRoot(tmpDir, component.extract.strip || 0, component.id);
      const subpath = component.extract.from;
      if (subpath) {
        sourceRoot = path.join(sourceRoot, ...subpath.split('/'));
        try {
          if (!(await fsp.stat(sourceRoot)).isDirectory()) throw new Error('not a directory');
        } catch {
          throw new Error(`[runtime] ${component.id}: 压缩包内缺少目录 ${subpath}`);
        }
      }
      const target = toFsPath(runtimeRoot, component.extract.to);
      await replaceDirectory(sourceRoot, target);
      return;
    }

    throw new Error(`[runtime] ${component.id}: manifest 缺少 extract / files 配置`);
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
