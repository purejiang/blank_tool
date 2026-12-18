import { describe, it, expect } from 'vitest'
import path from 'node:path'
import {
  loadRuntimeManifest,
  parseRuntimeManifest,
  parseRuntimeManifestText,
  selectPlatformComponents,
} from '@/main/runtime/manifest'

function manifest(winComponents: unknown[] = [], macComponents: unknown[] = []) {
  return { platforms: { win: winComponents, mac: macComponents } }
}

const fileComponent = {
  id: 'apktool',
  version: '2.12.1',
  format: 'file',
  url: 'https://example.com/apktool.jar',
  sha256: 'a'.repeat(64),
  dest: 'apktool/apktool.jar',
}

describe('runtime manifest', () => {
  it('解析合法 manifest 并按平台筛选组件', () => {
    const parsed = parseRuntimeManifest(manifest([fileComponent], []))
    expect(selectPlatformComponents(parsed, 'win')).toHaveLength(1)
    expect(selectPlatformComponents(parsed, 'mac')).toEqual([])
    const comp = selectPlatformComponents(parsed, 'win')[0]
    expect(comp.name).toBe('apktool') // name 缺省回退 id
    expect(comp.required).toBe(false)
    expect(comp.sha256).toBe('a'.repeat(64))
  })

  it('项目自带的 runtime.manifest.json 合法，且 win 组件齐备', () => {
    const manifestPath = path.resolve(process.cwd(), 'runtime.manifest.json')
    const parsed = loadRuntimeManifest(manifestPath)
    const win = selectPlatformComponents(parsed, 'win')
    expect(win.map((c) => c.id)).toEqual(
      expect.arrayContaining(['python', 'jre', 'adb', 'build-tools', 'platform', 'apktool', 'bundletool'])
    )
    const python = win.find((c) => c.id === 'python')!
    expect(python.required).toBe(true)
    expect(python.extract).toEqual({ to: 'python', strip: 1 })

    const targets = win.flatMap((c) => {
      if (c.dest) return [c.dest]
      if (c.extract) return [c.extract.to]
      return (c.files || []).map((f) => f.to)
    })
    expect(targets).toEqual(expect.arrayContaining([
      'python', 'jre', 'adb/adb.exe', 'aapt/aapt2.exe',
      'android/zipalign.exe', 'android/apksigner.jar', 'android/android.jar',
      'apktool/apktool.jar', 'bundletool/bundletool.jar',
    ]))
    for (const comp of win) {
      expect(comp.url).toMatch(/^https:\/\//)
      expect(comp.sha256).toMatch(/^[0-9a-f]{64}$/)
    }

    // macOS 清单（Apple Silicon）：JDK 需要 strip + from 下钻到 Contents/Home
    const mac = selectPlatformComponents(parsed, 'mac')
    expect(mac.map((c) => c.id)).toEqual(
      expect.arrayContaining(['python', 'jre', 'adb', 'build-tools', 'platform', 'apktool', 'bundletool'])
    )
    const macJre = mac.find((c) => c.id === 'jre')!
    expect(macJre.extract).toEqual({ to: 'jre', strip: 2, from: 'Home' })
    for (const comp of mac) {
      expect(comp.url).toMatch(/^https:\/\//)
      expect(comp.sha256).toMatch(/^[0-9a-f]{64}$/)
    }
  })

  it('拒绝重复 id、非法格式与不安全路径', () => {
    expect(() => parseRuntimeManifest(manifest([fileComponent, fileComponent]))).toThrow(/重复的组件 id/)
    expect(() => parseRuntimeManifest(manifest([{ ...fileComponent, format: 'rar' }]))).toThrow(/format/)
    expect(() => parseRuntimeManifest(manifest([{ ...fileComponent, url: 'ftp://x/y' }]))).toThrow(/url/)
    expect(() => parseRuntimeManifest(manifest([{ ...fileComponent, sha256: 'xyz' }]))).toThrow(/sha256/)
    expect(() => parseRuntimeManifest(manifest([{ ...fileComponent, dest: '../evil' }]))).toThrow(/非法路径/)
    expect(() => parseRuntimeManifest(manifest([{ ...fileComponent, dest: 'C:/evil' }]))).toThrow(/不允许绝对路径/)
    expect(() => parseRuntimeManifest(manifest([{ ...fileComponent, id: 'a/b' }]))).toThrow(/id/)
  })

  it('压缩包组件必须给出 extract / files，且 tar.gz 仅支持 extract', () => {
    const zip = { id: 'z', version: '1', format: 'zip', url: 'https://x/y.zip' }
    expect(() => parseRuntimeManifest(manifest([zip]))).toThrow(/extract 或 files/)
    expect(() => parseRuntimeManifest(manifest([{
      ...zip, files: [{ from: 'a/b', to: 'b' }],
    }]))).not.toThrow()
    expect(() => parseRuntimeManifest(manifest([{
      ...zip, format: 'tar.gz', files: [{ from: 'a/b', to: 'b' }],
    }]))).toThrow(/只支持 extract/)
    expect(() => parseRuntimeManifest(manifest([{
      ...zip, extract: { to: 'z', strip: -1 },
    }]))).toThrow(/strip/)
  })

  it('platforms 缺失或类型错误时报错', () => {
    expect(() => parseRuntimeManifest({})).toThrow(/platforms/)
    expect(() => parseRuntimeManifest({ platforms: { win: 'nope' } })).toThrow(/数组/)
  })

  it('parseRuntimeManifestText：解析 JSON 文本，非法 JSON 报可读错误并带上来源', () => {
    const text = JSON.stringify(manifest([fileComponent], []))
    const parsed = parseRuntimeManifestText(text, 'https://example.com/runtime.manifest.json')
    expect(selectPlatformComponents(parsed, 'win')).toHaveLength(1)
    expect(() => parseRuntimeManifestText('{not json', 'https://example.com/runtime.manifest.json'))
      .toThrow(/读取运行时配置文件失败 \(https:\/\/example\.com\/runtime\.manifest\.json\)/)
  })
})
