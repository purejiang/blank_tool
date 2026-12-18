import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import * as tar from 'tar'
import { installComponentArchive } from '@/main/runtime/extractor'
import type { RuntimeComponent } from '@/main/runtime/manifest'

// 迷你 zip：android-15/aapt2.exe ("stub-aapt2")、android-15/lib/apksigner.jar ("stub-jar")
const ZIP_BASE64 =
  'UEsDBAoAAAAAAB1ekV0AAAAAAAAAAAAAAAALABwAYW5kcm9pZC0xNS9VVAkAA6pbI2uqWyNrdXgLAAEE9QEAAAQAAAAAUEsDBAoAAAAAAB1ekV0AAAAAAAAAAAAAAAAPABwAYW5kcm9pZC0xNS9saWIvVVQJAAOqWyNrqlsja3V4CwABBPUBAAAEAAAAAFBLAwQKAAAAAAAdXpFdnnYyMggAAAAIAAAAHAAcAGFuZHJvaWQtMTUvbGliL2Fwa3NpZ25lci5qYXJVVAkAA6pbI2uqWyNrdXgLAAEE9QEAAAQAAAAAc3R1Yi1qYXJQSwMECgAAAAAAHV6RXV1breAKAAAACgAAABQAHABhbmRyb2lkLTE1L2FhcHQyLmV4ZVVUCQADqlsja6pbI2t1eAsAAQT1AQAABAAAAABzdHViLWFhcHQyUEsBAh4DCgAAAAAAHV6RXQAAAAAAAAAAAAAAAAsAGAAAAAAAAAAQAO1BAAAAAGFuZHJvaWQtMTUvVVQFAAOqWyNrdXgLAAEE9QEAAAQAAAAAUEsBAh4DCgAAAAAAHV6RXQAAAAAAAAAAAAAAAA8AGAAAAAAAAAAQAO1BRQAAAGFuZHJvaWQtMTUvbGliL1VUBQADqlsja3V4CwABBPUBAAAEAAAAAFBLAQIeAwoAAAAAAB1ekV2edjIyCAAAAAgAAAAcABgAAAAAAAEAAACkgY4AAABhbmRyb2lkLTE1L2xpYi9hcGtzaWduZXIuamFyVVQFAAOqWyNrdXgLAAEE9QEAAAQAAAAAUEsBAh4DCgAAAAAAHV6RXV1breAKAAAACgAAABQAGAAAAAAAAQAAAKSB7AAAAGFuZHJvaWQtMTUvYWFwdDIuZXhlVVQFAAOqWyNrdXgLAAEE9QEAAAQAAAAAUEsFBgAAAAAEAAQAYgEAAEQBAAAAAA=='

let tmp = ''
let runtimeRoot = ''
let workDir = ''

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bt-runtime-extract-'))
  runtimeRoot = path.join(tmp, 'runtime')
  workDir = path.join(runtimeRoot, '.tmp')
  fs.mkdirSync(workDir, { recursive: true })
})

afterEach(() => {
  try { fs.rmSync(tmp, { recursive: true, force: true }) } catch { /* ignore */ }
})

function writeZip(): string {
  const zipPath = path.join(workDir, 'fixture.zip')
  fs.writeFileSync(zipPath, Buffer.from(ZIP_BASE64, 'base64'))
  return zipPath
}

function read(rel: string): string {
  return fs.readFileSync(path.join(runtimeRoot, ...rel.split('/')), 'utf8')
}

