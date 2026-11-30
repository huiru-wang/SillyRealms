import { describe, expect, it } from 'vitest';
import { parseContextReference } from '@sillyrealms/sdk/context-reference';
import { createContextReader } from './context-variable.js';

describe('context collection order and template subscripts', () => {
  it.each(['', '旧事摘要'])('keeps an adopted summary in the collection and excludes it from every indexed read', summary => {
    const read = createContextReader({ summary, history: [] });
    expect(read(parseContextReference('context.messages'), true)).toEqual({ type: 'messages', history: [], summary });
    for (const path of ['context.messages[0]', 'context.messages.user[0].role', 'context.messages.assistant[1].content']) {
      expect(read(parseContextReference(path), false)).toEqual({ type: 'text', value: '', summaryBytes: 0 });
    }
    expect(read(parseContextReference('context.messages.user'), false)).toEqual({ type: 'text', value: '[]', summaryBytes: 0 });
  });

  it('uses only retained turns for recent indices and preserves chronological role collections', () => {
    const history = ['older', 'newer'].map((text, i) => ({ id: text, role: 'assistant' as const, text, timestamp: i }));
    const read = createContextReader({ summary: 'recap', history });
    expect(read(parseContextReference('context.messages.assistant'), true)).toMatchObject({ history, summary: '' });
    const index = parseContextReference('context.messages.assistant[1].content');
    expect(read(index, false)).toMatchObject({ value: 'older' });
    const narrowed = createContextReader({ summary: 'new recap', history: history.slice(1) });
    expect(narrowed(index, false)).toMatchObject({ value: '' });
    expect(narrowed(parseContextReference('context.messages[0].content'), true)).toMatchObject({ value: 'newer' });
  });
});
