import { describe, it, expect, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getLocale: vi.fn(() => 'zh-CN') },
  Menu: { buildFromTemplate: vi.fn() },
  BrowserWindow: {},
}))

import { buildContextMenuTemplate } from '@/main/window/contextMenu'

function flags(overrides: Record<string, boolean> = {}) {
  return {
    canUndo: true,
    canRedo: false,
    canCut: true,
    canCopy: true,
    canPaste: true,
    canSelectAll: true,
    ...overrides,
  }
}

describe('context menu template', () => {
  it('可编辑控件：撤销/重做/剪切/复制/粘贴/全选，enabled 跟随 editFlags', () => {
    const tpl = buildContextMenuTemplate(
      { isEditable: true, selectionText: '', editFlags: flags({ canPaste: false }) },
      true
    )
    expect(tpl.map((i) => i.role ?? i.type)).toEqual([
      'undo', 'redo', 'separator', 'cut', 'copy', 'paste', 'separator', 'selectAll',
    ])
    expect(tpl[0].label).toBe('撤销')
    expect(tpl[5].enabled).toBe(false)
    expect(tpl[0].enabled).toBe(true)
  })

  it('非中文环境使用英文文案', () => {
    const tpl = buildContextMenuTemplate(
      { isEditable: true, selectionText: '', editFlags: flags() },
      false
    )
    expect(tpl[4].label).toBe('Copy')
    expect(tpl[7].label).toBe('Select All')
  })

  it('不可编辑但有选中文本 → 仅复制', () => {
    const tpl = buildContextMenuTemplate(
      { isEditable: false, selectionText: 'hello', editFlags: flags() },
      true
    )
    expect(tpl).toHaveLength(1)
    expect(tpl[0].role).toBe('copy')
    expect(tpl[0].label).toBe('复制')
  })

  it('不可编辑且无选中文本 → 空模板（不弹菜单）', () => {
    const tpl = buildContextMenuTemplate(
      { isEditable: false, selectionText: '', editFlags: flags() },
      true
    )
    expect(tpl).toEqual([])
  })
})
