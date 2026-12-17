import type {WireEvent} from '../../../packages/sr-sdk/src/stage-contract.ts';
import {readEvents} from './transport/sse.ts';
import { hostFetch } from './transport/android.ts';
export class ApiError extends Error {
  readonly errorCode: string;
  readonly errorMessage: string;
  readonly status?: number;
  readonly data?: unknown;
  constructor(errorCode: string, errorMessage: string, status?: number, data?: unknown) {
    super(errorMessage);
    this.name = 'ApiError';
    this.errorCode = errorCode; this.errorMessage = errorMessage; this.status = status; this.data = data;
  }
}

type ApiEnvelope<T> =
  | { success: true; errorCode: null; errorMessage: ''; data: T }
  | { success: false; errorCode: string; errorMessage: string; data: unknown; usage?: unknown };

function isApiEnvelope(value: unknown): value is ApiEnvelope<unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const result = value as Record<string, unknown>;
  return typeof result.success === 'boolean' && 'data' in result &&
    (result.success
      ? result.errorCode === null && result.errorMessage === ''
      : typeof result.errorCode === 'string' && !!result.errorCode &&
        typeof result.errorMessage === 'string' && !!result.errorMessage);
}

/** Preserve business payloads, hiding only the four-field HTTP envelope. */
export async function api<T = any>(path: string, options: RequestInit = {}, onEvent?: (event:WireEvent) => void): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !(options.body instanceof FormData) && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  if (onEvent) headers.set('accept','text/event-stream');
  const response = await hostFetch('/api/' + path, {
    ...options,
    headers,
  }).catch((error: unknown) => {
    if (options.signal?.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
    throw new ApiError('SERVER_UNAVAILABLE', '无法连接服务器，请确认服务已启动后重试');
  });
  let result: unknown;
  if (onEvent && response.headers.get('content-type')?.startsWith('text/event-stream')) {
    if (!response.body) throw new ApiError('INVALID_RESPONSE','Missing event stream');
    await readEvents(response.body, frame => {
      if (result !== undefined) throw new ApiError('INVALID_RESPONSE','Event after terminal result');
      if (frame.event === 'result' || frame.event === 'error') result = frame.data;
      else onEvent(frame);
    });
    options.signal?.throwIfAborted();
  } else result = await response.json().catch((error: unknown) => {
    if (options.signal?.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
    if (error instanceof TypeError) throw new ApiError('SERVER_UNAVAILABLE', '服务器连接已中断，请稍后重试');
    return null;
  });
  if (!isApiEnvelope(result)) {
    if (response.status >= 500) throw new ApiError('SERVER_UNAVAILABLE', '服务器暂时不可用，可能正在重启，请稍后重试');
    throw new ApiError('INVALID_RESPONSE', '服务器响应格式无效');
  }
  if (!result.success) throw new ApiError(result.errorCode, result.errorMessage, response.status, result.usage === undefined ? result.data : {usage:result.usage});
  if (!response.ok) throw new ApiError('INVALID_RESPONSE', '服务器响应状态异常');
  return result.data as T;
}

export const json = (data: unknown) => JSON.stringify(data);
