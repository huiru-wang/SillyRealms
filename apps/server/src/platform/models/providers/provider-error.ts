import { AppError, type ErrorCode } from '../errors.js';

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : undefined;
}

/** Classify structured codes only. Neither arbitrary provider prose nor credentials leave this boundary. */
export function providerErrorCode(error: unknown, depth = 0): ErrorCode {
  if (error instanceof AppError) return error.code;
  if (depth > 3) return 'PROVIDER_ERROR';
  const value = record(error);
  if (!value) return 'PROVIDER_ERROR';
  if (value.errorMessage === 'MODEL_PROXY_CONNECTION_FAILED' || value.errorMessage === 'MODEL_PROXY_UNSUPPORTED')
    return value.errorMessage;
  const nested = record(value.error);
  const candidates = [value.code, value.type, nested?.code, nested?.type, value.errorMessage];
  if (candidates.some(code => code === 'PROVIDER_CONTEXT_WINDOW_EXCEEDED'
    || code === 'context_length_exceeded' || code === 'context_window_exceeded')) {
    return 'PROVIDER_CONTEXT_WINDOW_EXCEEDED';
  }
  if(candidates.some(code=>code==='insufficient_quota'||code==='rate_limit_exceeded') ||
      typeof value.errorMessage==='string' && /^429\b/.test(value.errorMessage)) return 'PROVIDER_QUOTA';
  if (nested && providerErrorCode(nested, depth + 1) === 'PROVIDER_CONTEXT_WINDOW_EXCEEDED') {
    return 'PROVIDER_CONTEXT_WINDOW_EXCEEDED';
  }
  // Pi keeps some structured HTTP bodies in errorMessage as "400: {json}".
  if (typeof value.errorMessage === 'string') {
    const body = value.errorMessage.replace(/^[45]\d{2}:?\s+(?=\{)/u, '');
    try {
      const code=providerErrorCode(JSON.parse(body),depth+1);
      if(code!=='PROVIDER_ERROR') return code;
    } catch { /* Never pass through untrusted error text. */ }
  }
  return 'PROVIDER_ERROR';
}
