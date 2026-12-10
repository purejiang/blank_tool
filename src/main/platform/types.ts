import type { MenuItemConstructorOptions } from 'electron';

/**
 * 平台适配层：主进程里所有「各 OS 行为不同」的决策集中到这里。
 *
 * 约定（刻意保持很小，避免变成新的耦合点）：
 *  1. 只负责菜单 / 托盘图标 / 关窗策略 / 自动更新可用性四件事；
 *  2. 不碰业务逻辑、不读写配置、不 spawn 子进程；
 *  3. 纯数据 + 纯函数，便于单测（不 import electron 运行时）。
 */
export interface PlatformAdapter {
  readonly id: 'win32' | 'darwin' | 'linux';

  /**
   * `Menu.buildFromTemplate` 的模板。
   *
   * `null` 表示移除应用菜单（本应用在 Windows/Linux 上的历史行为）。
   * macOS 不能返回 null：Cmd+C/V/A/Z 与 Cmd+Q 由应用菜单的 role 派发，
   * 没有菜单时这些标准快捷键会静默失效。
   */
  applicationMenuTemplate(): MenuItemConstructorOptions[] | null;

  /**
   * 关闭主窗口时是否隐藏而不是退出。
   * macOS 的惯用语义；其他平台保持「弹退出确认对话框」的既有行为。
   */
  readonly hideOnWindowClose: boolean;

  /**
   * 托盘图标：文件名相对 `dist/main/assets/images/`，
   * 以及是否为 macOS template image（单色，随菜单栏明暗自动反色）。
   */
  trayIcon(): { fileName: string; isTemplateImage: boolean };

  /** electron-updater 是否可用（macOS 需要签名 + zip 产物，当前未启用）。 */
  readonly supportsAutoUpdate: boolean;
}
