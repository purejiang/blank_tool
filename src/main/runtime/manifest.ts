import { readFileSync } from 'fs';

export type RuntimePlatformKey = 'win' | 'mac' | 'linux';

export interface RuntimeFileMapping {
  /** 压缩包内的相对路径（正斜杠） */
  from: string;
  /** 解压到 runtime/ 下的相对路径 */
  to: string;
}

export interface RuntimeExtractSpec {
  /** 整包解压到 runtime/ 下的目录 */
  to: string;
  /** 去掉压缩包内开头的 N 层目录（默认 0） */
  strip?: number;
  /** strip 之后继续下钻的相对子目录（如 macOS JDK 取 Contents/Home 里的 Home） */
  from?: string;
}

export interface RuntimeComponent {
  id: string;
  name: string;
  version: string;
  /** true = 后端启动必需，在启动页阻塞下载；其余在后台下载 */
  required: boolean;
  format: 'zip' | 'tar.gz' | 'file';
  url: string;
  sha256?: string;
  /** format=file：下载文件保存到 runtime/ 下的相对路径 */
  dest?: string;
  /** zip / tar.gz：整包解压 */
  extract?: RuntimeExtractSpec;
  /** zip：只取压缩包内指定文件 */
  files?: RuntimeFileMapping[];
}

export interface RuntimeManifest {
  platforms: Partial<Record<RuntimePlatformKey, RuntimeComponent[]>>;
}

export function getPlatformKey(platform: NodeJS.Platform = process.platform): RuntimePlatformKey {
  if (platform === 'win32') return 'win';
  if (platform === 'darwin') return 'mac';
  return 'linux';
}

/** 校验相对路径：不允许绝对路径、盘符、`..` 或空段。返回归一化后的正斜杠路径。 */
function safeRelPath(value: unknown, where: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${where}: 路径必须是非空字符串`);
  }
  const normalized = value.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`${where}: 不允许绝对路径 "${value}"`);
  }
  const parts = normalized.split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..')) {
    throw new Error(`${where}: 非法路径 "${value}"`);
  }
  return normalized;
}

function asObject(value: unknown, where: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${where} 必须是对象`);
  }
  return value as Record<string, unknown>;
}

function parseComponent(raw: unknown, where: string): RuntimeComponent {
  const obj = asObject(raw, where);
  const id = obj.id;
  if (typeof id !== 'string' || !id.trim()) throw new Error(`${where}.id 必须是非空字符串`);
  if (!/^[A-Za-z0-9._-]+$/.test(id)) throw new Error(`${where}.id 只能包含字母/数字/._-`);

  const version = obj.version;
  if (typeof version !== 'string' || !version.trim()) {
    throw new Error(`${where}.version 必须是非空字符串`);
  }

  const format = obj.format;
  if (format !== 'zip' && format !== 'tar.gz' && format !== 'file') {
    throw new Error(`${where}.format 只能是 zip / tar.gz / file`);
  }

  const url = obj.url;
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
    throw new Error(`${where}.url 必须是 http(s) 链接`);
  }

  let sha256: string | undefined;
  if (obj.sha256 !== undefined && obj.sha256 !== '') {
    if (typeof obj.sha256 !== 'string' || !/^[0-9a-fA-F]{64}$/.test(obj.sha256)) {
      throw new Error(`${where}.sha256 必须是 64 位十六进制字符串`);
    }
    sha256 = obj.sha256.toLowerCase();
  }

  const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : id;
  const required = obj.required === true;

  const component: RuntimeComponent = { id, name, version, required, format, url, sha256 };

  const hasExtract = obj.extract !== undefined;
  const hasFiles = obj.files !== undefined;

  if (format === 'file') {
    if (hasExtract || hasFiles) throw new Error(`${where}: format=file 不支持 extract/files`);
    component.dest = safeRelPath(obj.dest, `${where}.dest`);
    return component;
  }

  if (hasExtract) {
    const extract = asObject(obj.extract, `${where}.extract`);
    const strip = extract.strip === undefined ? 0 : extract.strip;
    if (typeof strip !== 'number' || !Number.isInteger(strip) || strip < 0) {
      throw new Error(`${where}.extract.strip 必须是非负整数`);
    }
    const from = extract.from === undefined
      ? undefined
      : safeRelPath(extract.from, `${where}.extract.from`);
    component.extract = {
      to: safeRelPath(extract.to, `${where}.extract.to`),
      strip,
      ...(from ? { from } : {}),
    };
  }

  if (hasFiles) {
    if (format === 'tar.gz') throw new Error(`${where}: tar.gz 只支持 extract`);
    if (!Array.isArray(obj.files) || obj.files.length === 0) {
      throw new Error(`${where}.files 必须是非空数组`);
    }
    component.files = obj.files.map((item, index) => {
      const map = asObject(item, `${where}.files[${index}]`);
      return {
        from: safeRelPath(map.from, `${where}.files[${index}].from`),
        to: safeRelPath(map.to, `${where}.files[${index}].to`),
      };
    });
  }

  if (!hasExtract && !hasFiles) {
    throw new Error(`${where}: zip / tar.gz 需要 extract 或 files 之一`);
  }
  return component;
}

/** 解析并校验 manifest 内容（纯函数，便于单测）。 */
export function parseRuntimeManifest(raw: unknown): RuntimeManifest {
  const root = asObject(raw, 'manifest');
  const platformsRaw = root.platforms;
  if (!platformsRaw || typeof platformsRaw !== 'object' || Array.isArray(platformsRaw)) {
    throw new Error('manifest.platforms 必须是对象');
  }
  const platforms: Partial<Record<RuntimePlatformKey, RuntimeComponent[]>> = {};
  for (const key of ['win', 'mac', 'linux'] as const) {
    const list = (platformsRaw as Record<string, unknown>)[key];
    if (list === undefined) continue;
    if (!Array.isArray(list)) throw new Error(`manifest.platforms.${key} 必须是数组`);
    const seen = new Set<string>();
    platforms[key] = list.map((item, index) => {
      const where = `platforms.${key}[${index}]`;
      const comp = parseComponent(item, where);
      if (seen.has(comp.id)) throw new Error(`${where}: 重复的组件 id "${comp.id}"`);
      seen.add(comp.id);
      return comp;
    });
  }
  return { platforms };
}

/** 解析 manifest 文本（JSON.parse 错误包装为可读信息），本地文件与远程拉取共用。 */
export function parseRuntimeManifestText(text: string, sourceLabel: string): RuntimeManifest {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e: any) {
    throw new Error(`读取运行时配置文件失败 (${sourceLabel}): ${e?.message || e}`);
  }
  return parseRuntimeManifest(raw);
}

export function loadRuntimeManifest(manifestPath: string): RuntimeManifest {
  let text: string;
  try {
    text = readFileSync(manifestPath, 'utf8');
  } catch (e: any) {
    throw new Error(`读取运行时配置文件失败 (${manifestPath}): ${e?.message || e}`);
  }
  return parseRuntimeManifestText(text, manifestPath);
}

export function selectPlatformComponents(
  manifest: RuntimeManifest,
  platform: RuntimePlatformKey = getPlatformKey()
): RuntimeComponent[] {
  return manifest.platforms[platform] || [];
}
