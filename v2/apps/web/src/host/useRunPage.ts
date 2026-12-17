import { useEffect, useRef, useState } from 'react'
import type { Page, RunListItem } from '@sr/protocol'
import { api, failure } from './api.js'

const empty: Page<RunListItem> = { items: [], nextCursor: null }
export function useRunPage(visible: boolean, report: (message: string) => void) {
  const [page, setPage] = useState(empty)
  const [loading, setLoading] = useState(false)
  const generation = useRef(0)
  async function load(cursor: string | null = null) {
    const ticket = ++generation.current
    setLoading(true)
    try {
      const next = await api<Page<RunListItem>>('runs?limit=20' + (cursor ? '&cursor=' + cursor : ''))
      if (ticket !== generation.current) return
      setPage((old) => (cursor ? { ...next, items: [...old.items, ...next.items] } : next))
    } catch (e) {
      if (ticket === generation.current) report(failure(e))
    } finally {
      if (ticket === generation.current) setLoading(false)
    }
  }
  useEffect(() => {
    if (visible) void load()
    else setPage(empty)
    return () => {
      generation.current++
    }
  }, [visible])
  return { ...page, loading, load }
}
