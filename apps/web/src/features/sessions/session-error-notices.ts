import type { WireEvent } from '../../../../../packages/sr-sdk/src/stage-contract.ts';
import { i18n } from '../../i18n/instance.ts';

type NotifyError = (message: { error: string }) => void;

/** One listener per open session. Regeneration replaces the assistant entry within the same run. */
export function sessionStopNotices(notify: NotifyError) {
  const reported = new Set<string>();
  return ({ event, data }: WireEvent) => {
    if (event !== 'run.stopped' && event !== 'reply_assist.stopped') return;
    const assist = event === 'reply_assist.stopped';
    const id = assist ? data.requestId : data.assistantEntryId;
    if (typeof id !== 'string' || !id || data.stop_reason === 'cancelled') return;
    const execution = event + '/' + id;
    if (reported.has(execution)) return;
    reported.add(execution);

    const reason = data.stop_reason;
    const key = typeof reason === 'string' && /^[a-z_]+$/.test(reason) ? 'stage:notices.' + reason : '';
    const fallback = assist ? 'stage:notices.assistFailed' : 'stage:notices.generationFailed';
    notify({ error: key && i18n.exists(key) ? key : fallback });
  };
}

const sessionActions = new Set(['session.send', 'composer.regenerate', 'composer.stop', 'assist.start', 'assist.stop']);

export function notifySessionCommandError(method: unknown, code: string, notify: NotifyError) {
  if (typeof method !== 'string' || !sessionActions.has(method)) return;
  const key = 'errors:codes.' + code;
  notify({ error: /^[A-Z][A-Z0-9_]*$/.test(code) && i18n.exists(key) ? key : 'errors:unexpected' });
}
