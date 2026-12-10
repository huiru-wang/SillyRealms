import { narrativeContextStrategySchema } from '../../shared/context-strategy.js';
import { z } from 'zod';
import { compileTemplate } from '../../infrastructure/template-runtime/compiler.mjs';

import { expectedPromptKind, expectedSystemOrder, systemNodeCanDisable } from '@sillyrealms/sdk/preset-nodes';

const promptNodeSchema = z.object({
  id: z.string().trim().min(1).refine(id => !['context', 'userInput', 'chatHistory', 'personaInfo'].includes(id), '保留的节点 ID'),
  name: z.string().trim().min(1),
  kind: z.enum(['system', 'custom']),
  role: z.enum(['system', 'user', 'assistant']),
  enabled: z.boolean(),
  prompt: z.string(),
}).strict();

export const presetNodeSchema = z.union([
  z.object({ id: z.literal('context'), kind: z.literal('context') }).strict(),
  promptNodeSchema,
]);

const configShape = z.object({
  schemaVersion: z.literal(5),
  nodes: z.array(presetNodeSchema),
  contextStrategy: narrativeContextStrategySchema,
  modelParameters: z.object({
    temperature: z.number().min(0).max(2).optional(),
    topP: z.number().min(0).max(1).optional(),
    frequencyPenalty: z.number().min(-2).max(2).optional(),
    presencePenalty: z.number().min(-2).max(2).optional(),
    thinkingEnabled: z.boolean().default(false),
    thinkingLevel: z.enum(['minimal', 'low', 'medium', 'high', 'xhigh', 'max']).optional(),
  }).strict(),
}).strict();

export const narrativeConfigSchema = configShape.superRefine(({ nodes, contextStrategy }, context) => {
  if (contextStrategy.strategy === 'rolling_summary' && !contextStrategy.summaryPrompt.trim()) {
    context.addIssue({ code: 'custom', path: ['contextStrategy', 'summaryPrompt'], message: '滚动摘要的提示词不能为空' });
  }
  const ids = nodes.map(node => node.id);
  const invalid = (message: string, path: (string | number)[] = ['nodes']) =>
    context.addIssue({ code: 'custom', message, path });

  if (new Set(ids).size !== ids.length) invalid('节点 ID 不能重复');
  for (const [index, node] of nodes.entries()) {
    if (node.kind === 'context') continue;
    if (node.kind === 'system' && !node.enabled && !systemNodeCanDisable('narrative', node.id)) invalid('必须启用系统节点：' + node.id);
    const expectedKind = expectedPromptKind('narrative', node.id, node.kind);
    const expectedRole = node.id === 'worldState' ? 'user' : 'system';
    if (expectedKind !== 'custom' && (node.kind !== expectedKind || node.role !== expectedRole))
      invalid('系统节点的类型和消息角色不可改变：' + node.id, ['nodes', index]);
    if (expectedKind === 'custom' && node.kind !== 'custom')
      invalid('自定义节点必须使用 custom 类型及 system/user/assistant 消息角色', ['nodes', index]);

    try { compileTemplate(node.prompt); }
    catch (error) {
      invalid(error instanceof Error ? error.message : '提示词模板无效', ['nodes', index, 'prompt']);
    }
  }

  if (nodes.at(-1)?.id !== 'worldState') invalid('世界状态必须是最后一个节点');
  const actual = nodes.filter(node => node.kind === 'system' || node.kind === 'context').map(node => node.id);
  if (JSON.stringify(actual) !== JSON.stringify(expectedSystemOrder('narrative', nodes)))
    invalid('系统节点必须保持既定相对顺序；自定义节点可以插入任意位置');
});


const sharedValue = z.object({ name: z.string().trim().min(1), description: z.string().nullable().default(null) });
const narrative = sharedValue.extend({ type: z.literal('narrative'), config: narrativeConfigSchema }).strict();
export const presetDocumentSchema = narrative;
export type PresetDocument = z.output<typeof presetDocumentSchema>;
const localBinding = { apiModelConfigId: z.string().trim().min(1).nullable().default(null) };
export const presetValueSchema = narrative.extend(localBinding);

export type NarrativePresetConfig = z.infer<typeof narrativeConfigSchema>;
export type PresetNode = z.infer<typeof presetNodeSchema>;
