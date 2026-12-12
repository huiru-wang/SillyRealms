import type { Agent } from '@earendil-works/pi-agent-core';
import { getSupportedThinkingLevels } from '@earendil-works/pi-ai/models';
import { AppError } from '../../platform/errors.js';
import { convertToLlm } from '@earendil-works/pi-coding-agent';
import { createMaterialReader, type ContextService, type SessionInput, type PreparedSessionMessages } from '../context/index.js';
import { requireNarrativeModelId } from '../../shared/narrative-model.js';
import { promptAgent, type RunOptions } from '../../module/agent/index.js';
import { materialTools } from './tools/read-materials.js';
import { sessionTranscript } from './messages.js';

export function configureNarrativeAgent(agent: Agent, prepared: PreparedSessionMessages, signal?: AbortSignal) {
  const level = prepared.snapshot.session.runtimeConfig.thinkingLevel;
  if (level != null) {
    if (!getSupportedThinkingLevels(agent.state.model).includes(level)) throw new AppError('MODEL_CAPABILITY_UNSUPPORTED');
    agent.state.thinkingLevel = level;
  }
  agent.state.tools = materialTools(createMaterialReader(prepared.snapshot, prepared.environment, signal));
  agent.convertToLlm = convertToLlm;
}

export function createTurnExecutor(context: ContextService, createAgent: (id: string) => Agent) {
  return async (sessionId: string, input: SessionInput, options: RunOptions = {}) => {
    const prepared = await context.prepareSessionMessages(sessionId, { input, signal: options.signal });
    const modelId = requireNarrativeModelId(prepared.snapshot.session.runtimeConfig.apiModelConfigId);
    const agent = createAgent(modelId);
    configureNarrativeAgent(agent, prepared, options.signal);
    return promptAgent(agent, sessionTranscript(prepared, []).messages, options);
  };
}
