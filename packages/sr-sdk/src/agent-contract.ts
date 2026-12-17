import type { RunUsage, SessionEventData, StopReason, Value } from './stage-contract.ts';

export type AgentThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type GenerationOptions = { maxOutputTokens?: number; temperature?: number; thinkingLevel?: AgentThinkingLevel };
type ModelRequest = { modelConfigId?: string; options?: GenerationOptions };
type AgentInput = ModelRequest & { input: string; threadId?: string };
export type RunRequest = AgentInput & { agentId?: string };
export type ExecuteRequest = AgentInput & { agentId: string };
export type CompletionMessage = { role: 'system' | 'user' | 'assistant'; content: string };
export type CompleteRequest = ModelRequest & { messages: readonly CompletionMessage[] };
export interface SRAgent {
  run(request: RunRequest, controls?: RunControls): Promise<RunResult>;
  execute(request: ExecuteRequest, controls?: AgentControls): Promise<TextResult>;
  complete(request: CompleteRequest, controls?: AgentControls): Promise<TextResult>;
}
export const agentDefaultTimeoutMs = 120_000;
export const agentMaxTimeoutMs = 300_000;
type Phase = 'run.delta' | 'run.usage' | 'run.tool' | 'run.summarizing' | 'run.summarized';
type InvocationMetadata = 'sessionId' | 'threadId' | 'runId' | 'provider' | 'model' | 'timestamp';
export type AgentEvent = {
  [K in Phase]: {
    event: K;
    data: Omit<SessionEventData[K], InvocationMetadata> & Partial<Pick<SessionEventData[K], InvocationMetadata>>;
  };
}[Phase];
export type AgentControls = { signal?: AbortSignal; timeoutMs?: number; onEvent?(event: AgentEvent): void };
export type RunControls = AgentControls & { onAccepted?(runId: string): void };
export type TextResult = { text: string; finishReason: 'length' | 'stop'; usage: RunUsage };
export type RunResult = {
  runId: string;
  threadId: string;
  text: string;
  usage: RunUsage;
} & ({ status: 'completed'; stopReason?: null } | { status: 'stopped'; stopReason: StopReason });
export type RunDataKey = { threadId?: string; runId: string; key: string };
export type RunDataRow = { key: string; value: Value; version: number };

// The SDK validates before structured cloning. The Host repeats this check at the frame boundary.
export function validateAgentRequest(method: string, input: unknown) {
  const complete = method === 'agent.complete';
  function fields(value: unknown, allowed: string[]) {
    if (
      !value ||
      typeof value !== 'object' ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) ||
      Object.keys(value).some((key) => !allowed.includes(key))
    )
      throw Error('INVALID_REQUEST');
    return value as Record<string, unknown>;
  }
  function identifier(value: unknown) {
    if (typeof value !== 'string' || !value || value !== value.trim()) throw Error('INVALID_ID');
  }
  const args = fields(input, [
    'modelConfigId',
    'options',
    ...(complete ? ['messages'] : ['input', 'agentId', 'threadId']),
  ]);
  if (args.modelConfigId !== undefined) identifier(args.modelConfigId);
  if (args.options !== undefined) {
    const { temperature, maxOutputTokens, thinkingLevel } = fields(args.options, [
      'maxOutputTokens',
      'temperature',
      'thinkingLevel',
    ]);
    if (
      temperature !== undefined &&
      (typeof temperature !== 'number' || !Number.isFinite(temperature) || temperature < 0 || temperature > 2)
    )
      throw Error('INVALID_REQUEST');
    if (maxOutputTokens !== undefined && (!Number.isSafeInteger(maxOutputTokens) || Number(maxOutputTokens) < 1))
      throw Error('INVALID_REQUEST');
    if (
      thinkingLevel !== undefined &&
      (typeof thinkingLevel !== 'string' ||
        !['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(thinkingLevel))
    )
      throw Error('INVALID_REQUEST');
  }
  if (complete) {
    if (!Array.isArray(args.messages) || !args.messages.length) throw Error('INVALID_REQUEST');
    for (const item of args.messages) {
      const { role, content } = fields(item, ['role', 'content']);
      if (typeof role !== 'string' || !['system', 'assistant', 'user'].includes(role) || typeof content !== 'string')
        throw Error('INVALID_REQUEST');
    }
  } else {
    if (typeof args.input !== 'string' || !args.input.trim() || args.input.length > 100000) throw Error('INVALID_TEXT');
    if (method === 'agent.execute' || args.agentId !== undefined) identifier(args.agentId);
    if (args.threadId !== undefined) identifier(args.threadId);
  }
}
