import type { ToolSource } from '../../../agent/index.js';
import type { TemplateEnvironment } from '../../../context/index.js';
import { createMaterialReader, type MaterialReader } from '../context/materials.js';
import type { SessionContext } from '../context/capture/index.js';
import { readMaterialsDefinition, worldMaterialTool } from './read-materials.js';

export type SRToolContext = Readonly<{
  meta: Readonly<{
    sessionId: string;
    worldId: string;
    execution: Readonly<{ kind: 'run'; runId: string } | { kind: 'oneshot' }>;
  }>;
  materials: Readonly<Pick<MaterialReader, 'catalog' | 'read'>>;
}>;

export function worldToolSource(
  snapshot: SessionContext,
  environment: TemplateEnvironment,
  runId?: string,
): ToolSource {
  return {
    id: worldMaterialTool.id,
    resolve({ signal }, prepare) {
      const { session } = snapshot;
      const materials = createMaterialReader(snapshot, environment, signal);
      if (!materials.catalog.length) return null;
      const execution = runId ? { kind: 'run' as const, runId } : { kind: 'oneshot' as const };
      const ctx: SRToolContext = Object.freeze({
        meta: Object.freeze({ sessionId: session.id, worldId: session.worldId, execution: Object.freeze(execution) }),
        materials: Object.freeze(materials),
      });
      return prepare(readMaterialsDefinition(materials.catalog), ctx);
    },
  };
}
