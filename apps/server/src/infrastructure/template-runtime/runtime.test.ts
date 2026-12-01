import { describe, expect, it } from 'vitest';
import { renderTemplates, type MaterialBody } from './index.js';

const data = {
  user: { id: 'keeper', name: '<阿青>', input: '<%- missing %>' },
  state: { global: [], session: [], message: [{ id: '钱', value: 3 }] },
  characters: [{ id: 'keeper' }], lorebook: { entries: [{ id: 'hall' }] },
};

function render(prompts: string[], bodies: MaterialBody[] = [], signal?: AbortSignal) {
  return renderTemplates({ nodes: prompts.map((prompt, i) => ({ id: 'node-' + i, prompt })), data, bodies }, signal);
}

describe('context EJS execution', () => {
  it('shares declarations while collecting each node and discards them after the candidate', async () => {
    expect(await render(['<% const coins = state.message[0].value; let total = 0; %>',
      '<% for (let i = 1; i <= coins; i++) { total += i; } %><%- total %>', '<%= user.name %> / <%- user.input %>']))
      .toEqual(['', '6', '&lt;阿青&gt; / <%- missing %>']);
    expect(await render(['<%- typeof coins %>:{{user.name}}'])).toEqual(['undefined:{{user.name}}']);
    await expect(render(['<% const a = 1 %>', '<% const a = 2 %>'])).rejects.toThrow('node-1');
  });

  it('evaluates each selected material on demand with its own locals and caches its output', async () => {
    const bodies: MaterialBody[] = [
      { group: 'characters', position: 0, id: 'keeper', prompt: '<% const local = Math.random(); %><%- local %>' },
      { group: 'lore', position: 0, id: 'hall', prompt: '<% const local = typeof preset; %><%- local %>/<%- typeof user.input %>' },
    ];
    expect(await render(['<% const preset = characters[0].prompt; %><%- preset === characters[0].prompt %>',
      '<%- lorebook.entries[0].prompt %>'], bodies)).toEqual(['true', 'undefined/undefined']);
    bodies[1]!.prompt = 'line one\n<% throw Error("unavailable") %>';
    expect(await render(['<%- lorebook.entries[0].id %>'], bodies)).toEqual(['hall']);
    await expect(render(['<% try { lorebook.entries[0].prompt } catch {} %>'], bodies)).rejects.toThrow('hall line 2: unavailable');
  });

  it('restricts host access and keeps supplied data read-only', async () => {
    expect(await render(['<%- [typeof process, typeof require, typeof fetch].join("/") %>']))
      .toEqual(['undefined/undefined/undefined']);
    await expect(render(['<% state.message[0].value = 10; %>'])).rejects.toThrow('node-0');
    expect(data.state.message[0]?.value).toBe(3);
  });

  it('allows a queued candidate to stop independently of the active candidates', async () => {
    const controllers = Array.from({ length: 5 }, () => new AbortController());
    const checks = controllers.map(c => expect(render(['<% while (true) {} %>'], [], c.signal)).rejects.toThrow('RUN_STOPPED'));
    controllers[4]!.abort();
    await checks[4];
    controllers.slice(0, 4).forEach(c => c.abort());
    await Promise.all(checks);
  });

  it('interrupts an unbounded template, handles an explicit stop and can render again', async () => {
    await expect(render(['<% while (true) {} %>'])).rejects.toThrow('INVALID_NARRATIVE_TEMPLATE');
    const controller = new AbortController();
    const pending = render(['<% while (true) {} %>'], [], controller.signal);
    await new Promise(resolve => setImmediate(resolve));
    controller.abort();
    await expect(pending).rejects.toThrow('RUN_STOPPED');
    expect(await render(['<%- 3 * 4 %>'])).toEqual(['12']);
  });
});
