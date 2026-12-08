import { AppError } from '../errors.js';

export type RequireSessionAccess = (sessionId: string, request: Request) => Promise<void>;

export function assertAccepting(shutdownSignal?: AbortSignal) {
  if (shutdownSignal?.aborted) throw new AppError(shutdownSignal.reason === 'STORAGE_UNAVAILABLE' ? 'STORAGE_UNAVAILABLE' : 'SERVER_SHUTTING_DOWN');
}
