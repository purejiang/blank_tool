const { execFileSync } = require('node:child_process');
const path = require('node:path');

/**
 * electron-builder 的 afterPack 钩子：在 .app 打包完成之后、签名 / 生成 DMG 之前运行。
 *
 * 为什么需要这一步：
 *   未签名构建会把 Electron.app 原样复制并改名（Electron.app → Blank Tool.app），
 *   同时改写 Info.plist。Electron.app 自带的 `_CodeSignature/CodeResources`
 *   因此与新的 bundle 内容不再匹配，macOS 报
 *   「code has no resources but signature indicates they must be present」，
 *   LaunchServices 会直接拒绝启动（Finder 双击秒退）。
 *
 * 修法是只对**外层 bundle** 做一次 ad-hoc 重签，让 codesign 重新生成与内容匹配的
 * CodeResources。**不要用 `--deep`**：它会把 Electron 的嵌套框架 / Helper 换成普通
 * ad-hoc 签名，AMFI 会以「adhoc signed or unknown certificate chain /
 * Unrecoverable CT signature issue」拒绝加载，App 反而更起不来。
 *
 * 有 Developer ID 证书时（CSC_LINK / CSC_NAME）跳过，交给 electron-builder 正常签名。
 */
module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  if (process.env.BT_MAC_ADHOC_SIGN === '0') return;
  if (process.env.CSC_LINK || process.env.CSC_NAME) return;

  const appPath = path.join(
    context.appOutDir,
    `${context.packager.appInfo.productFilename}.app`
  );

  console.log(`  • afterPack: ad-hoc re-signing outer bundle ${appPath}`);
  execFileSync('codesign', ['--force', '--sign', '-', appPath], { stdio: 'inherit' });
  execFileSync('codesign', ['--verify', '--strict', appPath], { stdio: 'inherit' });
};
