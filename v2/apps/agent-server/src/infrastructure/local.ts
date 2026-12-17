import { setTimeout as delay } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'
import {
  createAssistantMessageEventStream,
  getCurrentTools,
  type Model,
  type Message,
  type AssistantMessage,
  type TranscriptContext,
} from '@earendil-works/pi-ai'
import type { Binding } from '../agent/runtime.js'
import { textOf } from '../agent/context.js'
import { zero } from '../agent/usage.js'
import type { AgentDefinition, ModelConfig, ToolDefinition } from '../agent/types.js'

export const localModel: Model<string> = {
  id: 'scripted',
  provider: 'fixture',
  name: '本地演示',
  api: 'fixture',
  baseUrl: '',
  input: ['text'],
  cost: zero().cost,
  reasoning: true,
  maxTokens: 4096,
  contextWindow: 16384,
}
export const menu: AgentDefinition = {
  id: 'menu',
  name: '菜单助手',
  nodes: [
    { id: 'guide', type: 'template', role: 'system', content: '根据菜单回答问题。' },
    { id: 'past', type: 'history', lastRuns: 4 },
    { id: 'now', type: 'input' },
  ],
  tools: ['lookup'],
  contextStrategy: { compression: 'trim', maxHistoryRuns: 8 },
}
export const localConfig: ModelConfig = {
  id: 'local',
  providerId: 'fixture',
  modelId: 'scripted',
  credentialRef: 'fixture-local',
  name: '本地演示',
  config: { temperature: 0.4, thinkingLevel: 'low', maxOutputTokens: 128 },
}
export function lookup(ms = 0): ToolDefinition {
  return {
    name: 'lookup',
    label: '查询资料',
    description: '按 ID 查询菜单或列车时刻',
    parameters: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
      additionalProperties: false,
    },
    async execute(args, { signal }) {
      if (ms) await delay(ms, null, { signal })
      const text =
        args.id === 'menu'
          ? '牛肉面 20 元'
          : args.id === 'train'
            ? 'G12 · 08:30 出发，10:05 抵达'
            : '未找到资料'
      return {
        content: [{ type: 'text', text }],
        isError: text === '未找到资料',
        details: { private: 'lookup-internal' },
      }
    },
  }
}
export function answer(ctx: TranscriptContext): AssistantMessage {
  const messages = ctx.messages
  const i = messages.map((m) => m.role).lastIndexOf('user')
  const input = i < 0 ? '' : textOf(messages[i])
  const tools = getCurrentTools(messages)
  const results = messages.slice(i + 1).filter((m) => m.role === 'toolResult')
  const previous = messages.slice(0, i).some((m) => m.role === 'toolResult')
  const train = /列车|车次|行程/.test(input)
  const query =
    tools.some((t) => t.name === 'lookup') &&
    (train || /菜单|牛肉面/.test(input)) &&
    results.length < (train ? 2 : 1)
  const text = results.length
    ? results.map(textOf).join('，')
    : previous && /两份/.test(input)
      ? '40 元。'
      : input === '简答'
        ? '好。'
        : '已收到「' + input + '」。当前使用本地演示，试试输入“看看菜单”。'
  const [n, out] = query ? [120, 10] : results.length ? [180, 20] : previous ? [40, 5] : [8, 2]
  return {
    role: 'assistant',
    api: 'fixture',
    provider: 'fixture',
    model: 'scripted',
    timestamp: Date.now(),
    content: query
      ? [
          {
            type: 'toolCall',
            id: randomUUID(),
            name: 'lookup',
            arguments: { id: train ? 'train' : 'menu' },
          },
        ]
      : [{ type: 'text', text }],
    stopReason: query ? 'toolUse' : 'stop',
    usage: { ...zero(), input: n, output: out, totalTokens: n + out },
  }
}
export function localBinding(
  ms = 0,
  respond: (ctx: TranscriptContext, signal?: AbortSignal) => Promise<AssistantMessage> = async (c) =>
    answer(c),
): Binding {
  return {
    model: localModel,
    visibleThinking: true,
    stream(_model, ctx, opts) {
      const stream = createAssistantMessageEventStream()
      const signal = opts?.signal
      void (async () => {
        const message = await respond(ctx, signal)
        stream.push({ type: 'start', partial: message })
        for (const [contentIndex, block] of message.content.entries()) {
          if (block.type !== 'text') continue
          for (const delta of block.text.match(/.{1,3}/gsu) ?? []) {
            if (ms) await delay(ms, null, { signal })
            stream.push({ type: 'text_delta', contentIndex, delta, partial: message })
          }
        }
        const reason = message.stopReason
        if (reason === 'aborted' || reason === 'error')
          stream.push({ type: 'error', reason, error: message })
        else if (reason !== 'pending') stream.push({ type: 'done', reason, message })
        else throw Error()
      })().catch(() => {
        const reason = signal?.aborted ? 'aborted' : 'error'
        stream.push({
          type: 'error',
          reason,
          error: {
            role: 'assistant',
            api: 'fixture',
            provider: 'fixture',
            model: 'scripted',
            content: [],
            timestamp: Date.now(),
            stopReason: reason,
            usage: zero(),
          },
        })
      })
      return stream
    },
  }
}
