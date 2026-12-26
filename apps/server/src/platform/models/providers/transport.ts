import { Pool, ProxyAgent, WebSocket as ProxyWebSocket } from 'undici';
import type { AssistantMessage, Models, SimpleStreamOptions } from '@earendil-works/pi-ai';
import { AppError } from '../errors.js';

const fetchApis = new Set([
  'openai-completions', 'openai-responses', 'azure-openai-responses', 'openai-codex-responses',
  'anthropic-messages', 'mistral-conversations', 'pi-messages', 'openrouter-images',
  'mosi-images', 'minimax-cn-images', 'novelai-images',
  'openai-images', 'google-images', 'volcengine-images',
]);

export type ReadProxyUrl = () => string | null;
export function resolveModelProxy(useProxy: boolean, readUrl?: ReadProxyUrl) {
  const url = useProxy && readUrl?.();
  return url ? new ModelProxy(url) : undefined;
}

/** One logical model request keeps the address captured at admission. */
export class ModelProxy {
  failure: AppError | undefined;
  constructor(private readonly url: string) {}

  private dispatcher() {
    this.failure = undefined;
    const failed = () => { this.failure = new AppError('MODEL_PROXY_CONNECTION_FAILED'); };
    return new ProxyAgent({
      uri: this.url,
      // Observe the proxy's CONNECT exchange, before the provider receives the request.
      clientFactory: (origin, options) => new Pool(origin, options).compose(dispatch => (opts, handler) =>
        dispatch(opts, {
          onRequestStart: (controller, context) => handler.onRequestStart?.(controller, context),
          onRequestUpgrade: (controller, status, headers, socket) => {
            if (status !== 200) failed();
            handler.onRequestUpgrade?.(controller, status, headers, socket);
          },
          onResponseStart: (controller, status, headers, message) => {
            if (status !== 200) failed();
            handler.onResponseStart?.(controller, status, headers, message);
          },
          onResponseError: (controller, error) => {
            if (!controller?.aborted) failed();
            handler.onResponseError?.(controller, error);
          },
        })),
    });
  }

  fetch: typeof fetch = async (input, init) => {
    const dispatcher = this.dispatcher();
    try {
      const options = { ...init, dispatcher };
      return await fetch(input, options as Omit<RequestInit, "dispatcher">);
    } catch (error) {
      throw this.failure ?? error;
    } finally {
      // Gracefully drains the active response, including SSE and streamed downloads.
      void dispatcher.close().catch(() => {});
    }
  };

  openSocket = (url: URL) => {
    const dispatcher = this.dispatcher();
    try {
      const socket = new ProxyWebSocket(url, { dispatcher });
      socket.addEventListener('close', () => { void dispatcher.close().catch(() => {}); }, { once: true });
      return socket;
    } catch (error) {
      void dispatcher.destroy().catch(() => {});
      throw error;
    }
  };

  stream(registry: Pick<Models, 'streamSimple'>, ...[model, context, options]: Parameters<Models['streamSimple']>) {
    const source = registry.streamSimple(model, context, { ...options, ...this.piOptions(model.api, options?.env) });
    // Some SDKs reduce a failed CONNECT to "Connection error". Preserve its request-local cause
    // for both Pi consumption modes without buffering or changing the source stream's timing.
    const result = (reply: AssistantMessage) => reply.stopReason === 'error' && this.failure
      ? { ...reply, errorMessage: this.failure.code } : reply;
    const originalResult = source.result.bind(source);
    const events = { [Symbol.asyncIterator]: source[Symbol.asyncIterator].bind(source) };
    source.result = async () => result(await originalResult());
    source[Symbol.asyncIterator] = async function* () {
      for await (const event of events) {
        yield event.type === 'error' ? { ...event, error: result(event.error) } : event;
      }
    };
    return source;
  }

  piOptions(api: string, env?: SimpleStreamOptions['env']): Pick<SimpleStreamOptions, 'env' | 'fetch' | 'transport'> {
    if (api === 'bedrock-converse-stream') {
      // Pi falls back to process.env for ''. Whitespace represents an empty bypass list.
      return { env: { ...env, http_proxy: this.url, https_proxy: this.url, no_proxy: ' ' } };
    }
    if (!fetchApis.has(api)) throw new AppError('MODEL_PROXY_UNSUPPORTED');
    return api === 'openai-codex-responses' ? { fetch: this.fetch, transport: 'sse' } : { fetch: this.fetch };
  }
}
