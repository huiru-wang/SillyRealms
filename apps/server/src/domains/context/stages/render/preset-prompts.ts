import type { PresetNode } from '../../../presets/index.js';
import { renderTemplates } from '../../../../infrastructure/template-runtime/index.js';
import type { ContextMaterials } from '../activation/index.js';

/** Evaluate enabled author nodes together. Native context is expanded by the host. */
export async function renderPresetPrompts(nodes: readonly PresetNode[], materials: ContextMaterials,
  task: { input: string }, signal?: AbortSignal) {
  const prompts = nodes.filter((node): node is Exclude<PresetNode,{kind:'context'}> => node.kind !== 'context' && node.enabled);
  const data = { ...materials.data, ...materials.narrativeVariables, user: { ...materials.data.user, input: task.input } };
  const output = await renderTemplates({nodes:prompts, data, bodies:materials.bodies},signal);
  return new Map(prompts.map((node,i) => [node.id,output[i]!]));
}
