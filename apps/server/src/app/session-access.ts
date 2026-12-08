import { AppError } from '../platform/errors.js';
import type { SessionService } from '../domains/sessions/index.js';
import { assertAccepting, type RequireSessionAccess } from '../platform/http/admission.js';

export type SessionAccessCheck = (sessionId: string, request: Request) => boolean | Promise<boolean>;

export function bindSessionAccess(
  sessions: Pick<SessionService, 'exists'>,
  canAccessSession?: SessionAccessCheck,
  shutdownSignal?: AbortSignal,
): RequireSessionAccess {
  return async (sessionId, request) => {
    assertAccepting(shutdownSignal);
    if (!sessionId.trim() || sessionId !== sessionId.trim() || !sessions.exists(sessionId)) {
      throw new AppError('SESSION_NOT_FOUND');
    }
    const allowed = canAccessSession ? await canAccessSession(sessionId, request) : true;
    // The connection may have been closed while the access adapter was awaiting.
    assertAccepting(shutdownSignal);
    if (!allowed || !sessions.exists(sessionId)) throw new AppError('SESSION_NOT_FOUND');
  };
}
