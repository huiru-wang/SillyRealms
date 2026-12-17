import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { RunView, Revision } from '@sr/protocol'
import { catalog, empty, createThread, seed } from './host/catalog.js'
import { api, failure } from './host/api.js'
import { useRunPage } from './host/useRunPage.js'
import { useDetail, useThread } from './host/useThread.js'
import { CatalogPage } from './Catalog.js'
import './style.css'

const labels = { running: '生成中', failed: '执行失败', completed: '已完成', cancelled: '已取消' }
const nav = { chat: '对话', agents: 'Agent 管理', models: '模型配置', runs: '运行记录' }
type Page = keyof typeof nav
function logo() {
  return (
    <svg viewBox="0 0 32 32" width="28" aria-hidden="true">
      <path d="M16 1 31 10 16 19 1 10Z" fill="#f28b65" />
      <path d="m1 15 15 9 15-9v6l-15 9-15-9z" fill="#d75430" />
      <path d="M16 1v18L1 10Z" fill="#dc5931" />
    </svg>
  )
}
function Orbit() {
  return (
    <svg className="orbit" viewBox="0 0 220 138" aria-hidden="true">
      <defs>
        <linearGradient id="sun" x1="0" y1="0" x2=".4" y2="1">
          <stop stopColor="#ffbf83" />
          <stop offset="1" stopColor="#e65433" />
        </linearGradient>
      </defs>
      <circle cx="110" cy="69" r="44" fill="url(#sun)" />
      {Array.from({ length: 12 }, (_, i) => (
        <ellipse
          key={i}
          cx="110"
          cy="69"
          rx={99 - i * 3}
          ry={24 + i * 1.5}
          transform={'rotate(' + (-21 + i * 1.4) + ' 110 69)'}
          stroke="#ae4524"
          opacity=".45"
          strokeWidth=".7"
          fill="none"
        />
      ))}
      <circle cx="186" cy="29" r="5" fill="#492a23" />
      <circle cx="37" cy="105" r="3" fill="#f7965e" />
    </svg>
  )
}
function usage(r: RunView) {
  const u = r.usage
  return u
    ? u.totalTokens + ' Token' + (r.usageStatus === 'partial' ? ' · 部分已知' : '')
    : r.status === 'running'
      ? '计量中'
      : '用量未知'
}
function Turn({ r, inspect }: { r: RunView; inspect: () => void }) {
  const last = r.entries.filter((e) => e.message?.role === 'assistant').at(-1)?.message
  const calls = r.entries.filter((e) => e.message?.role === 'toolResult')
  return (
    <article>
      {r.input && <div className="userBubble">{r.input}</div>}
      <div className="response">
        <div className="row">
          {logo()}
          <strong>SillyRealms</strong>
        </div>
        {r.thinking && (
          <details>
            <summary>可见思考</summary>
            <pre>{r.thinking}</pre>
          </details>
        )}
        {r.toolCalls.map((c, i) => (
          <details key={i} className="tool">
            <summary>
              {c.name} ·{' '}
              {c.status === 'running'
                ? '调用中'
                : c.status === 'complete'
                  ? '完成'
                  : c.status === 'unknown'
                    ? '结果未确认'
                    : '出错'}
            </summary>
            <pre>{calls[i]?.message?.content}</pre>
          </details>
        ))}
        <div className="reply">
          {r.status === 'running'
            ? r.partialText || '正在生成…'
            : r.status === 'completed'
              ? last?.content
              : labels[r.status] + ' · ' + r.error}
        </div>
        <button className="meta" onClick={inspect}>
          {usage(r)}　查看详情 ↗
        </button>
      </div>
    </article>
  )
}
function Inspector({ id, close, report }: { id: string; close: () => void; report: (s: string) => void }) {
  const d = useDetail(id, report)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
  return (
    <dialog
      ref={dialog}
      onCancel={close}
      onClick={(e) => {
        if (e.target === dialog.current) close()
      }}
    >
      <div className="inspector">
        <div className="row">
          <h2>运行详情</h2>
          <span className="space" />
          <button onClick={close}>关闭</button>
        </div>
        {!d ? (
          <p>正在读取…</p>
        ) : (
          <>
            <code>{d.runId}</code>
            <p>
              {labels[d.status]} · {usage(d)} · {(d.completedAt ?? Date.now()) - d.createdAt} ms
            </p>
            <p>
              {d.diagnostics?.agent} · {d.diagnostics?.model}
            </p>
            {d.error && <p>{d.error}</p>}
            {d.status === 'running' && (
              <button onClick={() => api('runs/' + id + '/cancel', {}).catch((e) => report(failure(e)))}>
                停止
              </button>
            )}
            <h3>费用与用量</h3>
            <p>
              {d.usage?.cost.totalFromProvider
                ? '供应商报告'
                : d.usageStatus === 'complete'
                  ? '目录估价'
                  : '费用依据不完整'}{' '}
              {d.usage && (d.usageStatus === 'complete' || d.usage.cost.totalFromProvider)
                ? '$' + d.usage.cost.total.toFixed(6)
                : ''}
            </p>
            <pre>{JSON.stringify(d.usage, null, 2)}</pre>
            {d.thinking && (
              <details>
                <summary>可见思考</summary>
                <pre>{d.thinking}</pre>
              </details>
            )}
            <details open>
              <summary>消息与工具 · {d.entries.length}</summary>
              {d.entries.map((e) => (
                <pre key={e.id}>{JSON.stringify(e.message ?? e.summary, null, 2)}</pre>
              ))}
            </details>
            <details>
              <summary>节点、修订与上下文片段</summary>
              <pre>{JSON.stringify({ ...d.diagnostics, events: undefined }, null, 2)}</pre>
            </details>
            <details>
              <summary>执行时间线</summary>
              {d.diagnostics?.events.map((e) => (
                <div key={e.offset}>
                  <small>+{e.timestamp - d.createdAt} ms</small> {e.type}
                  <pre>{JSON.stringify(e.data)}</pre>
                </div>
              ))}
            </details>
            <button
              onClick={() =>
                navigator.clipboard
                  .writeText(
                    JSON.stringify({
                      runId: id,
                      status: d.status,
                      error: d.error,
                      tools: d.toolCalls,
                      revisions: d.diagnostics?.revisions,
                      usageStatus: d.usageStatus,
                    }),
                  )
                  .catch((e) => report(failure(e)))
              }
            >
              复制脱敏摘要
            </button>
          </>
        )}
      </div>
    </dialog>
  )
}
function pick<T>(rows: Revision<T>[], current: string, path: string) {
  const active = rows.filter((r) => !r.archived)
  const saved = localStorage.getItem('sr2.default.' + path)
  return active.find((r) => r.id === current)?.id ?? active.find((r) => r.id === saved)?.id ?? ''
}
function App() {
  const [c, set] = useState(empty)
  const [ready, loaded] = useState(false)
  const [error, report] = useState('')
  const [page, show] = useState<Page>('chat')
  const [id, thread] = useState(localStorage.getItem('sr2.thread') || '')
  const [selected, setSelection] = useState({
    agent: localStorage.getItem('sr2.agent') || '',
    model: localStorage.getItem('sr2.model') || '',
  })
  const [inspect, open] = useState('')
  const [drawer, toggle] = useState(false)
  const [dirty, mark] = useState(false)
  const [starting, startingNow] = useState(false)
  const generation = useRef(0)
  async function refresh() {
    const n = ++generation.current
    try {
      const data = await catalog()
      if (n !== generation.current) return
      set(data)
      loaded(true)
      thread((prev) => (prev && !data.threads.some((t) => t.id === prev) ? '' : prev))
    } catch (e) {
      report(failure(e))
    }
  }
  useEffect(() => {
    void refresh()
  }, [])
  useEffect(() => {
    const guard = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault()
    }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  }, [dirty])
  const a = pick(c.agents, selected.agent, 'agents'),
    m = pick(c.models, selected.model, 'model-configs')
  const agents = c.agents.filter((x) => !x.archived),
    models = c.models.filter((x) => !x.archived)
  const active = ready && c.threads.some((t) => t.id === id) ? id : ''
  const host = useThread(active, refresh, report)
  const { view, pending } = host
  const audit = useRunPage(page === 'runs', report)
  const runs = view?.history.runs ?? []
  const list = useRef<HTMLDivElement>(null)
  const scroll = useRef<Record<string, number>>({})
  const atEnd = useRef(true)
  const input = useRef<HTMLTextAreaElement>(null)
  function select(agent: string, model: string) {
    setSelection({ agent, model })
    localStorage.setItem('sr2.agent', agent)
    localStorage.setItem('sr2.model', model)
  }
  function navigate(p: Page, tid?: string) {
    if (dirty && p !== page && !confirm('放弃未保存的改动？')) return false
    if (p !== page) mark(false)
    if (list.current) scroll.current[id] = list.current.scrollTop
    show(p)
    report('')
    toggle(false)
    if (tid !== undefined) {
      thread(tid)
      localStorage.setItem('sr2.thread', tid)
    }
    return true
  }
  async function create(demo = false) {
    if (starting) return
    startingNow(true)
    try {
      if (demo) {
        const d = await seed(c)
        select(d.agent, d.model)
      }
      const t = await createThread()
      await refresh()
      navigate('chat', t.id)
    } catch (e) {
      report(failure(e))
    } finally {
      startingNow(false)
    }
  }
  useEffect(() => {
    const el = list.current
    if (view && el) {
      el.scrollTop = scroll.current[id] ?? el.scrollHeight
      atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 50
      input.current?.focus()
    }
  }, [view?.threadId, page])
  useEffect(() => {
    if (list.current && atEnd.current) list.current.scrollTop = list.current.scrollHeight
  }, [view?.headRunId, view?.activeRun?.partialText, view?.activeRun?.runId])
  const configured = !!(a && m)
  const generating = !!(view?.activeRun || pending)
  function send() {
    if (!configured || !view || generating || !host.draft.trim()) return
    atEnd.current = true
    void host.send(a, m)
  }
  const last = view?.lastRun
  const title = c.threads.find((t) => t.id === id)?.title ?? '新对话'
  return (
    <div className={'shell ' + (drawer ? 'open' : '')}>
      {drawer && <button className="shade" onClick={() => toggle(false)} aria-label="收起导航" />}
      <aside>
        <div className="brand">{logo()} SillyRealms</div>
        <button
          className="new"
          disabled={starting}
          onClick={() => {
            if (navigate('chat')) void create()
          }}
        >
          ＋　新建对话
        </button>
        <div className="sectionTitle">最近对话</div>
        <nav className="threads">
          {c.threads.map((t) => (
            <button
              key={t.id}
              className={page === 'chat' && t.id === id ? 'selected' : ''}
              onClick={() => navigate('chat', t.id)}
            >
              {t.title}
            </button>
          ))}
          {!c.threads.length && <small>暂无对话</small>}
        </nav>
        <nav className="bottom">
          {(['agents', 'models', 'runs'] as const).map((p) => (
            <button key={p} className={page === p ? 'selected' : ''} onClick={() => navigate(p)}>
              <span aria-hidden="true">{p === 'agents' ? '◇' : p === 'models' ? '⚙' : '◷'}</span>
              {nav[p]}
            </button>
          ))}
        </nav>
      </aside>
      <main>
        <header className="row">
          <button className="hamburger" aria-label="打开导航" onClick={() => toggle(true)}>
            ☰
          </button>
          {page !== 'chat' && <button onClick={() => navigate('chat')}>← 对话</button>}
          <strong>{page === 'chat' ? title : nav[page]}</strong>
          <span className="space" />
          {page === 'chat' && !!view?.totals.runs && (
            <small className="totals" title="包括已回退、取消与失败的执行">
              全部分支 {view.totals.usage?.totalTokens ?? '未知'} Token
              {view.totals.incomplete ? '（部分）' : ''}
            </small>
          )}
          {page === 'chat' && active && (
            <small className={'connection ' + (host.online ? 'online' : '')}>
              {host.online ? '已连接' : '连接中'}
            </small>
          )}
        </header>
        {error && (
          <div role="alert">
            {error}
            <button
              onClick={() => {
                report('')
                void refresh()
              }}
            >
              刷新
            </button>
          </div>
        )}
        {page === 'chat' ? (
          <>
            <div
              className="scroll messages"
              ref={list}
              onScroll={(e) => {
                const el = e.currentTarget
                atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 50
              }}
            >
              <div className="column">
                {view?.history.nextCursor && <button onClick={host.older}>加载更早对话</button>}
                {!ready || (active && !view) ? (
                  <p>正在读取…</p>
                ) : (
                  !runs.length &&
                  !view?.activeRun && (
                    <div className="welcome">
                      <Orbit />
                      <h1>{configured ? '从一个问题开始' : '开始第一次对话'}</h1>
                      {!configured ? (
                        <>
                          <p>
                            {!models.length || !agents.length
                              ? '先创建模型配置和 Agent，或用本地菜单助手试一试。'
                              : '选择 Agent 和模型配置，开始对话。'}
                          </p>
                          <div className="row wrap">
                            <button className="primary" disabled={starting} onClick={() => create(true)}>
                              体验本地演示
                            </button>
                            <button onClick={() => navigate(!models.length ? 'models' : 'agents')}>
                              {!models.length ? '配置模型' : '管理 Agent'}
                            </button>
                          </div>
                        </>
                      ) : (
                        <>
                          <p>
                            正在使用 {agents.find((r) => r.id === a)?.value.name} ·{' '}
                            {models.find((r) => r.id === m)?.value.name}
                          </p>
                          {!active ? (
                            <button className="primary" onClick={() => create()}>
                              开始对话
                            </button>
                          ) : (
                            agents.find((r) => r.id === a)?.value.tools.includes('lookup') && (
                              <div className="row wrap">
                                {['看看菜单', '查询列车行程'].map((t) => (
                                  <button
                                    key={t}
                                    onClick={() => {
                                      host.setDraft(t)
                                      input.current?.focus()
                                    }}
                                  >
                                    {t}
                                  </button>
                                ))}
                              </div>
                            )
                          )}
                        </>
                      )}
                    </div>
                  )
                )}
                {runs.map((r) => (
                  <div key={r.runId}>
                    <Turn r={r} inspect={() => open(r.runId)} />
                    <div className="actions row">
                      <button disabled={generating || !configured} onClick={() => host.send(a, m, r.runId)}>
                        重新生成
                      </button>
                      <button disabled={generating} onClick={() => host.move(r.previousRunId)}>
                        回退到此轮前
                      </button>
                    </div>
                  </div>
                ))}
                {view?.activeRun && <Turn r={view.activeRun} inspect={() => open(view.activeRun!.runId)} />}
                {last && ['failed', 'cancelled'].includes(last.status) && !generating && (
                  <div className="notice">
                    {labels[last.status]} · {usage(last)}{' '}
                    <button onClick={() => open(last.runId)}>查看详情</button>
                    <button onClick={() => host.setDraft(last.input)}>恢复输入</button>
                  </div>
                )}
              </div>
            </div>
            <div className="composer">
              <textarea
                ref={input}
                rows={2}
                value={host.draft}
                onChange={(e) => host.setDraft(e.target.value)}
                aria-label="消息"
                disabled={!view || !configured}
                placeholder={view ? '输入消息，按 Enter 发送' : '创建或选择对话后输入消息'}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    send()
                  }
                }}
              />
              <div className="row">
                <select aria-label="选择 Agent" value={a} onChange={(e) => select(e.target.value, m)}>
                  <option value="">选择 Agent</option>
                  {agents.map((r) => (
                    <option value={r.id} key={r.id}>
                      {r.value.name}
                    </option>
                  ))}
                </select>
                <select aria-label="选择模型" value={m} onChange={(e) => select(a, e.target.value)}>
                  <option value="">选择模型</option>
                  {models.map((r) => (
                    <option value={r.id} key={r.id}>
                      {r.value.name}
                    </option>
                  ))}
                </select>
                <span className="space" />
                {pending?.uncertain ? (
                  <button onClick={() => host.send(a, m)}>核对</button>
                ) : generating ? (
                  <button className="primary" onClick={host.stop}>
                    停止
                  </button>
                ) : (
                  <button
                    aria-label="发送"
                    className="primary send"
                    disabled={!view || !configured || !host.draft.trim()}
                    onClick={send}
                  >
                    ↑
                  </button>
                )}
              </div>
            </div>
            <small className="footer">
              {models.find((x) => x.id === m)?.value.providerId === 'fixture'
                ? '本地演示使用固定响应，不产生外部费用。'
                : 'Shift + Enter 换行'}
            </small>
          </>
        ) : page === 'runs' ? (
          <section className="scroll">
            <div className="page">
              <h1>运行记录</h1>
              <p>包括测试草稿、失败记录和已回退的分支。</p>
              <button disabled={audit.loading} onClick={() => void audit.load()}>
                刷新记录
              </button>
              {audit.items.map((r) => (
                <div className="audit row wrap" key={r.id}>
                  <small>{new Date(r.createdAt).toLocaleString()}</small>
                  <strong>{c.agents.find((a) => a.id === r.agentId)?.value.name ?? '临时定义'}</strong>
                  <span>{labels[r.status]}</span>
                  <span className="space" />
                  {r.threadId && r.status === 'completed' && (
                    <button
                      disabled={r.threadId !== active || generating}
                      onClick={() => {
                        navigate('chat')
                        void host.move(r.id)
                      }}
                    >
                      切换分支
                    </button>
                  )}
                  <button onClick={() => open(r.id)}>详情</button>
                </div>
              ))}
              {audit.nextCursor && (
                <button disabled={audit.loading} onClick={() => void audit.load(audit.nextCursor)}>
                  加载更多记录
                </button>
              )}
            </div>
          </section>
        ) : (
          <CatalogPage
            key={page}
            c={c}
            agents={page === 'agents'}
            modelId={m}
            dirty={mark}
            refresh={refresh}
            inspect={open}
            report={report}
          />
        )}
      </main>
      {inspect && (
        <Inspector
          id={inspect}
          close={() => {
            open('')
            void refresh()
          }}
          report={report}
        />
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
