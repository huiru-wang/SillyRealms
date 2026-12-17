import { expect, it, vi } from 'vitest';
import { createModels, fauxProvider, fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai';
import { complete, createAgent, emptyUsage } from './index.js';

function direct() {
  const provider = fauxProvider(),
    models = createModels();
  models.setProvider(provider.provider);
  const agent = createAgent(models, provider.getModel(), async () => 'test');
  const onDelta = vi.fn();
  const literal = '<%- secret %>';
  const messages = [
    { role: 'system', content: 'start' },
    { role: 'user', content: literal },
    { role: 'assistant', content: 'old reply' },
    { role: 'user', content: 'next' },
  ] as const;
  return { provider, agent, messages, onDelta, stats: { usage: emptyUsage() }, signal: new AbortController().signal };
}

it('sends the supplied transcript directly and counts the one streamed response', async () => {
  const request = direct();
  const prompt = vi.spyOn(request.agent, 'prompt');
  let captured: unknown;
  request.provider.setResponses([
    (ctx) => {
      captured = ctx.messages.map((m) => ({
        role: m.role,
        content:
          typeof m.content === 'string'
            ? m.content
            : m.content.map((part) => ('text' in part ? part.text : '')).join(''),
      }));
      return fauxAssistantMessage('answer');
    },
  ]);
  const response = await complete(request);
  expect(response.text).toBe('answer');
  expect(response.usage.totalTokens).toBeGreaterThan(0);
  expect(request.onDelta.mock.calls.map(([s]) => s).join('')).toBe('answer');
  expect(captured).toEqual(request.messages);
  expect(prompt).not.toHaveBeenCalled();
  expect(request.provider.state.callCount).toBe(1);
});

it('never enters a tool loop, even with a tool-using model response', async () => {
  const request = direct();
  request.provider.setResponses([fauxAssistantMessage(fauxToolCall('unknown', {}), { stopReason: 'toolUse' })]);
  await expect(complete(request)).rejects.toMatchObject({ code: 'MODEL_OUTPUT_INVALID' });
  expect(request.provider.state.callCount).toBe(1);
});

it('stops before making a cancelled request', async () => {
  const request = direct();
  await expect(complete({ ...request, signal: AbortSignal.abort() })).rejects.toThrow();
  expect(request.provider.state.callCount).toBe(0);
});

it('rejects a system message that the selected adapter would move to the beginning', async () => {
  const request = direct();
  await expect(complete({ ...request, messages: [request.messages[1], request.messages[0]] })).rejects.toMatchObject({
    code: 'MODEL_CAPABILITY_UNSUPPORTED',
  });
  expect(request.provider.state.callCount).toBe(0);
});

it('reports direct context overflow and its usage without summary or automatic retry', async () => {
  const request = direct();
  request.provider.setResponses([
    fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'context_length_exceeded' }),
  ]);
  await expect(complete(request)).rejects.toMatchObject({ code: 'PROVIDER_CONTEXT_WINDOW_EXCEEDED' });
  expect(request.provider.state.callCount).toBe(1);
  expect(request.stats.usage.totalTokens).toBeGreaterThan(0);
});

it('sends active cancellation to the direct provider without retrying', async () => {
  const request = direct();
  const abort = new AbortController();
  let aborted = false;
  request.provider.setResponses([
    async (_context, options) => {
      await new Promise<void>((resolve) => {
        options?.signal?.addEventListener(
          'abort',
          () => {
            aborted = true;
            resolve();
          },
          { once: true },
        );
        abort.abort();
      });
      return fauxAssistantMessage('late');
    },
  ]);
  await expect(complete({ ...request, signal: abort.signal })).rejects.toMatchObject({ name: 'AbortError' });
  expect(aborted).toBe(true);
  expect(request.onDelta).not.toHaveBeenCalled();
  expect(request.provider.state.callCount).toBe(1);
});
