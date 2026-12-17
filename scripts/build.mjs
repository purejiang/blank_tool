import { execSync } from 'child_process';
import { existsSync, readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const pkgPath = resolve(root, 'package.json');

// `--win` / `--mac` / `--linux` 选目标平台，其余 flag 原样透传给 electron-builder
// （`--arm64` / `--x64` / `--dir` / `--publish` …）。
// 历史 bug：旧代码把「第一个不以 -- 开头的参数」当平台，`--mac` 因此被当成普通
// flag 吞掉，platform 回落到 win，实际执行的是 `electron-builder --win --mac`。
const PLATFORM_FLAGS = { '--win': 'win', '--mac': 'mac', '--linux': 'linux' };

async function main() {
  const args = process.argv.slice(2);
  const platformFlag = args.find(a => PLATFORM_FLAGS[a]);
  const platform = platformFlag ? PLATFORM_FLAGS[platformFlag] : 'win';
  const signed = args.includes('--signed');
  const downloadElectron = args.includes('--download-electron');
  const passthrough = args.filter(
    a => a !== platformFlag && a !== '--signed' && a !== '--download-electron'
  );

  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  console.log(`[build] Version: ${pkg.version}`);
  console.log(`[build] Platform: ${platform}${passthrough.length ? ' ' + passthrough.join(' ') : ''}`);

  // Step 0: Regenerate theme CSS from tokens.ts (single source of truth)
  console.log('[build] Generating theme CSS...');
  execSync(`"${process.execPath}" scripts/generate-theme-css.mjs`, { cwd: root, stdio: 'inherit' });

  // Step 1: Preflight —— mac/linux 打包版会把 runtime/ 作为 extraResources 塞进安装包，
  // 缺任何一个二进制，装到用户机器上才会发现（后端/工具起不来）。这里先拦。
  // Windows 版不内嵌 runtime：首次启动按 runtime.manifest.json 自动下载，故跳过此检查。
  if (platform !== 'win') {
    console.log('[build] Checking runtime assets...');
    execSync(`"${process.execPath}" scripts/check-runtime.mjs --platform=${platform}`, {
      cwd: root,
      stdio: 'inherit'
    });
  } else {
    console.log('[build] Skipping bundled runtime check (Windows downloads runtime on first launch)');
  }

  // Step 2: Build main + preload + renderer (electron-vite)
  console.log('[build] Building Vite...');
  execSync('npx electron-vite build', { cwd: root, stdio: 'inherit' });

  // Step 3: Package with electron-builder
  // electron-builder 默认会自己去 GitHub 再下一份 Electron（国内经常超时）。
  // dev 依赖里已经有一份解压好的，直接复用；需要强制走下载时加 --download-electron。
  const localElectronDist = resolve(root, 'node_modules', 'electron', 'dist');
  const useLocalElectron = !downloadElectron && existsSync(localElectronDist);
  const electronDistArg = useLocalElectron
    ? ` "-c.electronDist=${localElectronDist}"`
    : '';
  if (useLocalElectron) {
    console.log('[build] Reusing local Electron dist (pass --download-electron to force download)');
  }

  const cmd = `npx electron-builder --${platform}${passthrough.length ? ' ' + passthrough.join(' ') : ''}${electronDistArg}`;
  console.log(`[build] Running: ${cmd}`);
  const env = { ...process.env };
  if (platform === 'mac' && !signed && !env.CSC_IDENTITY_AUTO_DISCOVERY) {
    // 自用/本地构建默认跳过证书签名：没有 Developer ID 时 electron-builder 本来
    // 也会跳过，这里显式关掉避免它去 query 钥匙串。
    // 跳过之后由 scripts/afterPack.cjs 对外层 bundle 做一次 ad-hoc 重签，
    // 修复「bundle 改名导致 CodeResources 失配」的问题。
    env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
    console.log('[build] macOS code signing disabled (pass --signed to enable)');
  }
  if (platform === 'mac' && signed) {
    // 真证书签名时不要叠加 afterPack 的 ad-hoc 重签。
    env.BT_MAC_ADHOC_SIGN = '0';
  }
  execSync(cmd, { cwd: root, stdio: 'inherit', env });

  console.log('[build] Done!');
}

main().catch(e => {
  console.error('[build] Error:', e.message);
  process.exit(1);
});
