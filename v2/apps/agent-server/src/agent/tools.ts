import { createHash } from 'node:crypto'
import type { AgentTool } from '@earendil-works/pi-agent-core'
import type { JsonObject } from '@earendil-works/pi-ai'
import type { RunScope, ToolDefinition } from './types.js'
import { check, key } from './validate.js'

export function registry(definitions: ToolDefinition[]) {
  const map = new Map<string, ToolDefinition>()
  for (const tool of definitions) {
    key(tool.name, 'tool.name')
    check(
      !map.has(tool.name) && tool.description && tool.label && typeof tool.execute === 'function',
      'invalid_tool.' + tool.name,
    )
    check(
      tool.parameters.type === 'object' &&
        tool.parameters.additionalProperties === false &&
        !JSON.stringify(tool.parameters).includes('"$ref"'),
      'invalid_schema',
    )
    const { execute, ...meta } = tool
    map.set(tool.name, { ...structuredClone(meta), execute })
  }
  return map
}
export function alias(id: string) {
  return /^[a-zA-Z0-9_-]{1,64}$/.test(id)
    ? id
    : 't_' + createHash('sha256').update(id).digest('hex').slice(0, 24)
}
export function bind(
  scope: RunScope,
  tools: Map<string, ToolDefinition>,
  timeout: number,
  locate: (id: string) => { assistantEntryId: string; turnIndex: number; position: number },
  unknown: (id: string) => void,
): AgentTool[] {
  const names = new Set<string>()
  return scope.agent.tools.map((id) => {
    const t = tools.get(id),
      name = alias(id)
    check(t && !names.has(name), 'unavailable_tool.' + id)
    names.add(name)
    return {
      name,
      label: t.label,
      description: t.description,
      parameters: structuredClone(t.parameters),
      async execute(callId, args) {
        scope.signal.throwIfAborted()
        const clock = AbortSignal.timeout(timeout)
        const signal = AbortSignal.any([scope.signal, clock])
        try {
          const output = await Promise.race([
            t.execute(structuredClone(args) as JsonObject, { ...scope, signal, callId, ...locate(callId) }),
            new Promise<never>((_, reject) =>
              clock.addEventListener('abort', () => reject(clock.reason), { once: true }),
            ),
          ])
          const { content, isError, usage, details } = output
          check(
            content.every((c) => c.type === 'text' && typeof c.text === 'string'),
            'invalid_result',
          )
          if (Buffer.byteLength(JSON.stringify(output)) > 262144)
            return {
              content: [{ type: 'text', text: 'result_too_large' }],
              details: null,
              isError: true,
              usage,
            }
          return { content, isError, usage, details: details ?? null }
        } catch {
          if (signal.aborted) unknown(callId)
          return { content: [{ type: 'text', text: 'tool_failed' }], details: null, isError: true }
        }
      },
    }
  })
}
