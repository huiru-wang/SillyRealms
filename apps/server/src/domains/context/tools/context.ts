import type { AgentToolResult } from '@earendil-works/pi-agent-core';
import { bindTool } from '../../agent/index.js';
import { createMaterialReader, type MaterialReader } from '../materials.js';
import type { SessionContext } from '../stages/capture/index.js';
import type { TemplateEnvironment } from '../stages/render/session-template.js';
import { readMaterialsDefinition } from './read-materials.js';

export type SRToolContext = Readonly<{
  meta: Readonly<{
    sessionId: string;
    worldId: string;
    execution: Readonly<{ kind: 'run'; runId: string } | { kind: 'oneshot' }>;
  }>;
  materials: Readonly<Pick<MaterialReader, 'catalog' | 'read'>>;
}>;

export function worldTools(
  prepared: { snapshot: Pick<SessionContext, 'session' | 'world'>; environment: TemplateEnvironment },
  signal?: AbortSignal,
  runId?: string,
) {
  const { session } = prepared.snapshot;
  const materials = createMaterialReader(prepared.snapshot, prepared.environment, signal);
  const execution = runId ? { kind: 'run' as const, runId } : { kind: 'oneshot' as const };
  const ctx: SRToolContext = Object.freeze({
    meta: Object.freeze({ sessionId: session.id, worldId: session.worldId, execution: Object.freeze(execution) }),
    materials: Object.freeze(materials),
  });
  const definitions = materials.catalog.length ? [readMaterialsDefinition(materials.catalog)] : [];
  const displays = new Map<string, (result: AgentToolResult) => { label: string; summary: string }>();
  const tools = definitions.map((def) => {
    if (displays.has(def.name)) throw new Error('Duplicate tool name');
    displays.set(def.name, (result) => def.display(result as Parameters<typeof def.display>[0]));
    return bindTool(def, ctx);
  });
  return { tools, displays };
}
