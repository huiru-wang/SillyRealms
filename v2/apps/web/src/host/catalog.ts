import { api, list, submit } from './api.js'
import type {
  Status,
  Revision,
  Definition,
  ModelConfig,
  Credential,
  ModelInfo,
  Thread,
  ToolInfo,
} from '@sr/protocol'

export async function catalog() {
  const [agents, models, providers, credentials, tools, threads, runs] = await Promise.all([
    list<Revision<Definition>>('agents'),
    list<Revision<ModelConfig>>('model-configs'),
    api<ModelInfo[]>('models'),
    api<Credential[]>('credentials'),
    api<ToolInfo[]>('tools'),
    list<Thread>('threads'),
    list<{
      id: string
      status: Status
      createdAt: number
      agentId: string | null
      threadId: string | null
    }>('runs'),
  ])
  return { agents, models, providers, credentials, tools, threads, runs }
}
export type Catalog = Awaited<ReturnType<typeof catalog>>
export const empty: Catalog = {
  agents: [],
  models: [],
  providers: [],
  credentials: [],
  tools: [],
  threads: [],
  runs: [],
}
export function blankAgent(): Definition {
  return {
    id: crypto.randomUUID(),
    name: '',
    description: '',
    nodes: [
      { id: 'guide', type: 'template', role: 'system', content: '根据用户的问题，给出清晰、准确的回答。' },
      { id: 'past', type: 'history', lastRuns: 4 },
      { id: 'now', type: 'input' },
    ],
    tools: [],
    contextStrategy: { compression: 'trim' },
  }
}
export function blankModel(): ModelConfig {
  return {
    id: crypto.randomUUID(),
    name: '',
    providerId: 'fixture',
    modelId: 'scripted',
    credentialRef: 'fixture-local',
    config: { maxOutputTokens: 1024, temperature: 0, thinkingLevel: 'off' },
  }
}
export const save = <T extends { id: string }>(
  path: string,
  value: T,
  revision: number,
  archived = false,
) =>
  api<Revision<T>>(
    path + (revision ? '/' + value.id : ''),
    { value, revision, archived },
    revision ? 'PUT' : 'POST',
  )
export const createThread = () => api<Thread>('threads', {})
export const testDraft = (
  definition: Definition,
  modelConfigId: string,
  input: string,
  requestId: string,
) => submit({ definition, modelConfigId, input, requestId })
export async function seed(c: Catalog) {
  const model =
    c.models.find((r) => r.value.providerId === 'fixture' && !r.archived) ??
    (await save('model-configs', { ...blankModel(), name: '本地演示' }, 0))
  const agent =
    c.agents.find((r) => r.value.name === '菜单助手' && r.value.tools.includes('lookup') && !r.archived) ??
    (await save('agents', { ...blankAgent(), name: '菜单助手', tools: ['lookup'] }, 0))
  return { agent: agent.id, model: model.id }
}

export const validateImport = (path: string, value: unknown) => api(path + '?validateOnly=1', { value })
