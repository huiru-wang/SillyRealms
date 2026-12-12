import { AsyncLocalStorage } from 'node:async_hooks';
import type { AppEvent } from '../../shared/events.js';

type ModelId = { provider: string; id: string };
const scope = new AsyncLocalStorage<TurnLog>();
const cards: TurnLog[] = [];
const headerFields = new Set(['sessionId', 'runId', 'timestamp', 'provider', 'model']);

export class TurnLog {
  private readonly started = Date.now();
  private readonly pending: string[] = [];
  private closed = false;
  private summarizing = false;
  private requests = 0;

  static open(runId: string, sessionId: string, presetId: string, model?: ModelId) {
    if (process.env.SERVER_DEBUG !== 'true' && !process.argv.slice(2).includes('--debug')) return;
    return new TurnLog(runId, sessionId, presetId, model);
  }

  private constructor(runId: string, sessionId: string, presetId: string, model?: ModelId) {
    cards.push(this);
    const time = new Date(this.started);
    const clock = time.toTimeString().slice(0, 8) + '.' + String(time.getMilliseconds()).padStart(3, '0');
    const modelField = model ? '  model=' + model.provider + '/' + model.id : '';
    this.write(`╭─ turn ${runId} · ${clock}\n│ session=${sessionId}  preset=${presetId}${modelField}`);
  }

  run<T>(work: () => T) { return scope.run(this, work); }
  static current() { return scope.getStore(); }

  private write(text: string) {
    if (this.closed) return;
    if (cards[0] === this) console.info(text);
    else this.pending.push(text);
  }

  request(model: ModelId, messages: readonly unknown[], maxTokens?: number) {
    const phase = this.summarizing ? '  summary' : '';
    const limit = maxTokens === undefined ? '' : '  maxTokens=' + maxTokens;
    const header = `│\n│ [model request] #${++this.requests}${phase}  model=${model.provider}/${model.id}${limit}\n│ messages[${messages.length}]`;
    // Provider extensions can contain non-JSON values. Logging must not prevent the call.
    let rows: string[];
    try { rows = messages.map(message => '│ ' + JSON.stringify(message)); }
    catch { this.write(header + '\n│ [messages could not be serialized]'); return; }
    this.write(header + '\n│ [\n' + rows.join(',\n') + '\n│ ]\n│');
  }

  event({ event, data }: AppEvent) {
    if (event === 'run.delta') return;
    if (event === 'run.summarizing') this.summarizing = true;
    if (event === 'run.summarized') this.summarizing = false;
    const fields = Object.entries(data).filter(([key]) => !headerFields.has(key))
      .map(([key, value]) => key + '=' + JSON.stringify(value));
    this.write([`│ [${event}]`, ...fields].join('  '));
    if (event === 'run.completed' || event === 'run.stopped') this.close();
  }

  settlementError(code: string) {
    this.write('│ [settlement.error]  code=' + code);
    this.close();
  }

  private close() {
    this.write(`╰─ ${Date.now() - this.started}ms`);
    this.closed = true;
    // Keep a single live card on stdout. Subsequent cards may finish out of order.
    while (cards[0]?.closed) {
      cards.shift();
      const next = cards[0];
      if (next?.pending.length) {
        console.info(next.pending.join('\n'));
        next.pending.length = 0;
      }
    }
  }
}
