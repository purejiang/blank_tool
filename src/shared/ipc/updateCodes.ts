/**
 * 主进程更新相关 IPC 的错误码。
 *
 * 共享给渲染层：主进程只回传稳定的机器码，文案由渲染层的 i18n 负责，
 * 这样同一个 code 在中英文界面里都能显示对应提示。
 */
export const UPDATE_ERROR_UNSUPPORTED_PLATFORM = 'UPDATE_UNSUPPORTED_PLATFORM';
