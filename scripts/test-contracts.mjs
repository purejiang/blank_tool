// ============================================================
// scripts/test-contracts.mjs — 跨平台跑后端 pytest 契约测试
//
// npm scripts 里写死 `python -m pytest` 在 macOS/Linux 上会失败：系统通常只有
// `python3`（macOS 自带的 /usr/bin/python3 甚至还是 3.9，低于后端要求）。
// 这里按平台挑一个 ≥3.10 的解释器，再确认 pytest 可用，最后把退出码原样透出。
//
// Usage: node scripts/test-contracts.mjs [pytest args...]
// ============================================================

import { spawnSync } from 'child_process';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');

const MIN_VERSION_CHECK = 'import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 3)';
const CANDIDATES = process.platform === 'win32'
  ? ['python', 'python3', 'py']
  : ['python3', 'python'];

function findInterpreter() {
  for (const cmd of CANDIDATES) {
    const probe = spawnSync(cmd, ['-c', MIN_VERSION_CHECK], { stdio: 'ignore' });
    if (probe.status === 0) return cmd;
  }
  return null;
}

function main() {
  const python = findInterpreter();
  if (!python) {
    console.error(
      '[test-contracts] 未找到 Python 3.10+ 解释器（尝试过：' + CANDIDATES.join(', ') + '）。\n' +
      '  macOS: brew install python@3.12   （或把内置 runtime/python/bin/python3 加进 PATH）\n' +
      '  Linux: 安装 python3.10+'
    );
    process.exit(1);
  }

  const pytestProbe = spawnSync(python, ['-m', 'pytest', '--version'], { stdio: 'ignore' });
  if (pytestProbe.status !== 0) {
    console.error(
      `[test-contracts] ${python} 没有可用的 pytest。安装后重试：\n` +
      `  ${python} -m pip install pytest`
    );
    process.exit(1);
  }

  const args = process.argv.slice(2);
  const target = args.length > 0 ? args : ['tests/contracts/'];
  console.log(`[test-contracts] ${python} -m pytest ${target.join(' ')}`);
  const result = spawnSync(python, ['-m', 'pytest', ...target], { cwd: root, stdio: 'inherit' });
  if (result.error) {
    console.error('[test-contracts] 启动 pytest 失败:', result.error.message);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}

main();
