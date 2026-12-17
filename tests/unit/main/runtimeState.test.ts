import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import type { RuntimeComponent } from '@/main/runtime/manifest'
import {
  createEmptyState,
  getRuntimeStatePath,
  isComponentInstalled,
  isComponentPresent,
  readRuntimeState,
  splitPendingComponents,
  writeRuntimeState,
} from '@/main/runtime/state'

const fileComp: RuntimeComponent = {
  id: 'file', name: 'file', version: '1', required: false, format: 'file',
  url: 'https://x/y', dest: 'a/f.bin',
}
const filesComp: RuntimeComponent = {
  id: 'files', name: 'files', version: '1', required: false, format: 'zip',
  url: 'https://x/y', files: [{ from: 'x/a', to: 'b/a' }, { from: 'x/b', to: 'c/b' }],
}
const extractComp: RuntimeComponent = {
  id: 'extract', name: 'extract', version: '2', required: false, format: 'zip',
  url: 'https://x/y', extract: { to: 'd', strip: 1 },
}

let root = ''

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'bt-runtime-state-'))
})

afterEach(() => {
  try { fs.rmSync(root, { recursive: true, force: true }) } catch { /* ignore */ }
})

function touch(rel: string) {
  const target = path.join(root, ...rel.split('/'))
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, 'x')
}

describe('runtime installed state', () => {
  it('缺失/损坏的状态文件视为空状态', () => {
    expect(readRuntimeState(root)).toEqual({ components: {} })
    fs.writeFileSync(getRuntimeStatePath(root), '{not json', 'utf8')
    expect(readRuntimeState(root)).toEqual(createEmptyState())
  })

  it('状态可写入并读回', () => {
    const state = { components: { file: { version: '1', installedAt: 123 } } }
    writeRuntimeState(root, state)
    expect(readRuntimeState(root)).toEqual(state)
  })

  it('版本一致且产物存在才算已安装', () => {
    const state = { components: { file: { version: '1', installedAt: 1 } } }
    expect(isComponentInstalled(fileComp, root, state)).toBe(false)
    touch('a/f.bin')
    expect(isComponentPresent(fileComp, root)).toBe(true)
    expect(isComponentInstalled(fileComp, root, state)).toBe(true)
    expect(isComponentInstalled({ ...fileComp, version: '2' }, root, state)).toBe(false)
  })

  it('files 组件需要每个目标都存在；extract 组件看目录', () => {
    touch('b/a')
    expect(isComponentPresent(filesComp, root)).toBe(false)
    touch('c/b')
    expect(isComponentPresent(filesComp, root)).toBe(true)
    expect(isComponentPresent(extractComp, root)).toBe(false)
    fs.mkdirSync(path.join(root, 'd'), { recursive: true })
    expect(isComponentPresent(extractComp, root)).toBe(true)
  })

  it('splitPendingComponents 按清单顺序拆分', () => {
    const state = { components: { file: { version: '1', installedAt: 1 } } }
    touch('a/f.bin')
    const { pending, installed } = splitPendingComponents([fileComp, filesComp, extractComp], root, state)
    expect(installed.map((c) => c.id)).toEqual(['file'])
    expect(pending.map((c) => c.id)).toEqual(['files', 'extract'])
  })
})
