import { useEffect, useRef, useState } from 'react'
import type { RunInput, View, History, PublicEvent } from '@sr/protocol'
import { api, submit, subscribe, failure } from './api.js'

type Intent = { input: RunInput; stop: boolean; uncertain: boolean }
export function useThread(id: string, refresh: () => void, report: (e: string) => void) {
  const [view, setView] = useState<View>()
  const [online, setOnline] = useState(false)
  const [version, reload] = useState(0)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<Record<string, Intent>>({})
  const inFlight = useRef(new Map<string, Intent>())
  const [loading, setLoading] = useState(false)
  const current = view?.threadId === id ? view : undefined
  const path = 'threads/' + id
  useEffect(() => {
    setOnline(false)
    setView(undefined)
    if (!id) return
    let stale = false,
      close: undefined | (() => void),
      offset = 0,
      requested = 0
    let timer: number | undefined
    let recovering = false
    function reconnect() {
      if (stale) return
      recovering = true
      close?.()
      close = undefined
      setOnline(false)
      clearTimeout(timer)
      void update()
    }
    const update = async () => {
      const ticket = ++requested
      try {
        const next = await api<View>(path + '/view')
        if (stale || ticket !== requested) return
        if (next.cursor < offset) {
          void update()
          return
        }
        offset = next.cursor
        if (recovering) {
          recovering = false
          report('')
          refresh()
        }
        setView((previous) => {
          if (
            previous?.threadId === id &&
            previous.headRunId === next.headRunId &&
            previous.history.runs.length > next.history.runs.length
          ) {
            const ids = new Set(next.history.runs.map((r) => r.runId))
            next.history = {
              ...previous.history,
              runs: [...previous.history.runs.filter((r) => !ids.has(r.runId)), ...next.history.runs],
            }
          }
          return next
        })
        if (!close)
          close = subscribe(
            'threadId=' + id,
            offset,
            apply,
            (v) => {
              if (stale) return
              setOnline(v)
              if (!v) recovering = true
              else if (recovering) void update()
            },
            reconnect,
          )
      } catch (e) {
        if (stale || ticket !== requested) return
        recovering = true
        setOnline(false)
        report(failure(e))
        clearTimeout(timer)
        timer = window.setTimeout(reconnect, 2500)
      }
    }
    function apply(e: PublicEvent) {
      if (stale || e.threadId !== id || e.offset <= offset) return
      offset = e.offset
      if (e.type === 'text.delta' || e.type === 'thinking.delta') {
        const field = e.type === 'text.delta' ? 'partialText' : 'thinking'
        setView((s) => {
          if (s?.activeRun?.runId !== e.runId) return s
          return {
            ...s,
            cursor: offset,
            activeRun: { ...s.activeRun, [field]: s.activeRun[field] + String(e.data.text) },
          }
        })
      } else {
        if (['context.built', 'tools.bound'].includes(e.type)) return
        void update()
        if (['run.completed', 'run.failed', 'run.cancelled', 'thread.head.changed'].includes(e.type))
          refresh()
      }
    }
    void update()
    window.addEventListener('online', reconnect)
    return () => {
      stale = true
      close?.()
      clearTimeout(timer)
      window.removeEventListener('online', reconnect)
    }
  }, [id, version])

  const setDraft = (value: string) => setDrafts((d) => ({ ...d, [id]: value }))
  async function send(agentId: string, modelConfigId: string, regenerateFrom?: string) {
    const old = inFlight.current.get(id)
    if (!current || (old && !old.uncertain) || (!old && current.activeRun)) return
    const intent: Intent = old ?? {
      input: {
        agentId,
        modelConfigId,
        threadId: id,
        expectedHead: current.headRunId,
        requestId: crypto.randomUUID(),
        ...(regenerateFrom ? { regenerateFrom } : { input: drafts[id] }),
      },
      stop: false,
      uncertain: false,
    }
    intent.uncertain = false
    inFlight.current.set(id, intent)
    setBusy((b) => ({ ...b, [id]: intent }))
    report('')
    try {
      const receipt = await submit(intent.input)
      if (intent.input.input) setDrafts((d) => (d[id] === intent.input.input ? { ...d, [id]: '' } : d))
      if (intent.stop) await api('runs/' + receipt.runId + '/cancel', {})
      refresh()
    } catch (e) {
      intent.uncertain = e instanceof Error && e.message === 'receipt_uncertain'
      report(failure(e))
      if (!intent.uncertain) reload((x) => x + 1)
    } finally {
      if (!intent.uncertain) inFlight.current.delete(id)
      setBusy((b) => {
        const next = { ...b }
        if (intent.uncertain) next[id] = intent
        else delete next[id]
        return next
      })
    }
  }
  async function stop() {
    const intent = inFlight.current.get(id)
    if (intent) intent.stop = true
    if (current?.activeRun)
      try {
        await api('runs/' + current.activeRun.runId + '/cancel', {})
      } catch (e) {
        report(failure(e))
      }
  }
  async function older() {
    if (!current?.history.nextCursor || loading) return
    setLoading(true)
    try {
      const page = await api<History>(path + '/history?cursor=' + current.history.nextCursor)
      setView((s) =>
        s?.threadId === id &&
        s.headRunId === current.headRunId &&
        s.history.nextCursor === current.history.nextCursor
          ? { ...s, history: { ...page, runs: [...page.runs, ...s.history.runs] } }
          : s,
      )
    } catch (e) {
      report(failure(e))
    } finally {
      setLoading(false)
    }
  }
  async function move(headRunId: string | null) {
    try {
      await api(path + '/head', { expectedHead: current?.headRunId, headRunId })
      reload((x) => x + 1)
    } catch (e) {
      report(failure(e))
    }
  }
  return {
    view: current,
    online,
    send,
    stop,
    pending: busy[id],
    draft: drafts[id] ?? '',
    setDraft,
    older,
    move,
  }
}

export function useDetail(runId: string, report: (e: string) => void) {
  const [detail, set] = useState<import('@sr/protocol').Detail>()
  useEffect(() => {
    if (!runId) return
    let closed = false,
      unsubscribe: undefined | (() => void),
      version = 0
    async function fetchDetail() {
      const n = ++version
      try {
        const row = await api<import('@sr/protocol').Detail>('runs/' + runId + '?include=diagnostics')
        if (closed || n !== version) return
        set(row)
        if (row.status !== 'running') {
          unsubscribe?.()
          return
        }
        if (!unsubscribe)
          unsubscribe = subscribe(
            'runId=' + runId,
            row.cursor,
            () => void fetchDetail(),
            () => {},
            () => {
              unsubscribe?.()
              unsubscribe = undefined
              void fetchDetail()
            },
          )
      } catch (e) {
        if (!closed) report(failure(e))
      }
    }
    void fetchDetail()
    return () => {
      closed = true
      unsubscribe?.()
    }
  }, [runId])
  return detail?.runId === runId ? detail : undefined
}
