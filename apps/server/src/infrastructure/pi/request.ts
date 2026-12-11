import type { Api, AssistantMessage, AssistantMessageEvent, Context, Model, SimpleStreamOptions } from '@earendil-works/pi-ai';
import { AppError, type ErrorCode } from '../../platform/errors.js';
import type { ModelEvent, ModelFinishReason, ModelOptions, ModelStopReason } from '../model/client.js';
import { emitModelDiagnostic } from '../model/diagnostics.js';
import { resolveRequestOptions } from './request-options.js';
import { PiContent } from './stream-content.js';
import { hasInputUsageReport, normalizeUsage } from './usage.js';

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : undefined;
}

/** Classify structured codes only. Neither arbitrary provider prose nor credentials leave this boundary. */
export function providerErrorCode(error: unknown, depth = 0): ErrorCode {
  if (error instanceof AppError) return error.code;
  if (depth > 3) return 'PROVIDER_ERROR';
  const value = record(error);
  if (!value) return 'PROVIDER_ERROR';
  const nested = record(value.error);
  const candidates = [value.code, value.type, nested?.code, nested?.type, value.errorMessage];
  if (candidates.some(code => code === 'PROVIDER_CONTEXT_WINDOW_EXCEEDED'
    || code === 'context_length_exceeded' || code === 'context_window_exceeded')) {
    return 'PROVIDER_CONTEXT_WINDOW_EXCEEDED';
  }
  if (nested && providerErrorCode(nested, depth + 1) === 'PROVIDER_CONTEXT_WINDOW_EXCEEDED') {
    return 'PROVIDER_CONTEXT_WINDOW_EXCEEDED';
  }
  // Pi keeps some structured HTTP bodies in errorMessage as "400: {json}".
  if (typeof value.errorMessage === 'string') {
    const body = value.errorMessage.replace(/^[45]\d{2}:?\s+(?=\{)/u, '');
    try {
      if (providerErrorCode(JSON.parse(body), depth + 1) === 'PROVIDER_CONTEXT_WINDOW_EXCEEDED') {
        return 'PROVIDER_CONTEXT_WINDOW_EXCEEDED';
      }
    } catch { /* Never pass through untrusted error text. */ }
  }
  return 'PROVIDER_ERROR';
}

function modelStopReason(error: unknown): ModelStopReason {
  switch (providerErrorCode(error)) {
    case 'RUN_STOPPED': return 'aborted';
    case 'PROVIDER_CONTEXT_WINDOW_EXCEEDED': return 'context_window_exceeded';
    case 'MODEL_OUTPUT_INVALID': return 'invalid_output';
    case 'MODEL_OUTPUT_INCOMPLETE': return 'incomplete_output';
    default: return 'provider_error';
  }
}

function finishReason(reason: string): ModelFinishReason | undefined {
  if (reason === 'toolUse') return 'tool_calls';
  return reason === 'stop' || reason === 'length' || reason === 'deferred' ? reason : undefined;
}

// One provider invocation, with the same public output and usage semantics for both drivers.
export class PiRequest {
  private readonly content = new PiContent();
  private reported = false;
  private providerFailure?: ModelStopReason;
  private observing = true;
  readonly streamOptions: SimpleStreamOptions;

  constructor(readonly model: Model<Api>, readonly context: Context, private readonly options: ModelOptions) {
    const { sdkOptions, diagnostics } = resolveRequestOptions(model, options);
    if (!options.signal.aborted) {
      for (const diagnostic of diagnostics) emitModelDiagnostic(options, diagnostic);
    }
    this.streamOptions = {
      ...sdkOptions, apiKey: options.apiKey, signal: options.signal, maxRetries: 0,
      onPayload: payload => {
        if (this.observing && !options.signal.aborted) {
          emitModelDiagnostic(options, { type: 'request', source: 'provider_payload', data: payload });
        }
      },
      onProviderStreamEvent: raw => {
        this.reported ||= hasInputUsageReport(raw);
        if (providerErrorCode(raw) === 'PROVIDER_CONTEXT_WINDOW_EXCEEDED') this.providerFailure = 'context_window_exceeded';
      },
    };
  }

  close() { this.observing = false; }

  incomplete(): ModelEvent {
    emitModelDiagnostic(this.options, { type: 'response', source: 'adapter_error', data: { reason: 'incomplete_output' } });
    return { type: 'error', snapshot: this.content.snapshot(), stopReason: 'incomplete_output', usage: null };
  }

  failure(error: unknown, attempted: boolean): Extract<ModelEvent, { type: 'error' }> {
    const reason = this.options.signal.aborted ? 'aborted' : this.providerFailure ?? modelStopReason(error);
    if (attempted) emitModelDiagnostic(this.options, { type: 'response', source: 'adapter_error', data: { reason, error } });
    return { type: 'error', snapshot: this.content.snapshot(), stopReason: reason, usage: null };
  }

  accept(event: AssistantMessageEvent): ModelEvent | undefined {
    if (event.type === 'done') return this.finish(event.message);
    if (event.type === 'error') return this.finish(event.error, event.reason);
    const delta = this.content.accept(event);
    if (delta) return { type: 'delta', delta };
  }

  finish(message: AssistantMessage, errorReason?: 'error' | 'aborted'): Extract<ModelEvent, { type: 'done' | 'error' }> {
    emitModelDiagnostic(this.options, { type: 'response', source: errorReason ? 'sdk_error' : 'sdk_message', data: message });
    const snapshot = this.content.finish(message, errorReason !== undefined);
    const usage = normalizeUsage(message.usage, this.reported);
    if (errorReason) {
      return { type: 'error', snapshot, usage,
        stopReason: errorReason === 'aborted' ? 'aborted' : this.providerFailure ?? modelStopReason(message) };
    }
    const reason = finishReason(message.stopReason);
    if (!reason || this.content.invalidArguments) {
      return { type: 'error', snapshot, usage, stopReason: message.stopReason === 'aborted' ? 'aborted' : 'invalid_output' };
    }
    return { type: 'done', snapshot, usage, finishReason: reason };
  }
}
