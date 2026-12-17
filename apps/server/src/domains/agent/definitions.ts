import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { z } from 'zod';
import { compileTemplate } from '../../infrastructure/template-runtime/compiler.mjs';
import { AppError } from '../../platform/errors.js';
import { register, resolveProviders, type ContextProvider, type ExecutionScope } from './providers.js';
import { bindTool, type SRToolDefinition } from './tools.js';

const id = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => value.trim() === value);
const instruction = z.strictObject({
  id,
  name: z.string().optional(),
  enabled: z.boolean().optional(),
  content: z.string(),
});
const ids = z.array(id).refine((values) => new Set(values).size === values.length, 'Duplicate ID');
const schema = z
  .strictObject({
    id,
    name: id,
    instructions: z.array(instruction),
    contextProviders: ids,
    tools: ids,
    context: z.strictObject({
      maxContextTokens: z.number().int().positive().safe(),
      maxOutputTokens: z.number().int().positive().safe(),
      summaryPrompt: z.string().optional(),
    }),
  })
  .superRefine(({ instructions }, ctx) => {
    const seen = new Set<string>();
    instructions.forEach((item, i) => {
      if (seen.has(item.id))
        ctx.addIssue({ code: 'custom', path: ['instructions', i, 'id'], message: 'Duplicate instruction ID' });
      seen.add(item.id);
      try {
        compileTemplate(item.content);
      } catch (error) {
        ctx.addIssue({ code: 'custom', path: ['instructions', i, 'content'], message: item.id + ': ' + String(error) });
      }
    });
  });
export type AgentDefinition = z.output<typeof schema>;
export type Instruction = z.output<typeof instruction>;

export function parseAgent(value: unknown, expectedId?: string): AgentDefinition {
  const result = schema.safeParse(value);
  if (!result.success || (expectedId && expectedId !== result.data.id))
    throw new AppError('INVALID_REQUEST', 'Invalid AgentDefinition: ' + (result.error?.message ?? expectedId));
  const definition = result.data;
  for (const node of definition.instructions) Object.freeze(node);
  for (const value of Object.values(definition)) Object.freeze(value);
  return Object.freeze(definition);
}

/** Contributions are scoped to an invocation, never installed into another package's registry. */
export type ToolDisplays = Map<string, (result: AgentToolResult) => { label: string; summary: string }>;
export class AgentRegistry {
  readonly #agents = new Map<string, AgentDefinition>();
  readonly #providers = new Map<string, ContextProvider>();
  readonly #tools = new Map<string, (scope: ExecutionScope, displays?: ToolDisplays) => AgentTool | undefined>();

  constructor(entries: readonly { id: string; document: unknown }[] = []) {
    for (const entry of entries) this.register(entry.document, entry.id);
  }

  register(document: unknown, expectedId?: string) {
    const definition = parseAgent(document, expectedId);
    return register(this.#agents, definition.id, definition);
  }

  validate(...contributions: unknown[]) {
    const available = new Map(this.#agents);
    for (const contribution of contributions) {
      if (contribution === undefined) continue;
      if (!Array.isArray(contribution)) throw new AppError('INVALID_REQUEST', 'Expected agents array');
      for (const document of contribution) {
        const definition = parseAgent(document);
        register(available, definition.id, definition);
      }
    }
    return available;
  }

  require(agentId: string, ...contributions: unknown[]) {
    const definition = this.validate(...contributions).get(agentId);
    if (!definition) throw new AppError('INVALID_REQUEST', 'Unavailable agent: ' + agentId);
    return definition;
  }

  get providerDescriptions() {
    return [...this.#providers.values()].map(({ id, variables = [] }) => ({ id, variables }));
  }
  get toolIds() {
    return [...this.#tools.keys()];
  }

  registerProvider(provider: ContextProvider) {
    return register(this.#providers, provider.id, provider);
  }

  resolveProviders(definition: AgentDefinition, scope: ExecutionScope, local: ContextProvider[] = []) {
    return resolveProviders(definition.contextProviders, this.#providers, scope, local);
  }

  registerTool<S extends object, D, C>(
    definition: SRToolDefinition<S, D, C>,
    resolve: (scope: ExecutionScope) => C | undefined,
  ) {
    return register(this.#tools, definition.name, (scope, displays) => {
      const context = resolve(scope);
      if (context === undefined) return undefined;
      displays?.set(definition.name, (result) => definition.display(result as AgentToolResult<D>));
      return bindTool(definition, context);
    });
  }

  bindTools(
    definition: AgentDefinition,
    scope: ExecutionScope,
    local: readonly AgentTool[] = [],
    displays?: ToolDisplays,
  ): AgentTool[] {
    const available = new Map(this.#tools);
    for (const tool of local) register(available, tool.name, () => tool);
    const execution = Object.freeze({ ...scope });
    return definition.tools.flatMap((id) => available.get(id)?.(execution, displays) ?? []);
  }
}
