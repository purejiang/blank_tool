import { app, BrowserWindow, Menu } from 'electron';
import type { MenuItemConstructorOptions } from 'electron';

/** `context-menu` 事件参数里本模块关心的字段（结构化类型便于单测构造）。 */
export interface ContextMenuParamsLike {
  isEditable: boolean;
  selectionText: string;
  editFlags: {
    canUndo: boolean;
    canRedo: boolean;
    canCut: boolean;
    canCopy: boolean;
    canPaste: boolean;
    canSelectAll: boolean;
  };
}

/**
 * 按 context-menu 参数构建右键菜单模板：
 * - 可编辑控件（input / textarea / contenteditable）→ 撤销、重做、剪切、复制、粘贴、全选
 * - 不可编辑但有选中文本 → 仅「复制」
 * - 其他 → 空模板（不弹菜单）
 */
export function buildContextMenuTemplate(
  params: ContextMenuParamsLike,
  isZh: boolean
): MenuItemConstructorOptions[] {
  const { editFlags } = params;
  if (params.isEditable) {
    return [
      { label: isZh ? '撤销' : 'Undo', role: 'undo', enabled: editFlags.canUndo },
      { label: isZh ? '重做' : 'Redo', role: 'redo', enabled: editFlags.canRedo },
      { type: 'separator' },
      { label: isZh ? '剪切' : 'Cut', role: 'cut', enabled: editFlags.canCut },
      { label: isZh ? '复制' : 'Copy', role: 'copy', enabled: editFlags.canCopy },
      { label: isZh ? '粘贴' : 'Paste', role: 'paste', enabled: editFlags.canPaste },
      { type: 'separator' },
      { label: isZh ? '全选' : 'Select All', role: 'selectAll', enabled: editFlags.canSelectAll }
    ];
  }
  if (params.selectionText) {
    return [{ label: isZh ? '复制' : 'Copy', role: 'copy', enabled: editFlags.canCopy }];
  }
  return [];
}

/**
 * 给窗口挂上原生右键菜单。Electron 默认不提供浏览器那种输入框右键菜单，
 * 这里补上；菜单文案跟随 app locale，与托盘菜单的约定一致。
 */
export function setupContextMenu(window: BrowserWindow): void {
  window.webContents.on('context-menu', (_event, params) => {
    const isZh = app.getLocale().startsWith('zh');
    const template = buildContextMenuTemplate(params, isZh);
    if (template.length === 0) return;
    Menu.buildFromTemplate(template).popup({ window });
  });
}
