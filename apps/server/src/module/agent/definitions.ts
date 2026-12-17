import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { z } from 'zod';
import { compileTemplate } from '../../infrastructure/template-runtime/compiler.mjs';
import { AppError } from '../../platform/errors.js';
import { narrativeContextStrategySchema } from '../../shared/context-strategy.js';
import { register, resolveProviders, type ContextProvider, type ExecutionScope } from './providers.js';
import { bindTool, type SRToolDefinition } from './tools.js';

const id = z.string().trim().min(1).max(256);
const node = { id, enabled: z.boolean().optional() };
const promptNode = z.union([
  z.strictObject({
    ...node,
    type: z.literal('template'),
    role: z.enum(['system', 'user', 'assistant']),
    content: z.string(),
  }),
  z.strictObject({ ...node, type: z.enum(['context', 'summary', 'history', 'messages', 'input']) }),
]);
const ids = z.array(id).refine((values) => new Set(values).size === values.length, 'Duplicate ID');
const schema = z
  .strictObject({
    id,
    name: id,
    nodes: z.array(promptNode),
    contextProviders: ids,
    tools: ids,
    contextStrategy: narrativeContextStrategySchema.extend({ summaryPrompt: z.string().default('') }),
  })
  .superRefine(({ nodes, contextStrategy }, ctx) => {
    const slots = nodes.flatMap((n) => (n.enabled === false || n.type === 'template' ? [] : [n.type]));
    const issue = (message: string) => ctx.addIssue({ code: 'custom', message });
    if (new Set(nodes.map((n) => n.id)).size !== nodes.length) issue('Duplicate node ID');
    if (!slots.includes('input') || new Set(slots).size !== slots.length)
      issue('Include input once and avoid duplicate slots');
    if (slots.includes('context') && slots.length !== 2) issue('Context and individual slots are mutually exclusive');
    if (
      contextStrategy.strategy === 'rolling_summary' &&
      (!contextStrategy.summaryPrompt.trim() || !(slots.includes('summary') || slots.includes('context')))
    )
      issue('Rolling summary needs a prompt and an insertion point');
    for (const n of nodes) {
      if (n.type !== 'template') continue;
      try {
        compileTemplate(n.content);
      } catch (error) {
        issue(n.id + ': ' + String(error));
      }
    }
  });
export type AgentDefinition = z.output<typeof schema>;
export type PromptNode = z.output<typeof promptNode>;

export function parseAgent(value: unknown, expectedId?: string): AgentDefinition {
  const result = schema.safeParse(value);
  if (!result.success || (expectedId && expectedId !== result.data.id))
    throw new AppError('INVALID_REQUEST', 'Invalid AgentDefinition: ' + (result.error?.message ?? expectedId));
  const definition = result.data;
  for (const node of definition.nodes) Object.freeze(node);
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
