import type {
  AgentTool,
  AgentToolParams,
  AgentToolResult,
  AgentToolUpdateCallback,
} from '@earendil-works/pi-agent-core';
import { encodeJson } from '../../platform/json.js';

export interface SRToolDefinition<S extends object, D, C>
  extends Omit<AgentTool<S, D>, 'execute' | 'prepareArguments'> {
  execute(
    toolCallId: string,
    params: AgentToolParams<S>,
    signal: AbortSignal | undefined,
    onUpdate: AgentToolUpdateCallback<D> | undefined,
    ctx: C,
  ): Promise<AgentToolResult<D>>;
  validateResult(result: AgentToolResult<D>, params: AgentToolParams<S>, ctx: C): void;
  display(result: AgentToolResult<D>): { label: string; summary: string };
  errorDetails(): D;
}

/** Pi owns argument validation and scheduling. Never expose the SR context on the tool object. */
export function bindTool<S extends object, D, C>(def: SRToolDefinition<S, D, C>, ctx: C): AgentTool<S, D> {
  const { name, label, description, parameters, outputSchema, executionMode, replay, constrainedSampling } = def;
  return {
    name,
    label,
    description,
    parameters,
    outputSchema,
    executionMode,
    replay,
    constrainedSampling,
    async execute(id, params, signal, onUpdate) {
      try {
        signal?.throwIfAborted();
        const result = await def.execute(id, params, signal, onUpdate, ctx);
        signal?.throwIfAborted();
        encodeJson(result, 'object', { omitUndefinedProperties: true });
        if (
          !Array.isArray(result.content) ||
          result.content.some((b) =>
            b.type === 'text'
              ? typeof b.text !== 'string'
              : b.type !== 'image' || typeof b.data !== 'string' || !b.mimeType,
          )
        )
          throw new Error('Invalid content');
        def.validateResult(result, params, ctx);
        return result;
      } catch {
        return {
          isError: true,
          details: def.errorDetails(),
          content: [{ type: 'text', text: signal?.aborted ? 'Tool execution interrupted.' : 'Tool execution failed.' }],
        };
      }
    },
  };
}
