import type { PresetNode } from '../../../../modules/presets/service.js';
import { renderTemplates, type TextNode } from '../../../../infrastructure/template-runtime/index.js';
import type { NarrativeMaterials } from '../activation/index.js';

type Task = { input: string; hasUserInput: boolean } | { goal: string };

function participates(node: PresetNode, task: Task): node is Exclude<PresetNode, {kind:'context'}> {
  switch (node.kind) {
    case 'context': return false; // The host inserts native messages at this marker.
    case 'system':
      if (node.id === 'userInput' && 'hasUserInput' in task && !task.hasUserInput) return false;
      if (node.id === 'sessionGoal' && 'goal' in task && !task.goal.trim()) return false;
      return node.enabled;
    case 'custom':
    case 'postprocess': return node.enabled;
  }
}

/** Evaluate participating nodes once in their saved order and retain their message boundaries. */
export async function renderPresetPrompts(nodes: readonly PresetNode[], materials: NarrativeMaterials,
  task: Task, signal?: AbortSignal) {
  const prompts = nodes.filter(node => participates(node, task));
  const output = await renderMaterialNodes(materials, prompts, task, signal);
  return new Map(prompts.map((node, i) => [node.id, output[i]!]));
}

export function renderMaterialNodes(materials: NarrativeMaterials, nodes: TextNode[],
  task: { input: string } | { goal: string }, signal?: AbortSignal) {
  const data = 'input' in task ? { ...materials.data, resources: materials.resources, user: { ...materials.data.user, input: task.input } }
    : { ...materials.data, session: { reply: { assist: { goal: task.goal } } } };
  return renderTemplates({ nodes, data, bodies: materials.bodies }, signal);
}
