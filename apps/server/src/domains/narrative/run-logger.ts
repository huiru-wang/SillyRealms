const credentialKeys = new Set([
  'apikey', 'xapikey', 'authorization', 'proxyauthorization', 'cookie', 'setcookie',
  'credentialref', 'accesstoken', 'refreshtoken', 'apitoken', 'bearertoken', 'clientsecret', 'privatekey', 'password',
]);
const sensitive = (key: string) => credentialKeys.has(key.replace(/[-_]/g, '').toLowerCase());

/** Build plain data first: custom toJSON methods cannot bypass credential filtering. */
function logValue(value: unknown, secret: string, ancestors = new WeakSet<object>()): unknown {
  if (typeof value === 'string') {
    const text = secret ? value.replaceAll(secret, '[REDACTED]') : value;
    return text.length <= 180 ? text : text.slice(0, 180) + '…（共 ' + text.length + ' 字符）';
  }
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'function') return '[Function]';
  if (typeof value === 'symbol') return String(value);
  if (value === null || typeof value !== 'object') return value;
  if (ancestors.has(value)) return '[Circular]';
  ancestors.add(value);
  try {
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? '[Invalid Date]' : value.toISOString();
    if (Array.isArray(value)) {
      const items = value.slice(0, 16).map(item => logValue(item, secret, ancestors));
      if (value.length > 16) items.push('…（共 ' + value.length + ' 项）');
      return items;
    }
    const output: Record<string, unknown> = Object.create(null);
    const keys = new Set(Object.keys(value));
    if (value instanceof Error) {
      for (const key of ['name', 'message']) if (key in value) keys.add(key);
    }
    for (const key of keys) {
      if (sensitive(key)) { output[key] = '[REDACTED]'; continue; }
      try { output[key] = logValue((value as Record<string, unknown>)[key], secret, ancestors); }
      catch { output[key] = '[Unserializable]'; }
    }
    return output;
  } finally {
    ancestors.delete(value);
  }
}

function localTime(timestamp: number): string {
  let date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) date = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    + ` ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export type RunLogSink = (card: string) => void;
export type RunLogger = ReturnType<typeof createRunLogger>;

/** One buffer per request. Only the terminal write crosses the sink boundary. */
export function createRunLogger({ runId, sessionId }: { runId: string; sessionId: string },
  sink: RunLogSink = card => console.log(card)) {
  const start = Date.now();
  const rows: string[] = [];
  let rounds = 0, closed = false, secret = '';
  let pendingTool: string | undefined;
  function display(value: unknown): string {
    try {
      const item = logValue(value, secret);
      const line = typeof item === 'string' ? item : JSON.stringify(item) ?? '';
      return line.replace(/[\p{Cc}\u2028\u2029]/gu, char => {
        if (char === '\n') return '\\n';
        if (char === '\r') return '\\r';
        if (char === '\t') return '\\t';
        return '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0');
      });
    } catch { return '[Unserializable]'; }
  }
  return {
    protect(key: string) { secret = key.trim(); },
    event(name: string, ...values: unknown[]) {
      if (!closed) rows.push('│  ' + [name, ...values].filter(value => value !== undefined).map(display).join('  ·  '));
    },
    toolStart(name: string, args: unknown) {
      if (closed) return;
      pendingTool = display(name);
      rows.push('│  tool.call  ·  ' + pendingTool + '  ·  ' + display(args));
    },
    toolResult(name: string, result: unknown, failed: boolean) {
      if (closed) return;
      pendingTool = undefined;
      try {
        if (!failed && name === 'read_materials' && result && typeof result === 'object' &&
          'items' in result && Array.isArray(result.items)) {
          rows.push('│  tool.result  ·  ' + display(name));
          for (const item of result.items.slice(0, 16)) {
            rows.push('│    ' + [item.status, item.id, item.content].filter(v => v !== undefined).map(display).join('  ·  '));
          }
          if (result.items.length > 16) rows.push('│    …（共 ' + result.items.length + ' 项）');
        } else {
          rows.push('│  ' + (failed ? 'tool.error' : 'tool.result') + '  ·  ' + display(name) + '  ·  ' + display(result));
        }
      } catch { rows.push('│    [Unserializable]'); }
    },
    round() {
      if (!closed) rows.push('├─ 第 ' + (++rounds) + ' 轮 ────────────────────');
    },
    finish(name: string, ...values: unknown[]) {
      if (closed) return;
      closed = true;
      try {
        if (pendingTool !== undefined) rows.push('│  tool.interrupted  ·  ' + pendingTool);
        const footer = [name, rounds + ' 轮', Math.max(0, Date.now() - start) + ' ms', ...values]
          .filter(value => value !== undefined).map(display).join('  ·  ');
        const card = ['╭─ 叙事请求 ── ' + localTime(start),
          (name === 'request.rejected' ? '│  request ' : '│  run ') + display(runId) + '  ·  session ' + display(sessionId), ...rows, '╰─ ' + footer].join('\n');
        // The input may have been observed before the credential was resolved.
        void Promise.resolve(sink(secret ? card.replaceAll(secret, '[REDACTED]') : card)).catch(() => {});
      } catch { /* Logging cannot change settlement. */ }
      finally { rows.length = 0; secret = ''; }
    },
  };
}
