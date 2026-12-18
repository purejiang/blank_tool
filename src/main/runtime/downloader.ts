import { net } from 'electron';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export interface DownloadToFileOptions {
  url: string;
  destPath: string;
  /** 期望的 sha256（可选；提供则下载完成后校验） */
  sha256?: string;
  onProgress?: (received: number, total: number) => void;
}

export interface FetchTextOptions {
  /** 超时毫秒，默认 15000 */
  timeoutMs?: number;
  /** 响应体大小上限（字节），默认 2 MiB */
  maxBytes?: number;
}

/**
 * 用 Electron `net` 拉取文本（远程 runtime manifest 等小文本文件）。
 * 超时或超过大小上限会中止请求并报错。
 */
export function fetchTextFromUrl(url: string, options: FetchTextOptions = {}): Promise<string> {
  const { timeoutMs = 15000, maxBytes = 2 * 1024 * 1024 } = options;
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (err: unknown, text?: string) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (err) reject(err instanceof Error ? err : new Error(String(err)));
      else resolve(text ?? '');
    };

    try {
      const request = net.request({ url, method: 'GET', redirect: 'follow' });
      request.setHeader('User-Agent', 'BlankTool-Runtime/1.0');
      timer = setTimeout(() => {
        try { request.abort(); } catch { /* ignore */ }
        finish(new Error(`请求超时 (${timeoutMs}ms)`));
      }, timeoutMs);

      request.on('response', (response) => {
        const statusCode = response.statusCode;
        if (statusCode < 200 || statusCode >= 300) {
          response.on('data', () => { /* drain */ });
          finish(new Error(`HTTP ${statusCode}`));
          return;
        }
        const chunks: Buffer[] = [];
        let received = 0;
        response.on('data', (chunk: Buffer) => {
          received += chunk.length;
          if (received > maxBytes) {
            try { request.abort(); } catch { /* ignore */ }
            finish(new Error(`响应体过大 (> ${maxBytes} 字节)`));
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () => finish(null, Buffer.concat(chunks).toString('utf8')));
        response.on('error', (err) => finish(err));
      });
      request.on('error', (err) => finish(err));
      request.end();
    } catch (err) {
      finish(err);
    }
  });
}

/**
 * 用 Electron `net` 下载到文件（走 Chromium 网络栈，自动跟随重定向并遵循系统代理）。
 * 失败时清理半成品文件。
 */
export function downloadToFile(options: DownloadToFileOptions): Promise<void> {
  const { url, destPath, sha256, onProgress } = options;
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      try { fs.rmSync(destPath, { force: true }); } catch { /* ignore */ }
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    try {
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      const request = net.request({ url, method: 'GET', redirect: 'follow' });
      request.setHeader('User-Agent', 'BlankTool-Runtime/1.0');

      request.on('response', (response) => {
        const statusCode = response.statusCode;
        if (statusCode < 200 || statusCode >= 300) {
          fail(new Error(`HTTP ${statusCode}`));
          return;
        }
        const rawLength = response.headers['content-length'];
        const total = Number(Array.isArray(rawLength) ? rawLength[0] : rawLength) || 0;
        const out = fs.createWriteStream(destPath);
        const hash = sha256 ? crypto.createHash('sha256') : null;
        let received = 0;
        let ended = false;

        response.on('data', (chunk: Buffer) => {
          if (settled || ended) return;
          received += chunk.length;
          hash?.update(chunk);
          out.write(chunk);
          onProgress?.(received, total);
        });
        response.on('end', () => {
          if (ended) return;
          ended = true;
          out.end(() => {
            if (settled) return;
            if (hash && sha256) {
              const actual = hash.digest('hex');
              if (actual !== sha256.toLowerCase()) {
                fail(new Error(`sha256 不匹配（期望 ${sha256}，实际 ${actual}）`));
                return;
              }
            }
            settled = true;
            resolve();
          });
        });
        response.on('error', (err) => {
          out.destroy();
          fail(err);
        });
        out.on('error', (err) => fail(err));
      });
      request.on('error', (err) => fail(err));
      request.end();
    } catch (err) {
      fail(err);
    }
  });
}
