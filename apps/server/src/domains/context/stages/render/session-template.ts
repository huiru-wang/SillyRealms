import type { MaterialBody } from '../../../../infrastructure/template-runtime/index.js';
import type { ContextMaterials } from '../selection/index.js';

export function sessionTemplateEnvironment(materials: ContextMaterials, input: string, openingId: string | null = null) {
  return {
    data: { openingId, ...materials.data, ...materials.narrativeVariables, user: { ...materials.data.user, input } },
    bodies: materials.bodies,
  };
}

export type TemplateEnvironment = { data: Record<string, unknown>; bodies: MaterialBody[] };