describe('runtime extractor', () => {
  it('zip + files：只拷贝映射指定的文件', async () => {
    const comp: RuntimeComponent = {
      id: 'build-tools', name: 'build-tools', version: '35', required: false, format: 'zip',
      url: 'https://x/y', files: [
        { from: 'android-15/aapt2.exe', to: 'aapt/aapt2.exe' },
        { from: 'android-15/lib/apksigner.jar', to: 'android/apksigner.jar' },
      ],
    }
    await installComponentArchive(writeZip(), comp, runtimeRoot, workDir)
    expect(read('aapt/aapt2.exe')).toBe('stub-aapt2')
    expect(read('android/apksigner.jar')).toBe('stub-jar')
    // 未映射的文件不落盘；临时解压目录被清理
    expect(fs.existsSync(path.join(runtimeRoot, 'zipalign.exe'))).toBe(false)
    expect(fs.readdirSync(workDir).filter((n) => n.startsWith('extract-'))).toEqual([])
  })

  it('zip + files：缺少指定成员时报错并带上组件名', async () => {
    const comp: RuntimeComponent = {
      id: 'build-tools', name: 'build-tools', version: '35', required: false, format: 'zip',
      url: 'https://x/y', files: [{ from: 'android-15/nope.exe', to: 'aapt/nope.exe' }],
    }
    await expect(installComponentArchive(writeZip(), comp, runtimeRoot, workDir))
      .rejects.toThrow(/build-tools.*未找到 android-15\/nope\.exe/)
  })

  it('zip + extract(strip=1)：去掉顶层目录后整体落盘', async () => {
    const comp: RuntimeComponent = {
      id: 'tools', name: 'tools', version: '1', required: false, format: 'zip',
      url: 'https://x/y', extract: { to: 'tools', strip: 1 },
    }
    await installComponentArchive(writeZip(), comp, runtimeRoot, workDir)
    expect(read('tools/aapt2.exe')).toBe('stub-aapt2')
    expect(read('tools/lib/apksigner.jar')).toBe('stub-jar')
  })

  it('tar.gz + extract(strip=1)：解压并去掉顶层目录', async () => {
    const srcParent = path.join(tmp, 'src')
    const srcPython = path.join(srcParent, 'python')
    fs.mkdirSync(path.join(srcPython, 'Lib'), { recursive: true })
    fs.writeFileSync(path.join(srcPython, 'python.exe'), 'stub-python')
    fs.writeFileSync(path.join(srcPython, 'Lib', 'os.py'), 'stub-os')
    const archivePath = path.join(workDir, 'python.tar.gz')
    await tar.c({ gzip: true, file: archivePath, cwd: srcParent }, ['python'])

    const comp: RuntimeComponent = {
      id: 'python', name: 'Python', version: '1', required: true, format: 'tar.gz',
      url: 'https://x/y', extract: { to: 'python', strip: 1 },
    }
    await installComponentArchive(archivePath, comp, runtimeRoot, workDir)
    expect(read('python/python.exe')).toBe('stub-python')
    expect(read('python/Lib/os.py')).toBe('stub-os')
  })

  it('extract(strip=2, from=Home)：取 macOS JDK 的 Contents/Home', async () => {
    const srcParent = path.join(tmp, 'jdksrc')
    const home = path.join(srcParent, 'jdk-21', 'Contents', 'Home')
    fs.mkdirSync(path.join(home, 'bin'), { recursive: true })
    fs.mkdirSync(path.join(srcParent, 'jdk-21', 'Contents', '_CodeSignature'), { recursive: true })
    fs.writeFileSync(path.join(home, 'bin', 'java'), 'stub-java')
    fs.writeFileSync(path.join(srcParent, 'jdk-21', 'Contents', '_CodeSignature', 'CodeResources'), 'sig')
    const archivePath = path.join(workDir, 'jdk.tar.gz')
    await tar.c({ gzip: true, file: archivePath, cwd: srcParent }, ['jdk-21'])

    const comp: RuntimeComponent = {
      id: 'jre', name: 'JDK', version: '1', required: false, format: 'tar.gz',
      url: 'https://x/y', extract: { to: 'jre', strip: 2, from: 'Home' },
    }
    await installComponentArchive(archivePath, comp, runtimeRoot, workDir)
    expect(read('jre/bin/java')).toBe('stub-java')
    expect(fs.existsSync(path.join(runtimeRoot, 'jre', '_CodeSignature'))).toBe(false)
  })

  it('extract 指定 from 但目录不存在时报错', async () => {
    const srcParent = path.join(tmp, 'jdksrc2')
    const home = path.join(srcParent, 'jdk-21', 'Contents', 'Home')
    fs.mkdirSync(path.join(home, 'bin'), { recursive: true })
    fs.writeFileSync(path.join(home, 'bin', 'java'), 'stub-java')
    const archivePath = path.join(workDir, 'jdk2.tar.gz')
    await tar.c({ gzip: true, file: archivePath, cwd: srcParent }, ['jdk-21'])

    const comp: RuntimeComponent = {
      id: 'jre', name: 'JDK', version: '1', required: false, format: 'tar.gz',
      url: 'https://x/y', extract: { to: 'jre', strip: 2, from: 'Missing' },
    }
    await expect(installComponentArchive(archivePath, comp, runtimeRoot, workDir))
      .rejects.toThrow(/缺少目录 Missing/)
  })

  it('extract(strip=1) 但压缩包顶层不是单一目录时报错', async () => {
    const srcParent = path.join(tmp, 'src2')
    fs.mkdirSync(path.join(srcParent, 'a'), { recursive: true })
    fs.mkdirSync(path.join(srcParent, 'b'), { recursive: true })
    fs.writeFileSync(path.join(srcParent, 'a', 'x.txt'), 'x')
    const archivePath = path.join(workDir, 'multi.tar.gz')
    await tar.c({ gzip: true, file: archivePath, cwd: srcParent }, ['a', 'b'])

    const comp: RuntimeComponent = {
      id: 'multi', name: 'multi', version: '1', required: false, format: 'tar.gz',
      url: 'https://x/y', extract: { to: 'multi', strip: 1 },
    }
    await expect(installComponentArchive(archivePath, comp, runtimeRoot, workDir))
      .rejects.toThrow(/目录结构不符合预期/)
  })

  it('file：移动到目标路径并创建父目录', async () => {
    const srcPath = path.join(workDir, 'apktool.download')
    fs.writeFileSync(srcPath, 'jar-bytes')
    const comp: RuntimeComponent = {
      id: 'apktool', name: 'Apktool', version: '1', required: false, format: 'file',
      url: 'https://x/y', dest: 'apktool/apktool.jar',
    }
    await installComponentArchive(srcPath, comp, runtimeRoot, workDir)
    expect(read('apktool/apktool.jar')).toBe('jar-bytes')
    expect(fs.existsSync(srcPath)).toBe(false)
  })
})
