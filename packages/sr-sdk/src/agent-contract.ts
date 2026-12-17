import type { RunUsage, SessionEventData, StopReason, Value } from './stage-contract.ts';

export type AgentThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type AgentContext = Readonly<{ threadId: string; runId: string }>;
export type AgentRequest = {
  agentId: string;
  input: string;
  modelConfigId?: string;
  context?: AgentContext | { messages: readonly { role: 'user' | 'assistant'; content: string }[] };
  options?: { maxOutputTokens?: number; temperature?: number; thinkingLevel?: AgentThinkingLevel };
};
export const agentDefaultTimeoutMs = 120_000;
export const agentMaxTimeoutMs = 300_000;
type Phase = 'run.delta' | 'run.usage' | 'run.tool' | 'run.summarizing' | 'run.summarized';
type InvocationMetadata = 'sessionId' | 'runId' | 'provider' | 'model' | 'timestamp';
export type AgentEvent = {
  [K in Phase]: {
    event: K;
    data: Omit<SessionEventData[K], InvocationMetadata> & Partial<Pick<SessionEventData[K], InvocationMetadata>>;
  }
}[Phase];
export type AgentControls = {signal?: AbortSignal; timeoutMs?: number; onEvent?(event:AgentEvent):void};
export type RunControls = AgentControls & { onAccepted?(runId: string): void };
export type TextResult = { text: string; finishReason: 'length' | 'stop'; usage: RunUsage };
export type RunResult = {
  runId: string;
  text: string;
  usage: RunUsage;
} & ({ status: 'completed'; stopReason?: null } | { status: 'stopped'; stopReason: StopReason });
export type RunDataKey = {runId: string; key: string};
export type RunDataRow = {key: string; value: Value; version: number};
