// ============================================================
// scripts/check-runtime.mjs — 打包前的 runtime/ 资产体检
//
// 打包版把 runtime/ 整个目录作为 extraResources 拷进安装包，目标机器上没有
// 系统 adb/java/python 可依赖。缺文件时这里就失败，而不是等装完才发现
// 「工具全部不可用 / 后端起不来」。
//
// Usage:
//   node scripts/check-runtime.mjs                # 按当前平台检查
//   node scripts/check-runtime.mjs --platform=mac # 指定目标平台（win/mac/linux）
// ============================================================

import { accessSync, constants, existsSync, statSync } from 'fs';
import { resolve, dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');

// 相对 runtime/ 的必需资产。完整来源/版本见 docs/MACOS.md。
const RUNTIME_REQUIRED = {
  win: [
    'adb/adb.exe',
    'aapt/aapt2.exe',
    'apktool/apktool.jar',
    'bundletool/bundletool.jar',
    'android/zipalign.exe',
    'android/apksigner.jar',
    'android/android.jar',
    'jre/bin/java.exe',
    'jre/bin/jarsigner.exe',
    'python/python.exe'
  ],
  mac: [
    'adb/adb',
    'aapt/aapt2',
    'apktool/apktool.jar',
    'bundletool/bundletool.jar',
    'android/zipalign',
    'android/apksigner.jar',
    'android/android.jar',
    'jre/bin/java',
    'jre/bin/jarsigner',
    'python/bin/python3'
  ],
  linux: [
    'adb/adb',
    'aapt/aapt2',
    'apktool/apktool.jar',
    'bundletool/bundletool.jar',
    'android/zipalign',
    'android/apksigner.jar',
    'android/android.jar',
    'jre/bin/java',
    'jre/bin/jarsigner',
    'python/bin/python3'
  ]
};

function defaultPlatform() {
  if (process.platform === 'win32') return 'win';
  if (process.platform === 'darwin') return 'mac';
  return 'linux';
}

function parsePlatform() {
  const arg = process.argv.slice(2).find(a => a.startsWith('--platform='));
  if (!arg) return defaultPlatform();
  const value = arg.slice('--platform='.length).trim();
  if (!RUNTIME_REQUIRED[value]) {
    console.error(`[check-runtime] Unknown platform "${value}" (expected: win | mac | linux)`);
    process.exit(2);
  }
  return value;
}

function isExecutableFile(absPath) {
  try {
    if (!statSync(absPath).isFile()) return false;
    if (process.platform === 'win32') return true; // Windows 不看可执行位
    accessSync(absPath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function main() {
  const platform = parsePlatform();
  const runtimeDir = join(root, 'runtime');
  const problems = [];

  console.log(`[check-runtime] platform: ${platform}`);
  console.log(`[check-runtime] runtime dir: ${runtimeDir}`);

  const backendEntry = join(root, 'backend', 'main.py');
  if (!existsSync(backendEntry)) {
    problems.push('backend/main.py（后端入口，extraResources 的一部分）');
  }

  if (!existsSync(runtimeDir)) {
    problems.push('runtime/（整个目录缺失）');
  }

  for (const rel of RUNTIME_REQUIRED[platform]) {
    const abs = join(runtimeDir, rel);
    if (!existsSync(abs)) {
      problems.push(`runtime/${rel}（缺失）`);
      continue;
    }
    const needsExec = !rel.endsWith('.jar');
    if (needsExec && !isExecutableFile(abs)) {
      problems.push(`runtime/${rel}（存在但不可执行 —— chmod +x）`);
      continue;
    }
    console.log(`  ✓ runtime/${rel}`);
  }

  // mitmproxy 是可选组件：自动化「网络流量抓包」会在运行期通过界面安装到
  // runtime/mitmproxy/lib，不装也能正常打包启动。
  if (!existsSync(join(runtimeDir, 'mitmproxy', 'lib'))) {
    console.log('  ○ runtime/mitmproxy/lib（可选，抓包功能运行时安装）');
  }

  if (problems.length === 0) {
    console.log('[check-runtime] OK');
    return;
  }

  console.error('\n[check-runtime] 缺少以下运行时资产：');
  for (const p of problems) console.error(`  ✗ ${p}`);
  console.error('\n装配清单与各资产的来源/版本见 docs/MACOS.md。');
  if (platform === 'mac') {
    console.error('从外部拷入的二进制若带隔离属性，首次运行前执行：');
    console.error('  xattr -dr com.apple.quarantine runtime');
  }
  process.exit(1);
}

main();
