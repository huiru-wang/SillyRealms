import { describe, expect, it, vi } from 'vitest';
import { bindTool, type SRToolDefinition } from './tools.js';

type Context = { value: string };
function definition(): SRToolDefinition<object, number[], Context> {
  return {
    name: 'count',
    label: 'Count',
    description: 'Count characters',
    parameters: { type: 'object' },
    errorDetails: () => [],
    async execute(id, _, signal, update, ctx) {
      signal?.throwIfAborted();
      update?.({ content: [], details: [0] });
      return { content: [{ type: 'text', text: id }], details: [ctx.value.length] };
    },
    validateResult(result) {
      if (result.details.length !== 1) throw Error('bad count');
    },
    display: (result) => ({ label: 'Count', summary: String(result.details[0]) }),
  };
}

describe('bindTool', () => {
  it('passes the local context, signal and update callback without publishing them in the declaration', async () => {
    const ctx = { value: 'private' };
    const def = definition(),
      execute = vi.spyOn(def, 'execute'),
      tool = bindTool(def, ctx);
    const signal = new AbortController().signal,
      update = vi.fn();
    const result = await tool.execute('call', {}, signal, update);
    expect(execute).toHaveBeenCalledWith('call', {}, signal, update, ctx);
    expect(update).toHaveBeenCalledWith({ content: [], details: [0] });
    expect(result).toEqual({ content: [{ type: 'text', text: 'call' }], details: [7] });
    expect(Object.keys(tool)).not.toContain('authorize');
    expect(JSON.stringify(tool)).not.toContain('private');
  });

  it('ignores unrelated properties and stops cancelled invocations before execution', async () => {
    const def = definition(),
      execute = vi.spyOn(def, 'execute');
    const extra = { ...def, authorize: vi.fn(() => false) };
    expect(await bindTool(extra, { value: 'one' }).execute('call', {})).toMatchObject({ details: [3] });
    expect(extra.authorize).not.toHaveBeenCalled();
    execute.mockClear();
    const tool = bindTool(def, { value: '' });
    expect(await tool.execute('call', {}, AbortSignal.abort())).toMatchObject({ isError: true, details: [] });
    expect(execute).not.toHaveBeenCalled();
  });

  it('sanitizes exceptions and rejects malformed or non-JSON results without invoking getters', async () => {
    const def = definition(),
      tool = bindTool(def, { value: '' });
    const getter = vi.fn(() => [1]);
    for (const execute of [
      async () => {
        throw Error('private');
      },
      async () => ({ content: [], details: [] }),
      async () => ({ content: [], details: [NaN] }),
      async () => ({
        content: [],
        get details() {
          return getter();
        },
      }),
    ]) {
      def.execute = execute;
      expect(await tool.execute('call', {})).toEqual({
        isError: true,
        details: [],
        content: [{ type: 'text', text: 'Tool execution failed.' }],
      });
    }
    expect(getter).not.toHaveBeenCalled();
  });
});
