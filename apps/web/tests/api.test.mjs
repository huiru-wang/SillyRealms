import assert from 'node:assert/strict';
import {test} from 'node:test';
import {api} from '../src/api.ts';

test('api preserves explicit content types and lets fetch encode multipart uploads', async t => {
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    const request = new Request(new URL(path, 'http://localhost'), init);
    return Response.json({
      success: true, errorCode: null, errorMessage: '', data: request.headers.get('content-type'),
    });
  });

  const probe = {method: 'POST', body: JSON.stringify({voiceId: 'test-voice'})};
  const path = 'v1/api-model-configs/saved/test';
  assert.equal(await api(path, {...probe, headers: {'Content-Type': 'application/json'}}), 'application/json');
  assert.equal(await api(path, probe), 'application/json');
  assert.equal(await api(path, {method: 'POST'}), null);

  const form = new FormData();
  form.append('file', new Blob(['test']), 'test.zip');
  assert.match(await api('v1/plugins/install', {method: 'POST', body: form}), /^multipart\/form-data; boundary=.+/);
});
