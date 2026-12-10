import { execSync } from 'child_process';
import { readFileSync } from 'fs';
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
  const passthrough = args.filter(a => a !== platformFlag && a !== '--signed');

  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  console.log(`[build] Version: ${pkg.version}`);
  console.log(`[build] Platform: ${platform}${passthrough.length ? ' ' + passthrough.join(' ') : ''}`);

  // Step 0: Regenerate theme CSS from tokens.ts (single source of truth)
  console.log('[build] Generating theme CSS...');
  execSync(`"${process.execPath}" scripts/generate-theme-css.mjs`, { cwd: root, stdio: 'inherit' });

  // Step 1: Preflight —— 打包版会把 runtime/ 作为 extraResources 塞进安装包，
  // 缺任何一个二进制，装到用户机器上才会发现（后端/工具起不来）。这里先拦。
  console.log('[build] Checking runtime assets...');
  execSync(`"${process.execPath}" scripts/check-runtime.mjs --platform=${platform}`, {
    cwd: root,
    stdio: 'inherit'
  });

  // Step 2: Build main + preload + renderer (electron-vite)
  console.log('[build] Building Vite...');
  execSync('npx electron-vite build', { cwd: root, stdio: 'inherit' });

  // Step 3: Package with electron-builder
  const cmd = `npx electron-builder --${platform}${passthrough.length ? ' ' + passthrough.join(' ') : ''}`;
  console.log(`[build] Running: ${cmd}`);
  const env = { ...process.env };
  if (platform === 'mac' && !signed && !env.CSC_IDENTITY_AUTO_DISCOVERY) {
    // 自用/本地构建默认跳过签名：未签名 .app 在本机可以直接运行（本机构建不带
    // quarantine 属性）。需要签名/公证时传 --signed，或自行设置 CSC_* 环境变量。
    env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
    console.log('[build] macOS code signing disabled (pass --signed to enable)');
  }
  execSync(cmd, { cwd: root, stdio: 'inherit', env });

  console.log('[build] Done!');
}

main().catch(e => {
  console.error('[build] Error:', e.message);
  process.exit(1);
});
