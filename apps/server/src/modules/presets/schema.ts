import { z } from 'zod';
import { parsePromptTemplate } from '../../lib/prompt-template.js';

export const systemNodeIds = ['main', 'characterInfo', 'worldInfo', 'worldState', 'chatHistory', 'userInput'] as const;
export const postprocessNodeIds = ['stateUpdate', 'actionSuggestions', 'characterSprite'] as const;
const builtinIds: readonly string[] = [...systemNodeIds, ...postprocessNodeIds];
export const systemVariableNames = [
  'system.language', 'user.name', 'user.id', 'world.lore',
  'history.summary', 'history.messages', 'input.text', 'state.message', 'state.session', 'state.global',
] as const;

export const presetNodeSchema = z.object({
  id: z.string().trim().min(1).refine(id => id !== 'personaInfo', '用户信息已合并至角色信息'),
  name: z.string().trim().min(1),
  kind: z.enum(['system', 'postprocess', 'text']),
  role: z.enum(['system', 'user', 'assistant', 'auto']),
  enabled: z.boolean(),
  prompt: z.string(),
}).strict();

const configShape = z.object({
  schemaVersion: z.literal(2),
  nodes: z.array(presetNodeSchema),
  contextStrategy: z.object({
    strategy: z.enum(['rolling_summary', 'sliding_window']),
    maxContextTokens: z.number().int().min(2).max(Number.MAX_SAFE_INTEGER),
    maxOutputTokens: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    summaryPrompt: z.string(),
  }).strict(),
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
  for (const id of systemNodeIds) {
    const node = nodes.find(item => item.id === id);
    if (!node || node.kind !== 'system' || !node.enabled) invalid('缺少必须启用的系统节点：' + id);
  }
  for (const [index, node] of nodes.entries()) {
    const reserved = builtinIds.includes(node.id);
    const expectedKind = (systemNodeIds as readonly string[]).includes(node.id) ? 'system' : 'postprocess';
    const expectedRole = node.id === 'chatHistory' ? 'auto' : node.id === 'userInput' ? 'user' : 'system';
    if (reserved && (node.kind !== expectedKind || node.role !== expectedRole))
      invalid('系统节点的类型和消息角色不可改变：' + node.id, ['nodes', index]);
    if (!reserved && (node.kind !== 'text' || node.role === 'auto'))
      invalid('自定义节点必须使用 text 类型及 system/user/assistant 消息角色', ['nodes', index]);

    try { parsePromptTemplate(node.prompt, systemVariableNames); }
    catch (error) {
      invalid(error instanceof Error ? error.message : '提示词模板无效', ['nodes', index, 'prompt']);
    }
  }

  const actual = nodes.filter(node => node.kind === 'system').map(node => node.id);
  if (JSON.stringify(actual) !== JSON.stringify(systemNodeIds))
    invalid('系统节点必须保持既定相对顺序；能力节点和自定义节点可以插入任意位置');
});

const replyNodeIds = ['main', 'sessionGoal', 'characterInfo', 'worldInfo', 'currentState', 'chatHistory'];
export const replyVariableNames = ['system.language', 'user.name', 'user.id', 'world.lore',
  'history.summary', 'history.messages', 'state.message', 'state.session', 'state.global', 'session.reply.assist.goal'] as const;

const replyConfigSchema = configShape.extend({
  contextStrategy: configShape.shape.contextStrategy.omit({ maxContextTokens: true }).extend({ strategy: z.literal('sliding_window'), summaryPrompt: z.literal('').default('') }),
}).superRefine(({ nodes }, context) => {
  const invalid = (message: string, path: (string | number)[] = ['nodes']) => context.addIssue({ code: 'custom', message, path });
  if (new Set(nodes.map(node => node.id)).size !== nodes.length) invalid('节点 ID 不能重复');
  if (nodes.filter(node => node.kind === 'system').map(node => node.id).join(',') !== replyNodeIds.join(',')) invalid('帮答系统节点顺序无效');
  for (const [index, node] of nodes.entries()) {
    if (replyNodeIds.includes(node.id)) {
      if (node.kind !== 'system' || node.role !== (node.id === 'chatHistory' ? 'auto' : 'system')) invalid('帮答系统节点角色无效');
    } else if (builtinIds.includes(node.id) || node.kind !== 'text' || node.role === 'auto') invalid('帮答自定义节点无效');
    if (node.id === 'main' && !node.enabled) invalid('帮答主提示词必须启用');
    try { parsePromptTemplate(node.prompt, replyVariableNames); } catch (error) { invalid(error instanceof Error ? error.message : '提示词模板无效', ['nodes', index, 'prompt']); }
  }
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
