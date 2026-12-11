import { createAssistantMessageEventStream, type AssistantMessage, type Model } from '@earendil-works/pi-ai';
import { createPiModels } from '../binding.js';

const model: Model<'openai-completions'> = {
  api: 'openai-completions', id: 'story', provider: 'test', name: 'Story', baseUrl: 'https://example.invalid',
  reasoning: false, input: ['text'], contextWindow: 64000, maxTokens: 8192,
  compat: { supportsMidConvoSystemMessages: true }, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
const message = (text: string): AssistantMessage => ({
  role: 'assistant', api: model.api, provider: model.provider, model: model.id, timestamp: Date.now(),
  content: [{ type: 'text', text }], stopReason: 'stop',
  usage: { input: 7, output: 3, totalTokens: 10, cacheWrite: 0, cacheRead: 0, cost: { ...model.cost, total: 0 } },
});

type Output = { text(value: string): void; finish(value: string): void; requestTool(): void };
export function createScriptedProvider() {
  const calls: { messages: [string, unknown][]; maxTokens?: number; maxRetries?: number; apiKey?: string }[] = [];
  const scripts: ((output: Output) => void)[] = [];
  const models = createPiModels({
    getProviders: () => [], getAllModels: () => [model], getModel: () => model,
    streamSimple(_selected, context, options) {
      calls.push({ messages: context.messages.map(m => [m.role, structuredClone(m.content)]),
        maxTokens: options?.maxTokens, apiKey: options?.apiKey, maxRetries: options?.maxRetries });
      const script = scripts.shift();
      if (!script) throw new Error('Unexpected provider call');
      const stream = createAssistantMessageEventStream();
      stream.push({ type: 'start', partial: message('') });
      script({
        text(value) { stream.push({ type: 'text_delta', contentIndex: 0, delta: value, partial: message(value) }); },
        finish(value) {
          void options?.onProviderStreamEvent?.({ usage: { prompt_tokens: 7 } }, model);
          stream.push({ type: 'done', reason: 'stop', message: message(value) });
        },
        requestTool() {
          stream.push({ type: 'done', reason: 'toolUse', message: { ...message(''), stopReason: 'toolUse',
            content: [{ type: 'toolCall', id: 't', name: 'lookup', arguments: {} }] } });
        },
      });
      return stream;
    },
  });
  return { models, calls, next(script: (output: Output) => void) { scripts.push(script); } };
}
