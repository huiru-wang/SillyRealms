import type { Agent } from '@earendil-works/pi-agent-core';
import { convertToLlm } from '@earendil-works/pi-coding-agent';
import { createMaterialReader, type ContextService, type SessionInput, type SessionContext } from '../context/index.js';
import { requireNarrativeModelId } from '../../shared/narrative-model.js';
import { promptAgent, type RunOptions } from '../../module/agent/index.js';
import { materialTools } from './tools/read-materials.js';
import { sessionTranscript } from './messages.js';

export function configureNarrativeAgent(agent: Agent, snapshot: SessionContext, signal?: AbortSignal) {
  agent.state.tools = materialTools(createMaterialReader(snapshot, signal));
  agent.convertToLlm = convertToLlm;
}

export function createTurnExecutor(context: ContextService, createAgent: (id: string) => Agent) {
  return async (sessionId: string, input: SessionInput, options: RunOptions = {}) => {
    const prepared = await context.prepareSessionMessages(sessionId, { input, signal: options.signal });
    const modelId = requireNarrativeModelId(prepared.snapshot.session.runtimeConfig.apiModelConfigId);
    const agent = createAgent(modelId);
    configureNarrativeAgent(agent, prepared.snapshot, options.signal);
    return promptAgent(agent, sessionTranscript(prepared, []).messages, options);
  };
}
