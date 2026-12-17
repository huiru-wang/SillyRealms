import { expect, it, vi } from 'vitest';
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import { createAgent } from './index.js';
import { execute } from './execute.js';
import { AgentRegistry } from './definitions.js';
import { emptyUsage } from './usage.js';

it('executes a tool continuation with only an in-memory model, definition and tool', async () => {
  const registry = new AgentRegistry(),
    models = createModels(),
    provider = fauxProvider();
  models.setProvider(provider.provider);
  const release = registry.register({
    id: 'notes',
    name: 'Read notes',
    nodes: [{ id: 'task', type: 'input' }],
    tools: ['lookup'],
    contextProviders: [],
    contextStrategy: { strategy: 'sliding_window', maxContextTokens: 4000, maxOutputTokens: 300 },
  });
  const lookup = vi.fn(async () => ({ content: [{ type: 'text' as const, text: 'North' }], details: 'direction' }));
  const detach = registry.registerTool<object, string, object>(
    {
      name: 'lookup',
      label: 'Note',
      description: 'Read the direction',
      parameters: { type: 'object', properties: {} },
      execute: lookup,
      errorDetails: () => '',
      validateResult: (result) => expect(result.details).toBe('direction'),
      display: () => ({ label: 'Note', summary: 'Read' }),
    },
    () => ({}),
  );
  const definition = registry.require('notes');
  const agent = createAgent(models, provider.getModel(), async () => 'test');
  agent.state.tools = registry.bindTools(definition, {});
  let continuation = '';
  provider.setResponses([
    fauxAssistantMessage(fauxToolCall('lookup', {}), { stopReason: 'toolUse' }),
    (ctx) => {
      continuation = JSON.stringify(ctx.messages);
      return fauxAssistantMessage('Go north.');
    },
  ]);
  const message: AgentMessage = { role: 'user', content: 'Where?', timestamp: 1 };
  const result = await execute({
    agent,
    messages: [message],
    entries: new Map([[message, 'input']]),
    userEntryId: 'input',
    sources: new Map([[message, 'input']]),
    modelConfigId: 'test',
    signal: new AbortController().signal,
    stats: { usage: emptyUsage() },
    policy: definition.contextStrategy,
  });
  expect(result.text).toBe('Go north.');
  expect(result.usage.complete).toBe(true);
  expect(result.usage.totalTokens).toBeGreaterThan(0);
  expect(lookup).toHaveBeenCalledOnce();
  expect(provider.state.callCount).toBe(2);
  expect(continuation).toContain('North');
  detach();
  expect(registry.bindTools(definition, {})).toEqual([]);
  release();
  expect(() => registry.require('notes')).toThrow();
});
