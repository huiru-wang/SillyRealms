import type { AgentCaller, AgentRequest, TextResult } from '@sillyrealms/sdk/agent-contract';
import { DebugCard, debugEnabled } from '../../infrastructure/logging/debug-card.js';

export class AgentLog extends DebugCard {
  private readonly chunks: string[] = [];

  static open(invocationId: string, sessionId: string, caller: AgentCaller, context: AgentRequest['context']['kind']) {
    if (!debugEnabled()) return;
    const owner = {world: 'worldId', plugin: 'pluginId', system: 'ownerId'}[caller.kind];
    const fields = [`invocationId=${invocationId}`, `sessionId=${sessionId}`, `caller=${caller.kind}`,
      `${owner}=${caller.ownerId}`, `context=${context}`];
    if (caller.componentId) fields.push('componentId=' + caller.componentId);
    if (caller.commandId) fields.push('commandId=' + caller.commandId);
    if (caller.commandExecutionId) fields.push('commandExecutionId=' + caller.commandExecutionId);
    return new AgentLog('capability · capabilities.runAgent', fields.join('  '));
  }

  request(model: {provider: string; id: string}, messages: readonly unknown[], effective: TextResult['effective']) {
    const sampling = effective.temperature === undefined ? '' : '  temperature=' + effective.temperature;
    this.modelRequest(model, messages, '', `  maxTokens=${effective.maxOutputTokens}  thinkingLevel=${effective.thinkingLevel}${sampling}`);
  }

  delta(text: string) { this.chunks.push(text); }

  private usage(usage: TextResult['usage']) {
    const { inputTokens, outputTokens, totalTokens, cacheReadTokens, cacheWriteTokens } = usage.knownUsage;
    const counts = usage.unknownUsageRequestCount ? 'usage=unknown'
      : `input=${inputTokens}  output=${outputTokens}  total=${totalTokens}  cacheRead=${cacheReadTokens}  cacheWrite=${cacheWriteTokens}`;
    this.write(`│ [usage]  ${counts}  requests=${usage.recordedRequestCount}`);
  }

  completed(text: string, reason: TextResult['finishReason'], usage: TextResult['usage']) {
    this.write('[agent output]\n' + text);
    this.usage(usage);
    this.write('│ [completed]  finishReason=' + reason);
    this.close();
  }

  stopped(code: string, reason: string, usage: TextResult['usage']) {
    if (this.chunks.length) this.write('[partial output]\n' + this.chunks.join(''));
    this.usage(usage);
    this.write(`│ [stopped]  code=${code}  reason=${reason}`);
    this.close();
  }

  rejected(code: string) {
    this.write('│ [rejected]  code=' + code);
    this.close();
  }
}
