import { narrativeContextStrategySchema } from '../../shared/context-strategy.js';
import { z } from 'zod';
import { compileTemplate } from '../../infrastructure/template-runtime/compiler.mjs';

import { expectedPromptKind, replySystemOrder as replyNodeIds, expectedSystemOrder, systemNodeCanDisable } from '@sillyrealms/sdk/preset-nodes';

const promptNodeSchema = z.object({
  id: z.string().trim().min(1).refine(id => !['context', 'chatHistory', 'personaInfo'].includes(id), '保留的节点 ID'),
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
    const expectedRole = node.id === 'userInput' ? 'user' : 'system';
    if (expectedKind !== 'custom' && (node.kind !== expectedKind || node.role !== expectedRole))
      invalid('系统节点的类型和消息角色不可改变：' + node.id, ['nodes', index]);
    if (expectedKind === 'custom' && node.kind !== 'custom')
      invalid('自定义节点必须使用 custom 类型及 system/user/assistant 消息角色', ['nodes', index]);

    try { compileTemplate(node.prompt); }
    catch (error) {
      invalid(error instanceof Error ? error.message : '提示词模板无效', ['nodes', index, 'prompt']);
    }
  }

  const actual = nodes.filter(node => node.kind === 'system' || node.kind === 'context').map(node => node.id);
  if (JSON.stringify(actual) !== JSON.stringify(expectedSystemOrder('narrative', nodes)))
    invalid('系统节点必须保持既定相对顺序；自定义节点可以插入任意位置');
});


const replyConfigSchema = configShape.extend({
  contextStrategy: configShape.shape.contextStrategy.omit({ maxContextTokens: true }).extend({ strategy: z.literal('sliding_window'), summaryPrompt: z.literal('').default('') }),
}).superRefine(({ nodes }, context) => {
  const invalid = (message: string, path: (string | number)[] = ['nodes']) => context.addIssue({ code: 'custom', message, path });
  if (new Set(nodes.map(node => node.id)).size !== nodes.length) invalid('节点 ID 不能重复');
  // Version 5 files and workspaces can still contain the retired goal node.
  const legacyGoal = nodes.find(node => node.kind === 'system' && node.id === 'sessionGoal');
  const required = legacyGoal ? ['main', 'sessionGoal', ...replyNodeIds.slice(1)] : replyNodeIds;
  if (nodes.filter(node => node.kind === 'system' || node.kind === 'context').map(node => node.id).join(',') !== required.join(',')) invalid('帮答系统节点顺序无效');
  for (const [index, node] of nodes.entries()) {
    if (node.kind === 'context') continue;
    if (required.includes(node.id)) {
      if (node.kind !== 'system' || node.role !== 'system') invalid('帮答系统节点角色无效');
    } else if (expectedPromptKind('reply_assist', node.id, node.kind) !== node.kind) invalid('帮答自定义节点无效');
    if (node.id === 'main' && !node.enabled) invalid('帮答主提示词必须启用');
    try { compileTemplate(node.prompt); } catch (error) { invalid(error instanceof Error ? error.message : '提示词模板无效', ['nodes', index, 'prompt']); }
  }
}).transform(config => {
  const { nodes } = config;
  const goal = nodes.find(node => node.kind === 'system' && node.id === 'sessionGoal');
  if (!goal || goal.kind !== 'system') return config;
  const main = nodes.find(node => node.kind === 'system' && node.id === 'main');
  if (main?.kind === 'system' && goal.prompt === '<%- session.reply.assist.goal %>') {
    if (goal.enabled) main.prompt += "<% if (session.reply.assist.goal.trim()) { %>\n\n当前目标：<%- session.reply.assist.goal %><% } %>";
    config.nodes = nodes.filter(node => node !== goal);
  } else {
    // Keep authored EJS and its position relative to shared declarations.
    goal.kind = 'custom';
  }
  return config;
});

const sharedValue = z.object({ name: z.string().trim().min(1), description: z.string().nullable().default(null) });
const narrative = sharedValue.extend({ type: z.literal('narrative'), config: narrativeConfigSchema }).strict();
const replyAssist = sharedValue.extend({ type: z.literal('reply_assist'), config: replyConfigSchema }).strict();

export const presetDocumentSchema = z.discriminatedUnion('type', [narrative, replyAssist]);
export type PresetDocument = z.output<typeof presetDocumentSchema>;
const localBinding = { apiModelConfigId: z.string().trim().min(1).nullable().default(null) };
export const presetValueSchema = z.discriminatedUnion('type', [
  narrative.extend(localBinding), replyAssist.extend(localBinding),
]);

export type NarrativePresetConfig = z.infer<typeof narrativeConfigSchema>;
export type PresetNode = z.infer<typeof presetNodeSchema>;
