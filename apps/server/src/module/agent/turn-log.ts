import { AsyncLocalStorage } from 'node:async_hooks';
import { DebugCard, debugEnabled } from '../../infrastructure/logging/debug-card.js';
import type { AppEvent } from '../../shared/events.js';

type ModelId = { provider: string; id: string };
const scope = new AsyncLocalStorage<TurnLog>();
const headerFields = new Set(['sessionId', 'runId', 'timestamp', 'provider', 'model']);

export class TurnLog extends DebugCard {
  private summarizing = false;

  static open(runId: string, sessionId: string, agentId: string, model?: ModelId) {
    if (!debugEnabled()) return;
    return new TurnLog(runId, sessionId, agentId, model);
  }

  private constructor(runId: string, sessionId: string, agentId: string, model?: ModelId) {
    const modelField = model ? '  model=' + model.provider + '/' + model.id : '';
    super(`turn ${runId}`, `session=${sessionId}  agent=${agentId}${modelField}`);
  }

  run<T>(work: () => T) { return scope.run(this, work); }
  static current() { return scope.getStore(); }

  request(model: ModelId, messages: readonly unknown[], maxTokens?: number) {
    const phase = this.summarizing ? '  summary' : '';
    const limit = maxTokens === undefined ? '' : '  maxTokens=' + maxTokens;
    this.modelRequest(model, messages, phase, limit);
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

  finish() {this.close();}

  settlementError(code: string) {
    this.write('│ [settlement.error]  code=' + code);
    this.close();
  }
}
