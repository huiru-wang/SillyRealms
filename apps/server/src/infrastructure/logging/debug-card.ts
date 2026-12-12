const cards: DebugCard[] = [];

export function debugEnabled() {
  return process.env.SERVER_DEBUG === 'true' || process.argv.slice(2).includes('--debug');
}

function print(text: string) {
  try { console.info(text); }
  catch { /* A broken debug sink must not interrupt a model call or stall the queue. */ }
}

export class DebugCard {
  private readonly started = Date.now();
  private readonly pending: string[] = [];
  private closed = false;
  private requests = 0;

  protected constructor(title: string, fields: string) {
    cards.push(this);
    const time = new Date(this.started);
    const clock = time.toTimeString().slice(0, 8) + '.' + String(time.getMilliseconds()).padStart(3, '0');
    this.write(`╭─ ${title} · ${clock}\n│ ${fields}`);
  }

  protected write(text: string) {
    if (this.closed) return;
    if (cards[0] === this) print(text);
    else this.pending.push(text);
  }

  protected modelRequest(model: {provider: string; id: string}, messages: readonly unknown[], phase: string, options: string) {
    const header = `│\n│ [model request] #${++this.requests}${phase}  model=${model.provider}/${model.id}${options}\n│ messages[${messages.length}]`;
    try {
      const rows = messages.map(message => '│ ' + JSON.stringify(message));
      this.write(header + '\n│ [\n' + rows.join(',\n') + '\n│ ]\n│');
    } catch { this.write(header + '\n│ [messages could not be serialized]'); }
  }

  protected close() {
    if (this.closed) return;
    this.write(`╰─ ${Date.now() - this.started}ms`);
    this.closed = true;
    while (cards[0]?.closed) {
      cards.shift();
      const next = cards[0];
      if (next?.pending.length) {
        print(next.pending.join('\n'));
        next.pending.length = 0;
      }
    }
  }
}
