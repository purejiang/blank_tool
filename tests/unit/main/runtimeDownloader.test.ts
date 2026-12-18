import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import crypto from 'node:crypto'
import { EventEmitter } from 'node:events'

// 假 Electron net：每次 request() 触发测试里注册的 responder，用来构造响应。
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    net: {
      request: (options: any) => {
        const request = new EventEmitter() as any
        request.options = options
        request.headers = {}
        request.setHeader = (key: string, value: string) => { request.headers[key] = value }
        request.end = () => {
          const responder = (globalThis as any).__btNetResponder
          if (responder) responder(request)
        }
        return request
      },
    },
  }
})

import { downloadToFile } from '@/main/runtime/downloader'

let tmp = ''

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bt-runtime-dl-'))
})

afterEach(() => {
  delete (globalThis as any).__btNetResponder
  try { fs.rmSync(tmp, { recursive: true, force: true }) } catch { /* ignore */ }
})

function sha256(data: string): string {
  return crypto.createHash('sha256').update(data).digest('hex')
}

function respond(request: any, statusCode: number, headers: Record<string, string>, chunks: string[]) {
  const response = new EventEmitter() as any
  response.statusCode = statusCode
  response.headers = headers
  request.emit('response', response)
  for (const chunk of chunks) response.emit('data', Buffer.from(chunk))
  response.emit('end')
}

describe('downloadToFile', () => {
  it('流式写文件、上报进度并校验 sha256', async () => {
    const body = 'hello-runtime-download'
    const dest = path.join(tmp, 'nested', 'file.bin')
    const progress: Array<[number, number]> = []
    ;(globalThis as any).__btNetResponder = (request: any) => {
      expect(request.options.url).toBe('https://example.com/file.bin')
      expect(request.options.redirect).toBe('follow')
      respond(request, 200, { 'content-length': String(body.length) }, ['hello-', 'runtime-', 'download'])
    }
    await downloadToFile({
      url: 'https://example.com/file.bin',
      destPath: dest,
      sha256: sha256(body),
      onProgress: (received, total) => progress.push([received, total]),
    })
    expect(fs.readFileSync(dest, 'utf8')).toBe(body)
    expect(progress[progress.length - 1]).toEqual([body.length, body.length])
    expect(progress.length).toBeGreaterThan(1)
  })

  it('sha256 不匹配时报错并删除半成品', async () => {
    const dest = path.join(tmp, 'bad.bin')
    ;(globalThis as any).__btNetResponder = (request: any) => {
      respond(request, 200, { 'content-length': '4' }, ['data'])
    }
    await expect(downloadToFile({ url: 'https://x/y', destPath: dest, sha256: '0'.repeat(64) }))
      .rejects.toThrow(/sha256 不匹配/)
    expect(fs.existsSync(dest)).toBe(false)
  })

  it('非 2xx 状态码报错', async () => {
    const dest = path.join(tmp, '404.bin')
    ;(globalThis as any).__btNetResponder = (request: any) => {
      respond(request, 404, {}, [])
    }
    await expect(downloadToFile({ url: 'https://x/y', destPath: dest }))
      .rejects.toThrow(/HTTP 404/)
    expect(fs.existsSync(dest)).toBe(false)
  })

  it('请求错误（断网/超时）报错', async () => {
    const dest = path.join(tmp, 'err.bin')
    ;(globalThis as any).__btNetResponder = (request: any) => {
      request.emit('error', new Error('net::ERR_INTERNET_DISCONNECTED'))
    }
    await expect(downloadToFile({ url: 'https://x/y', destPath: dest }))
      .rejects.toThrow(/ERR_INTERNET_DISCONNECTED/)
    expect(fs.existsSync(dest)).toBe(false)
  })
})
