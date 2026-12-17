import type { Usage } from '@earendil-works/pi-ai'
import type { Entry, UsageStatus } from './types.js'

export function zero(): Usage {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  }
}
export function aggregateUsage(values: readonly Usage[]) {
  if (!values.length) return null
  const sum = zero()
  for (const u of values) {
    for (const key of ['input', 'output', 'cacheRead', 'cacheWrite'] as const) {
      sum[key] += u[key]
      sum.cost[key] += u.cost[key]
    }
    for (const key of ['reasoning', 'cacheWrite1h'] as const)
      if (u[key] !== undefined) sum[key] = (sum[key] ?? 0) + u[key]
    sum.totalTokens += u.totalTokens
    sum.cost.total += u.cost.total
  }
  sum.cost.totalFromProvider = values.every((u) => u.cost.totalFromProvider === true)
  return sum
}

export function settle(entries: Entry[], attempts: number, missingPrice = false, uncertainTool = false) {
  const values: Usage[] = []
  let known = 0
  const seen = new Set<string>()
  for (const e of entries) {
    if (seen.has(e.id)) continue
    seen.add(e.id)
    const m = e.type === 'message' ? e.message : e
    if ('role' in m && m.role === 'assistant') {
      if (
        !m.usage ||
        (['aborted', 'error'].includes(m.stopReason) && !m.usage.totalTokens && !m.usage.cost.total)
      )
        continue
      known++
    }
    if ('usage' in m && m.usage) values.push(m.usage)
  }
  const usage = aggregateUsage(values) ?? (!attempts && !uncertainTool ? zero() : null)
  const incomplete =
    known < attempts || uncertainTool || (missingPrice && values.some((u) => !u.cost.totalFromProvider))
  const usageStatus: UsageStatus = !usage ? 'unknown' : incomplete ? 'partial' : 'complete'
  return { usage, usageStatus }
}
