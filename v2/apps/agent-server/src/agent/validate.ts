import type { AgentDefinition, AgentRequest, ModelConfig } from './types.js'

export class Fault extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message)
  }
}
export function check(value: unknown, field: string, status = 400): asserts value {
  if (!value) throw new Fault(field, status)
}
export function fields(o: object, allowed: string) {
  check(o && typeof o === 'object' && !Array.isArray(o), 'expected_object')
  const keys = allowed.split(' ')
  for (const key of Object.keys(o)) check(keys.includes(key), 'unexpected_field.' + key)
}
export function key(s: string, field = 'id') {
  check(typeof s === 'string' && /^[\w.:-]{1,128}$/.test(s) && !(s in Object.prototype), field)
}
function positive(n: unknown, field: string) {
  check(Number.isSafeInteger(n) && Number(n) > 0, field)
}
function base(o: AgentDefinition | ModelConfig) {
  key(o.id)
  check(typeof o.name === 'string' && o.name.trim(), 'name')
}
export function validateAgent(a: AgentDefinition) {
  fields(a, 'id name nodes tools contextStrategy description')
  base(a)
  check(a.description === undefined || typeof a.description === 'string', 'description')
  check(Array.isArray(a.nodes) && a.nodes.length > 0, 'nodes')
  const ids = new Set<string>()
  for (const n of a.nodes) {
    check(n && ['input', 'template', 'history', 'messages', 'summary'].includes(n.type), 'nodes.type')
    fields(
      n,
      'id name enabled type ' +
        (n.type === 'template' ? 'role content' : n.type === 'history' ? 'lastRuns' : ''),
    )
    key(n.id, 'nodes.id')
    check(!ids.has(n.id), 'duplicate_node.' + n.id)
    ids.add(n.id)
    check(n.name === undefined || typeof n.name === 'string', 'nodes.name')
    check(n.enabled === undefined || typeof n.enabled === 'boolean', 'nodes.enabled')
    if (n.type === 'template') validateText(n)
    if (n.type === 'history' && n.lastRuns !== undefined && n.lastRuns !== 0)
      positive(n.lastRuns, 'lastRuns')
  }
  check(Array.isArray(a.tools) && new Set(a.tools).size === a.tools.length, 'tools')
  for (const t of a.tools) key(t, 'tools')
  const s = a.contextStrategy
  fields(s, 'compression maxInputTokens maxHistoryRuns excerptTokens summaryPrompt')
  check(
    s.compression === 'trim' ||
      (s.compression === 'rolling_summary' &&
        a.nodes.some((n) => n.type === 'summary' && n.enabled !== false)) ||
      (s.compression === 'extract' &&
        a.nodes.some((n) => n.type === 'summary' && n.enabled !== false) &&
        s.excerptTokens),
    'compression',
  )
  if (s.summaryPrompt !== undefined)
    check(typeof s.summaryPrompt === 'string' && s.summaryPrompt.trim(), 'summaryPrompt')
  for (const [k, v] of Object.entries(s))
    if (k !== 'summaryPrompt' && k !== 'compression' && !(k === 'maxHistoryRuns' && v === 0)) positive(v, k)
}
function validateText(m: { role: string; content: string }) {
  check(['user', 'assistant', 'system'].includes(m.role) && typeof m.content === 'string', 'message')
}
export function validateModel(m: ModelConfig, importing = false) {
  fields(m, 'id name providerId modelId credentialRef config')
  base(m)
  key(m.providerId, 'providerId')
  if (importing) check(!('credentialRef' in m), 'credentialRef')
  else key(m.credentialRef, 'credentialRef')
  check(typeof m.modelId === 'string' && m.modelId.trim(), 'modelId')
  fields(m.config, 'temperature thinkingLevel maxOutputTokens')
  const { temperature, thinkingLevel, maxOutputTokens } = m.config
  positive(maxOutputTokens, 'maxOutputTokens')
  if (temperature !== undefined)
    check(Number.isFinite(temperature) && temperature >= 0 && temperature <= 2, 'temperature')
  if (thinkingLevel !== undefined)
    check(
      ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(thinkingLevel),
      'thinkingLevel',
    )
}
export function validateRequest(q: AgentRequest) {
  fields(q, 'agentId definition modelConfigId input messages threadId submission')
  check((q.agentId !== undefined) !== (q.definition !== undefined), 'definition_source')
  if (q.agentId !== undefined) key(q.agentId, 'agentId')
  else validateAgent(q.definition!)
  key(q.modelConfigId, 'modelConfigId')
  if (q.threadId !== undefined) key(q.threadId, 'threadId')
  if (q.input !== undefined) check(typeof q.input === 'string', 'input')
  if (q.messages !== undefined) {
    check(Array.isArray(q.messages), 'messages')
    for (const m of q.messages) {
      fields(m, 'role content')
      validateText(m)
    }
  }
  if (q.submission !== undefined) {
    const s = q.submission
    fields(s, 'requestId digest expectedHead regenerateFrom')
    key(s.requestId, 'requestId')
    check(typeof s.digest === 'string' && s.digest, 'digest')
    check(
      q.threadId
        ? s.expectedHead === null || typeof s.expectedHead === 'string'
        : s.expectedHead === undefined && s.regenerateFrom === undefined,
      'expectedHead',
    )
    if (s.regenerateFrom !== undefined) key(s.regenerateFrom)
  }
}
export function freeze<T>(x: T): T {
  if (x && typeof x === 'object' && !Object.isFrozen(x)) {
    Object.freeze(x)
    for (const v of Object.values(x)) freeze(v)
  }
  return x
}
