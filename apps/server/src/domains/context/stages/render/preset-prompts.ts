import type { PresetNode } from '../../../presets/index.js';
import { renderTemplates } from '../../../../infrastructure/template-runtime/index.js';
import type { TemplateEnvironment } from './session-template.js';

/** Evaluate enabled author nodes together. Native context is expanded by the host. */
export async function renderPresetPrompts(nodes: readonly PresetNode[], environment: TemplateEnvironment, signal?: AbortSignal) {
  const prompts = nodes.filter((node): node is Exclude<PresetNode,{kind:'context'}> => node.kind !== 'context' && node.enabled);
  const output = await renderTemplates({nodes:prompts, ...environment},signal);
  return new Map(prompts.map((node,i) => [node.id,output[i]!]));
}
