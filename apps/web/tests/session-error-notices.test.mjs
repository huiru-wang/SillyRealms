import assert from 'node:assert/strict';
import test from 'node:test';
import { sessionStopNotices, notifySessionCommandError } from '../src/features/sessions/session-error-notices.ts';
import { errorMessage } from '../src/i18n/errors.ts';
import { resources } from '../src/i18n/instance.ts';
import { SessionChannel } from '../src/transport/session-events.ts';

test('the host receives a failed run from the session stream without a mounted stage', async t => {
  const stream = new SessionChannel('session');
  const notices = [];
  stream.subscribe(sessionStopNotices(({ error }) => notices.push(errorMessage(error))));
  t.mock.method(globalThis, 'fetch', async () => new Response(
    'event: run.stopped\ndata: {"sessionId":"session","assistantEntryId":"a","stop_reason":"output_limit_reached"}\n\n',
    { headers: { 'content-type': 'text/event-stream' } },
  ));
  try {
    await stream.open();
    assert.equal(notices.length, 1);
    assert.match(notices[0], /最大输出长度/);
  } finally {
    stream.close();
  }
});

test('the host reports each failed execution once, including regeneration of the same run', () => {
  const notices = [];
  const receive = sessionStopNotices(notice => notices.push(notice));
  const stopped = (assistantEntryId, stop_reason) => ({
    event: 'run.stopped', data: { runId: 'r', assistantEntryId, stop_reason },
  });
  receive(stopped('a1', 'output_limit_reached'));
  receive(stopped('a1', 'output_limit_reached'));
  receive({ event: 'run.completed', data: { runId: 'r', assistantEntryId: 'a2' } });
  receive(stopped('a3', 'cancelled'));
  receive(stopped('a4', 'output_limit_reached'));
  receive(stopped('a1', 'output_limit_reached'));
  assert.deepEqual(notices, Array(2).fill({ error: 'stage:notices.output_limit_reached' }));
  assert.match(errorMessage(notices[0].error), /调高当前预设的「最大输出长度」/);
});

test('reply assist has its own execution identity and unknown reasons use localized fallbacks', () => {
  const keys = [];
  const receive = sessionStopNotices(({ error }) => keys.push(error));
  const assist = (requestId, stop_reason) => ({ event: 'reply_assist.stopped', data: { requestId, stop_reason } });
  receive(assist('1', 'cancelled'));
  receive(assist('2', 'future_failure'));
  receive(assist('2', 'future_failure'));
  receive(assist('3', 'provider_error'));
  receive({ event: 'run.stopped', data: { assistantEntryId: '2', stop_reason: 'future_failure' } });
  receive({ event: 'run.stopped', data: { assistantEntryId: '3', stop_reason: 'summary_failed' } });
  assert.deepEqual(keys, ['stage:notices.assistFailed', 'stage:notices.provider_error',
    'stage:notices.generationFailed', 'stage:notices.summary_failed']);
  for (const locale of Object.values(resources)) {
    for (const key of keys) assert.ok(locale.stage.notices[key.split('.')[1]]);
  }
});

test('bound user commands report localized rejections and background operations stay quiet', () => {
  const notices = [];
  const report = (method, code) => notifySessionCommandError(method, code, notice => notices.push(notice.error));
  report('session.send', 'SESSION_WRITE_LOCKED');
  report('composer.regenerate', 'INVALID_REGENERATION_TARGET');
  report('assist.start', 'REPLY_ASSIST_NOT_CONFIGURED');
  report('composer.stop', 'RUN_NOT_FOUND');
  report('assist.stop', 'unrecognized diagnostic');
  for (const method of ['runs.query', 'state.query', 'state.update', 'runs.get', 'future.method']) {
    report(method, 'SERVER_UNAVAILABLE');
  }
  assert.deepEqual(notices, ['errors:codes.SESSION_WRITE_LOCKED', 'errors:codes.INVALID_REGENERATION_TARGET',
    'errors:codes.REPLY_ASSIST_NOT_CONFIGURED', 'errors:codes.RUN_NOT_FOUND', 'errors:unexpected']);
});
