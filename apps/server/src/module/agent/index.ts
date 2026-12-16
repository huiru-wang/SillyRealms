export { bindTool, type SRToolDefinition } from './tools.js';
import { Agent } from '@earendil-works/pi-agent-core';
import type { Api, AssistantMessage, Model, Models } from '@earendil-works/pi-ai';
import { toPiMessage, type AgentInputMessage } from './to-pi-message.js';

export function createAgent(registry: Pick<Models, 'streamSimple'>, model: Model<Api>, getApiKey: () => Promise<string>) {
  return new Agent({ initialState: { model }, streamFn: registry.streamSimple.bind(registry), getApiKey });
}

export type RunOptions = { signal?: AbortSignal; onEvent?: Parameters<Agent['subscribe']>[0] };

export async function promptAgent(agent: Agent, messages: string | AgentInputMessage[], { signal, onEvent }: RunOptions = {}) {
  signal?.throwIfAborted();
  let reply: AssistantMessage | undefined;
  const unsubscribe = agent.subscribe(async (event, eventSignal) => {
    if (event.type === 'turn_end' && event.message.role === 'assistant') reply = event.message;
    await onEvent?.(event, eventSignal);
  });
  const abort = () => agent.abort();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    if (typeof messages === 'string') await agent.prompt(messages);
    else await agent.prompt(messages.map(toPiMessage));
    if (!reply) throw new Error('Pi Agent 结束时缺少助手消息');
    return reply;
  } finally {
    unsubscribe();
    signal?.removeEventListener('abort', abort);
  }
}
