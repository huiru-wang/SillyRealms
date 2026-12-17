import type {WireEvent} from '../../../../packages/sr-sdk/src/stage-contract.ts';

/** Parse a named SSE independently of fetch chunk boundaries. Comments are transport heartbeats. */
export async function readEvents(body: ReadableStream<Uint8Array>, receive: (event: WireEvent) => void) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let name = '',
    data: string[] = [],
    fragments: string[] = [];
  let skipLF = false;
  function line(text: string) {
    if (!text) {
      if (name && data.length) receive({ event: name, data: JSON.parse(data.join('\n')) });
      name = '';
      data = [];
      return;
    }
    const colon = text.indexOf(':');
    if (colon < 1) return;
    const field = text.slice(0, colon);
    const value = text.slice(colon + 1).replace(/^ /, '');
    if (field === 'event') name = value;
    if (field === 'data') data.push(value);
  }
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      const chunk = decoder.decode(next.value, { stream: true });
      if (!chunk) continue;
      let start: number = skipLF && chunk.startsWith('\n') ? 1 : 0;
      skipLF = false;
      for (let i = start; i < chunk.length; i++) {
        const ch = chunk[i];
        if (ch !== '\n' && ch !== '\r') continue;
        fragments.push(chunk.slice(start, i));
        line(fragments.join(''));
        fragments = [];
        if (ch === '\r') {
          if (chunk[i + 1] === '\n') i++;
          else skipLF = i + 1 === chunk.length;
        }
        start = i + 1;
      }
      if (start < chunk.length) fragments.push(chunk.slice(start));
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
