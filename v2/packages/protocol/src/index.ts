export type Role = 'system' | 'assistant' | 'user'
export type PromptNode = { id: string; name?: string; enabled?: boolean } & (
  | { type: 'template'; role: Role; content: string }
  | { type: 'history'; lastRuns?: number }
  | { type: 'input' | 'messages' | 'summary' }
)
export interface Definition {
  id: string
  name: string
  description?: string
  nodes: PromptNode[]
  tools: string[]
  contextStrategy: {
    compression: 'trim' | 'extract' | 'rolling_summary'
    summaryPrompt?: string
    maxHistoryRuns?: number
    maxInputTokens?: number
    excerptTokens?: number
  }
}
export type Thinking = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export interface ModelConfig {
  id: string
  name: string
  providerId: string
  modelId: string
  credentialRef: string
  config: { temperature?: number; thinkingLevel?: Thinking; maxOutputTokens: number }
}
export type Revision<T> = { id: string; revision: number; archived: boolean; value: T }
export type ModelInfo = {
  providerId: string
  modelId: string
  name: string
  contextWindow: number
  maxTokens: number
  levels: Thinking[]
}
export type Credential = { id: string; name: string; providerId: string; configured: boolean }
export type ToolInfo = {
  name: string
  label: string
  description: string
  parameters: object
  display?: { title: string; mode: string }
}
export type RunInput = {
  requestId: string
  modelConfigId: string
  threadId?: string
  expectedHead?: string | null
  input?: string
  messages?: { role: Role; content: string }[]
  regenerateFrom?: string
} & ({ agentId: string; definition?: never } | { definition: Definition; agentId?: never })
export type Status = 'running' | 'completed' | 'cancelled' | 'failed'
export type Receipt = { runId: string; requestId: string | null; status: Status }
export type Usage = {
  input: number
  output: number
  totalTokens: number
  cacheRead: number
  cacheWrite: number
  reasoning?: number
  cacheWrite1h?: number
  cost: { total: number; totalFromProvider?: boolean }
}
export type PublicEvent = {
  offset: number
  runSeq: number
  runId: string | null
  threadId: string | null
  type: string
  timestamp: number
  data: Record<string, unknown>
}
export interface PublicEntry {
  id: string
  seq: number
  type: 'message' | 'compaction'
  timestamp: number
  message?: {
    role: Role | 'toolResult'
    content: string
    toolCallId?: string
    toolName?: string
    isError?: boolean
    calls?: { id: string; name: string; args: unknown }[]
    stopReason?: string
  }
  summary?: string
}
export interface RunView extends Receipt {
  threadId: string | null
  previousRunId: string | null
  input: string
  agentId: string | null
  modelConfigId: string
  usage: Usage | null
  usageStatus?: 'complete' | 'partial' | 'unknown'
  error: string | null
  entries: PublicEntry[]
  data: object
  createdAt: number
  completedAt: number | null
  partialText: string
  thinking: string
  toolCalls: { assistantEntryId: string; callId: string; name: string; status: string }[]
}
export type RunListItem = Pick<RunView, 'status' | 'createdAt' | 'agentId' | 'threadId' | 'usage'> & {
  id: string
}
export type Page<T> = { items: T[]; nextCursor: string | null }
export type Thread = { id: string; headRunId: string | null; createdAt: number; title: string }
export type History = {
  runs: RunView[]
  nextCursor: string | null
  initialMessages?: { role: Role; content: string }[]
}
export type View = {
  totals: { usage: Usage | null; runs: number; incomplete: boolean }
  threadId: string
  headRunId: string | null
  cursor: number
  history: History
  activeRun: RunView | null
  lastRun: RunView | null
}
export type Detail = RunView & {
  cursor: number
  diagnostics?: {
    revisions: { agent: number | null; model: number }
    agent: string
    model: string
    aliases: unknown
    tools: unknown
    ranges: unknown
    messages: unknown
    events: PublicEvent[]
  }
}
export const eventName = 'agent'
export function isReceipt(r: unknown): r is Receipt {
  return (
    !!r &&
    typeof r === 'object' &&
    'runId' in r &&
    typeof r.runId === 'string' &&
    'status' in r &&
    ['running', 'completed', 'cancelled', 'failed'].includes(String(r.status)) &&
    'requestId' in r &&
    (r.requestId === null || typeof r.requestId === 'string')
  )
}
export function isEvent(e: unknown): e is PublicEvent {
  return (
    !!e &&
    typeof e === 'object' &&
    'offset' in e &&
    Number.isSafeInteger(e.offset) &&
    'runSeq' in e &&
    Number.isSafeInteger(e.runSeq) &&
    'type' in e &&
    typeof e.type === 'string' &&
    'runId' in e &&
    typeof e.runId === 'string' &&
    'data' in e &&
    !!e.data &&
    typeof e.data === 'object'
  )
}
