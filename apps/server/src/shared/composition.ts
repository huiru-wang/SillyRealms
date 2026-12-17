export type MessageSource = 'system' | 'input' | 'history' | 'summary' | 'material';

/** UTF-8 content bytes plus conventional framing, independent of billed tokens. */
export function measureContext(rows: Iterable<{ source: MessageSource; content: unknown }>) {
  const bytes = { systemBytes: 0, historyBytes: 0, summaryBytes: 0 };
  for (const { source, content } of rows) {
    const size = Buffer.byteLength(typeof content === 'string' ? content : JSON.stringify(content));
    if (source === 'summary') bytes.summaryBytes += size + 16;
    else if (source === 'history') bytes.historyBytes += size + 16;
    else if (source === 'input') {
      bytes.historyBytes += size;
      bytes.systemBytes += 16;
    } else bytes.systemBytes += size + 16;
  }
  return bytes;
}
