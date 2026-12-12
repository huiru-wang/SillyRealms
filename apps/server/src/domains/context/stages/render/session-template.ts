import type { ContextMaterials } from '../activation/index.js';

export function sessionTemplateEnvironment(materials: ContextMaterials, input: string) {
  return {
    data: { ...materials.data, ...materials.narrativeVariables, user: { ...materials.data.user, input } },
    bodies: materials.bodies,
  };
}

export type TemplateEnvironment = ReturnType<typeof sessionTemplateEnvironment>;
