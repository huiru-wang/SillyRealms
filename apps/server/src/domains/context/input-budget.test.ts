import { expect, it } from 'vitest';
import { fauxProvider } from '@earendil-works/pi-ai';
import { createInputMeter, requestBudget, selectCompaction } from './input-budget.js';

it('reserves output, bounds input, and counts multibyte text and actual tool declarations', () => {
  const model = { ...fauxProvider().getModel(), contextWindow: 1024, maxTokens: 400 };
  expect(requestBudget(model, { maxContextTokens: 2000, maxOutputTokens: 600 })).toEqual({ input: 624, output: 400 });
  expect(requestBudget(model, { maxContextTokens: 120, maxOutputTokens: 600 }, { maxOutputTokens: 200 })).toEqual({
    input: 120,
    output: 200,
  });
  const meter = createInputMeter();
  expect(meter.size({ role: 'user', content: '输入'.repeat(100), timestamp: 1 })).toBeGreaterThan(
    meter.size({ role: 'user', content: 'hi'.repeat(100), timestamp: 1 }),
  );
  expect(meter.declarations([])).toBe(0);
});

it('bounds the serialized summary request including escaped payloads and indivisible groups', () => {
  const meter = createInputMeter();
  const units = Array.from({ length: 4 }, (_, i) => ({
    firstId: String(i),
    lastId: String(i),
    messages: [{ role: 'user' as const, timestamp: i, content: '"'.repeat(600) }],
  }));
  const request = {
    units,
    unitTokens: meter.estimate(units.flatMap((unit) => unit.messages)),
    room: 600,
    contextWindow: 530,
    output: 300,
    meter,
    prompt: 'summarize',
    previousSummary: 'prior',
  };
  const cut = selectCompaction(request)!;
  expect(cut.count).toBe(1);
  expect(cut.maxTokens + meter.estimate(cut.messages)).toBeLessThanOrEqual(request.contextWindow);
  expect(selectCompaction({ ...request, contextWindow: 220 })).toBeNull();
});

it('uses the English rolling summary instructions only when the preset supplies no prompt', () => {
  const meter = createInputMeter();
  const messages = [{ role: 'user' as const, timestamp: 0, content: 'Continue' }];
  const request = {
    meter,
    units: [{ firstId: 'a', lastId: 'a', messages }],
    unitTokens: meter.estimate(messages),
    room: 1000,
    contextWindow: 2048,
    output: 300,
    previousSummary: 'Earlier',
  };
  const system = selectCompaction(request)!.messages[0];
  expect(system).toMatchObject({ role: 'system', content: expect.stringContaining('previousSummary') });
  expect(selectCompaction({ ...request, prompt: '  ' })!.messages[0]).toEqual(system);
  expect(selectCompaction({ ...request, prompt: '用户提示词' })!.messages[0]).toMatchObject({ content: '用户提示词' });
});
