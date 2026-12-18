import { darwinPlatform } from './darwin';
import { linuxPlatform } from './linux';
import { win32Platform } from './win32';
import type { PlatformAdapter } from './types';

export type { PlatformAdapter };

/** 按 `process.platform` 选适配器；显式传参只为单测，生产代码用下面的单例。 */
export function resolvePlatform(platform: NodeJS.Platform = process.platform): PlatformAdapter {
  if (platform === 'win32') return win32Platform;
  if (platform === 'darwin') return darwinPlatform;
  return linuxPlatform;
}

/** 当前运行平台。 */
export const platform: PlatformAdapter = resolvePlatform();
