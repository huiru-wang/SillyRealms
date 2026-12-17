import type { AgentMessage, ThinkingLevel } from '@earendil-works/pi-agent-core'
import type { JsonObject, JsonValue, Usage } from '@earendil-works/pi-ai'

export type ContextVariables = Record<string, JsonValue>
export interface ContextProvider {
  id: string
  version?: string
  resolve(scope: RunScope): Promise<ContextVariables>
}
export type PromptNode = { id: string; name?: string; enabled?: boolean } & (
  | { type: 'template'; role: 'system' | 'user' | 'assistant'; content: string }
  | { type: 'input' }
  | { type: 'messages' }
  | { type: 'history'; lastRuns?: number }
  | { type: 'summary' }
)
export interface ContextStrategy {
  maxInputTokens?: number
  maxHistoryRuns?: number
  compression: 'trim' | 'extract' | 'rolling_summary'
  summaryPrompt?: string
  excerptTokens?: number
}
export interface AgentDefinition {
  id: string
  name: string
  description?: string
  nodes: PromptNode[]
  tools: string[]
  contextStrategy: ContextStrategy
}

export interface ModelConfig {
  id: string
  name: string
  providerId: string
  modelId: string
  credentialRef: string
  config: {
    temperature?: number
    thinkingLevel?: ThinkingLevel
    maxOutputTokens: number
  }
}
export type Schema = JsonObject & { type: 'object' }
export type ToolDisplay = { title: string; mode: 'compact' | 'expanded' }
export type ToolResult = {
  content: Array<{ type: 'text'; text: string }>
  details?: JsonValue
  isError: boolean
  usage?: Usage
}

export interface PublicModelInfo {
  id: string
  name: string
  providerId: string
  modelId: string
}

export interface RunScope {
  runId: string
  threadId: string | null
  previousRunId: string | null
  input: string
  agent: Readonly<AgentDefinition>
  model: Readonly<PublicModelInfo>
  data: Readonly<JsonObject>
  signal: AbortSignal
}

export type ToolExecutor = (
  args: JsonObject,
  scope: RunScope & {
    assistantEntryId: string
    callId: string
    turnIndex: number
    position: number
  },
) => Promise<ToolResult>

export interface ToolDefinition {
  name: string
  label: string
  description: string
  parameters: Schema
  execute: ToolExecutor
  display?: ToolDisplay
}
export type InputMessage = { role: 'system' | 'user' | 'assistant'; content: string }

export type AgentRequest = {
  submission?: { requestId: string; digest: string; expectedHead?: string | null; regenerateFrom?: string }
  modelConfigId: string
  threadId?: string
  input?: string
  messages?: InputMessage[]
} & ({ agentId: string; definition?: never } | { definition: AgentDefinition; agentId?: never })

export type RunStatus = 'running' | 'completed' | 'failed' | 'cancelled'
export type UsageStatus = 'complete' | 'partial' | 'unknown'

export interface AgentResult {
  runId: string
  status: Exclude<RunStatus, 'running'>
  text: string
  usage: Usage | null
  usageStatus: UsageStatus
  error: string | null
}

export interface Thread {
  createdAt: number
  initialMessages: InputMessage[]
  initialData: JsonObject
  id: string
  headRunId: string | null
}

export interface ContextWindow {
  key: string
  firstKeptEntryId: string
  compactionId?: string
  retainedInputEntryId?: string
}

export interface Run {
  window?: ContextWindow
  inputEntryId?: string
  requestId: string | null
  digest?: string
  expectedHead?: string | null
  input: string
  messages: InputMessage[]
  definition: AgentDefinition
  model: Omit<ModelConfig, 'credentialRef'>
  revisions: { agent: number | null; model: number }
  snapshot?: JsonObject
  id: string
  threadId: string | null
  previousRunId: string | null
  agentId: string | null
  modelConfigId: string
  status: RunStatus
  data: JsonObject
  usage: Usage | null
  error: string | null
  createdAt: number
  completedAt: number | null
}

export interface EntryBase {
  id: string
  runId: string
  seq: number
  timestamp: number
}

export type MessageEntry = EntryBase & { type: 'message'; message: AgentMessage }
export type CompactionEntry = EntryBase & {
  type: 'compaction'
  summary: string
  firstKeptEntryId: string
  retainedInputEntryId?: string
  tokensBefore: number
  usage?: Usage
}
export type Entry = MessageEntry | CompactionEntry
export type RunRecord = { run: Run; entries: Entry[]; usageStatus?: UsageStatus }
