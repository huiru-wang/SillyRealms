import { useState } from 'react'
import type { Definition, ModelConfig, PromptNode, Revision, Role, Thinking } from '@sr/protocol'
import { blankAgent, blankModel, validateImport, save, testDraft, type Catalog } from './host/catalog.js'
import { failure, HttpError } from './host/api.js'

type Item = Definition | ModelConfig
type Props = {
  agents: boolean
  c: Catalog
  modelId: string
  refresh: () => void
  report: (s: string) => void
  inspect: (id: string) => void
  dirty: (v: boolean) => void
}
const nodeLabels = {
  template: '模板',
  history: '历史',
  messages: '补充消息',
  input: '当前输入',
  summary: '摘要',
}
function Editor({ agent, change, c }: { agent: Definition; change: (a: Definition) => void; c: Catalog }) {
  const { nodes, contextStrategy: s } = agent
  function replace(i: number, n: PromptNode) {
    change({ ...agent, nodes: nodes.map((item, j) => (i === j ? n : item)) })
  }
  function move(i: number, j: number) {
    const next = nodes.slice()
    next.splice(j, 0, ...next.splice(i, 1))
    change({ ...agent, nodes: next })
  }
  return (
    <>
      <label>
        描述
        <input
          value={agent.description ?? ''}
          onChange={(e) => change({ ...agent, description: e.target.value })}
        />
      </label>
      <h3>提示词节点</h3>
      {nodes.map((n, i) => (
        <div
          key={n.id}
          className="node"
          draggable
          onDragStart={(e) => e.dataTransfer.setData('node', String(i))}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            const id = e.dataTransfer.getData('node')
            if (id) move(+id, i)
          }}
        >
          <div className="row">
            <input
              type="checkbox"
              aria-label="启用节点"
              checked={n.enabled !== false}
              onChange={(e) => replace(i, { ...n, enabled: e.target.checked })}
            />
            <strong>{nodeLabels[n.type]}</strong>
            <small title={n.id}>{n.name || n.id.slice(0, 10)}</small>
            <span className="space" />
            <button disabled={!i} onClick={() => move(i, i - 1)} aria-label="上移">
              ↑
            </button>
            <button disabled={i === nodes.length - 1} onClick={() => move(i, i + 1)} aria-label="下移">
              ↓
            </button>
            <button onClick={() => change({ ...agent, nodes: nodes.filter((x) => x !== n) })}>移除</button>
          </div>
          {n.type === 'template' && (
            <>
              <select
                aria-label="消息角色"
                value={n.role}
                onChange={(e) => replace(i, { ...n, role: e.target.value as Role })}
              >
                {['system', 'user', 'assistant'].map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
              <textarea
                aria-label="模板正文"
                rows={3}
                value={n.content}
                onChange={(e) => replace(i, { ...n, content: e.target.value })}
              />
              <small>支持 EJS，例如 {'<%- input %>'}</small>
            </>
          )}
          {n.type === 'history' && (
            <label>
              最近轮数
              <input
                type="number"
                min={0}
                value={n.lastRuns ?? ''}
                onChange={(e) =>
                  replace(i, { ...n, lastRuns: e.target.value === '' ? undefined : +e.target.value })
                }
              />
            </label>
          )}
        </div>
      ))}
      <div className="row wrap">
        {Object.entries(nodeLabels).map(([type, name]) => (
          <button
            key={type}
            onClick={() => {
              const id = crypto.randomUUID()
              const node: PromptNode =
                type === 'template'
                  ? { id, type, role: 'system', content: '' }
                  : { id, type: type as 'input' | 'messages' | 'history' | 'summary' }
              change({ ...agent, nodes: [...nodes, node] })
            }}
          >
            ＋ {name}
          </button>
        ))}
      </div>
      <h3>上下文策略</h3>
      <div className="grid">
        <label>
          超出窗口时
          <select
            value={s.compression}
            onChange={(e) =>
              change({
                ...agent,
                contextStrategy: { ...s, compression: e.target.value as typeof s.compression },
              })
            }
          >
            <option value="trim">移除最早整轮</option>
            <option value="rolling_summary">模型滚动摘要</option>
            <option value="extract">节选至摘要节点</option>
          </select>
        </label>
        {s.compression === 'rolling_summary' && (
          <label>
            摘要指令（可选）
            <textarea
              value={s.summaryPrompt ?? ''}
              placeholder="合并旧摘要，保留事实、决定和待办"
              onChange={(e) =>
                change({ ...agent, contextStrategy: { ...s, summaryPrompt: e.target.value || undefined } })
              }
            />
          </label>
        )}
        {(
          [
            ['maxHistoryRuns', '历史轮数上限'],
            ['maxInputTokens', '输入 Token 上限'],
            ['excerptTokens', '节选 Token'],
          ] as const
        )
          .filter(([key]) => key !== 'excerptTokens' || s.compression === 'extract')
          .map(([key, title]) => (
            <label key={key}>
              {title}
              <input
                type="number"
                min={key === 'maxHistoryRuns' ? 0 : 1}
                placeholder="平台默认"
                value={s[key] ?? ''}
                onChange={(e) =>
                  change({
                    ...agent,
                    contextStrategy: { ...s, [key]: e.target.value === '' ? undefined : +e.target.value },
                  })
                }
              />
            </label>
          ))}
      </div>
      {s.compression === 'rolling_summary' && (
        <p>使用当前模型生成摘要，消耗计入本轮。建议把摘要节点放在历史节点前。</p>
      )}
      <h3>可用工具</h3>
      {c.tools.map((t) => (
        <details key={t.name}>
          <summary>
            <input
              type="checkbox"
              aria-label={t.name}
              checked={agent.tools.includes(t.name)}
              onChange={(e) =>
                change({
                  ...agent,
                  tools: e.target.checked
                    ? [...agent.tools, t.name]
                    : agent.tools.filter((k) => k !== t.name),
                })
              }
            />
            {t.label} · {t.name}
          </summary>
          <p>{t.description}</p>
          <pre>{JSON.stringify(t.parameters, null, 2)}</pre>
        </details>
      ))}
    </>
  )
}
function ModelEditor({
  model: m,
  change,
  c,
}: {
  model: ModelConfig
  change: (m: ModelConfig) => void
  c: Catalog
}) {
  const p = c.providers.find((p) => p.modelId === m.modelId && p.providerId === m.providerId)
  return (
    <>
      <label>
        供应商与模型
        <select
          value={p ? c.providers.indexOf(p) : ''}
          onChange={(e) => {
            const provider = c.providers[+e.target.value]
            change({
              ...m,
              providerId: provider.providerId,
              modelId: provider.modelId,
              credentialRef: '',
              config: { ...m.config, thinkingLevel: 'off' },
            })
          }}
        >
          <option disabled value="">
            选择模型
          </option>
          {c.providers.map((r, i) => (
            <option key={i} value={i}>
              {r.providerId} · {r.name}
            </option>
          ))}
        </select>
      </label>
      <small>
        上下文窗口 {p?.contextWindow} · 输出上限 {p?.maxTokens} Token
      </small>
      <label>
        服务端凭据
        <select value={m.credentialRef} onChange={(e) => change({ ...m, credentialRef: e.target.value })}>
          <option value="">选择凭据</option>
          {c.credentials
            .filter((r) => r.providerId === m.providerId)
            .map((r) => (
              <option disabled={!r.configured} value={r.id} key={r.id}>
                {r.name}
                {!r.configured ? '（未配置）' : ''}
              </option>
            ))}
        </select>
      </label>
      <div className="grid">
        <label>
          温度
          <input
            type="number"
            min={0}
            max={2}
            step={0.1}
            value={m.config.temperature ?? ''}
            onChange={(e) =>
              change({
                ...m,
                config: { ...m.config, temperature: e.target.value === '' ? undefined : +e.target.value },
              })
            }
          />
        </label>
        <label>
          思考等级
          <select
            value={m.config.thinkingLevel ?? 'off'}
            onChange={(e) =>
              change({ ...m, config: { ...m.config, thinkingLevel: e.target.value as Thinking } })
            }
          >
            {p?.levels.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
        </label>
        <label>
          最大输出 Token
          <input
            type="number"
            min={1}
            max={p?.maxTokens}
            value={m.config.maxOutputTokens}
            onChange={(e) => change({ ...m, config: { ...m.config, maxOutputTokens: +e.target.value } })}
          />
        </label>
      </div>
      <p>本地演示使用固定响应。连接真实模型请在服务端设置 SR_V2_MODEL、SR_V2_API_KEY 和服务地址。</p>
    </>
  )
}
export function CatalogPage({ agents, c, modelId, refresh, report, inspect, dirty }: Props) {
  const title = agents ? 'Agent' : '模型配置'
  const path = agents ? 'agents' : 'model-configs'
  const rows = agents ? c.agents : c.models
  const fresh = () => (agents ? blankAgent() : blankModel())
  const [item, set] = useState<Item>(fresh)
  const [revision, rev] = useState(0)
  const [changed, mark] = useState(false)
  const [message, note] = useState('')
  const [sample, input] = useState('看看菜单')
  const [model, select] = useState(modelId)
  const [running, busy] = useState(false)
  const [retry, remember] = useState<string>()
  const defaultKey = 'sr2.default.' + path
  const [favorite, fav] = useState(localStorage.getItem(defaultKey))
  function edit(v: Item) {
    set(v)
    dirty(true)
    mark(true)
    note('')
    remember(undefined)
  }
  function open(r?: Revision<Item>) {
    if (changed && !confirm('放弃未保存的改动？')) return
    set(r ? r.value : fresh())
    rev(r?.revision ?? 0)
    mark(false)
    dirty(false)
    note('')
    report('')
    remember(undefined)
  }
  async function persist(archived = false) {
    busy(true)
    try {
      const saved = await save(path, item, revision, archived)
      rev(saved.revision)
      mark(false)
      dirty(false)
      note(archived ? '已归档' : '已保存 · 修订 ' + saved.revision)
      report('')
      refresh()
    } catch (e) {
      report(failure(e))
    } finally {
      busy(false)
    }
  }
  function download() {
    const value = { ...item }
    if ('credentialRef' in value) Reflect.deleteProperty(value, 'credentialRef')
    const url = URL.createObjectURL(
      new Blob([JSON.stringify({ format: 'sr2/' + path + '/1', value }, null, 2)], {
        type: 'application/json',
      }),
    )
    const a = document.createElement('a')
    a.href = url
    a.download = item.name + '.json'
    a.click()
    URL.revokeObjectURL(url)
  }
  async function upload(file: File) {
    try {
      if (file.size > 524288) throw Error()
      const data = JSON.parse(await file.text())
      const v = data.value
      if (data.format !== 'sr2/' + path + '/1') throw Error()
      await validateImport(path, v)
      report('')
      if (changed && !confirm('放弃未保存的改动？')) return
      edit({ ...v, id: crypto.randomUUID(), ...(!agents ? { credentialRef: '' } : {}) })
      rev(0)
    } catch (e) {
      if (e instanceof HttpError) {
        report(failure(e))
        return
      }
      report('文件格式有误，请选择对应的 V2 JSON 文件。')
    }
  }
  async function run() {
    busy(true)
    const id = retry ?? crypto.randomUUID()
    try {
      const r = await testDraft(item as Definition, model, sample, id)
      remember(undefined)
      inspect(r.runId)
      refresh()
    } catch (e) {
      if (e instanceof Error && e.message === 'receipt_uncertain') remember(id)
      report(failure(e))
    } finally {
      busy(false)
    }
  }
  return (
    <section className="scroll">
      <div className="page">
        <h1>{title}管理</h1>
        <div className="row wrap">
          <button onClick={() => open()}>＋ 新建{title}</button>
          <label className="btn">
            导入 JSON
            <input
              hidden
              type="file"
              accept=".json"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void upload(f)
                e.target.value = ''
              }}
            />
          </label>
          {rows.map((r) => (
            <button key={r.id} className={r.id === item.id ? 'selected' : ''} onClick={() => open(r)}>
              {r.value.name}
              {r.archived ? ' · 已归档' : ''}
              {r.id === favorite ? ' · 默认' : ''}
            </button>
          ))}
        </div>
        <div className="toolbar row wrap">
          <button className="primary" disabled={running || !item.name.trim()} onClick={() => persist()}>
            保存{title}
          </button>
          <button
            onClick={() => {
              edit({ ...item, id: crypto.randomUUID(), name: item.name + ' 副本' })
              rev(0)
            }}
          >
            另存副本
          </button>
          <button onClick={download}>导出</button>
          {!!revision && (
            <>
              <button
                onClick={() => {
                  const v = favorite === item.id ? '' : item.id
                  fav(v)
                  localStorage.setItem(defaultKey, v)
                }}
              >
                {favorite === item.id ? '取消默认' : '设为默认'}
              </button>
              <button disabled={running || changed} onClick={() => persist(true)}>
                归档
              </button>
            </>
          )}
          <small role="status">{message}</small>
        </div>
        <label>
          名称
          <input value={item.name} onChange={(e) => edit({ ...item, name: e.target.value })} />
        </label>
        {'nodes' in item ? (
          <>
            <Editor agent={item} change={edit} c={c} />
            <h3>测试草稿</h3>
            <p>单独计量，不加入对话。测试会使用所选模型并实际执行已勾选的工具。</p>
            <select
              aria-label="测试模型"
              value={model}
              onChange={(e) => {
                remember(undefined)
                select(e.target.value)
              }}
            >
              <option value="">选择模型</option>
              {c.models
                .filter((r) => !r.archived)
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.value.name}
                  </option>
                ))}
            </select>
            <textarea
              aria-label="测试输入"
              value={sample}
              onChange={(e) => {
                remember(undefined)
                input(e.target.value)
              }}
            />
            <button className="primary" disabled={!model || !sample || !item.name || running} onClick={run}>
              {retry ? '核对原测试' : '运行测试'}
            </button>
          </>
        ) : (
          <ModelEditor model={item} change={edit} c={c} />
        )}
      </div>
    </section>
  )
}
