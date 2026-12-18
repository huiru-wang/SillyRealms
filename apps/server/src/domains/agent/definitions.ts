import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { z } from 'zod';
import { compileTemplate } from '../../infrastructure/template-runtime/compiler.mjs';
import { AppError } from '../../platform/errors.js';
import { register } from '../../platform/register.js';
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
export type ExecutionScope = Readonly<{ sessionId?: string; pluginId?: string; signal?: AbortSignal }>;
export type ToolSource = {
  id: string;
  // An available source with an empty catalog contributes no declaration.
  resolve(scope: ExecutionScope, prepare: typeof toolBinding): ReturnType<typeof toolBinding> | null | undefined;
};

function toolBinding<S extends object, D, C>(definition: SRToolDefinition<S, D, C>, context: C) {
  const { name, description, parameters } = definition;
  return {
    declaration: { name, description, parameters },
    bind(displays: ToolDisplays): AgentTool {
      displays.set(name, (result) => definition.display(result as AgentToolResult<D>));
      return bindTool(definition, context);
    },
  };
}

export class AgentRegistry {
  readonly #agents = new Map<string, AgentDefinition>();
  readonly #tools = new Map<string, ToolSource>();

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

  get toolIds() {
    return [...this.#tools.keys()];
  }

  registerTool<S extends object, D, C>(
    definition: SRToolDefinition<S, D, C>,
    resolve: (scope: ExecutionScope) => C | undefined,
  ) {
    return register(this.#tools, definition.name, {
      id: definition.name,
      resolve(scope, prepare) {
        const context = resolve(scope);
        return context === undefined ? undefined : prepare(definition, context);
      },
    });
  }

  prepareTools(definition: AgentDefinition, scope: ExecutionScope, local: readonly ToolSource[] = []) {
    const available = new Map(this.#tools);
    for (const source of local) register(available, source.id, source);
    const execution = Object.freeze({ ...scope });
    const selected = definition.tools.flatMap((id) => {
      const binding = available.get(id)?.resolve(execution, toolBinding);
      if (binding === undefined) throw new AppError('INVALID_REQUEST', 'Unavailable tool: ' + id);
      return binding === null ? [] : [binding];
    });
    return {
      declarations: selected.map((item) => item.declaration),
      bind() {
        const displays: ToolDisplays = new Map();
        const tools = selected.map((item) => item.bind(displays));
        return { tools, displays };
      },
    };
  }
}
