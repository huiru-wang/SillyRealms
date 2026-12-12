import type { RunUsage } from './stage-contract.ts';

export type AgentThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type AgentRequest = {
  modelConfigId?: string;
  context: { kind: 'session'; input: string; presetId?: string } |
    { kind: 'messages'; systemPrompt?: string; messages: readonly { role: 'user' | 'assistant'; content: string }[] };
  options: { maxOutputTokens: number; temperature?: number; thinkingLevel?: AgentThinkingLevel };
};
export const agentDefaultTimeoutMs = 120_000;
export const agentMaxTimeoutMs = 300_000;
export type AgentControls = { signal?: AbortSignal; timeoutMs?: number };
export type TextResult = {
  invocationId: string; text: string; finishReason: 'length' | 'stop'; usage: RunUsage;
  model: { modelConfigId: string; providerId: string; modelId: string };
  effective: Required<Pick<AgentRequest['options'], 'maxOutputTokens' | 'thinkingLevel'>> & { temperature?: number };
};
export type AgentCaller = {
  kind: 'system' | 'world' | 'plugin'; ownerId: string; componentId?: string;
  commandId?: string; commandExecutionId?: string;
};
export type AgentStages = {
  created: Pick<TextResult, 'model' | 'effective'>;
  delta: { messageIndex: number; offset: number; text: string };
  usage: Pick<TextResult, 'usage'>;
  completed: Pick<TextResult, 'finishReason'>;
  stopped: {stop_reason: string; code?: string};
};
export type AgentEventData<K extends keyof AgentStages> = {
  sessionId: string; invocationId: string; action: 'capabilities.runAgent';
  contextKind: AgentRequest['context']['kind']; seq: number; timestamp: number; caller: AgentCaller;
} & AgentStages[K];
