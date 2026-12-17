import {
  eventName,
  isEvent,
  isReceipt,
  type Page,
  type Receipt,
  type RunInput,
  type PublicEvent,
} from '@sr/protocol'
export class HttpError extends Error {
  constructor(
    public status: number,
    code: string,
  ) {
    super(code)
  }
}
export async function api<T>(path: string, body?: object, method = 'POST'): Promise<T> {
  const res = await fetch(
    '/v1/' + path,
    body ? { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {},
  )
  const json = await res.json()
  if (!res.ok) throw new HttpError(res.status, json.error)
  return json
}
export async function list<T>(path: string) {
  let cursor: string | null = null
  const rows: T[] = []
  do {
    const page: Page<T> = await api(path + '?limit=100' + (cursor ? '&cursor=' + cursor : ''))
    rows.push(...page.items)
    cursor = page.nextCursor
  } while (cursor)
  return rows
}
export async function submit(input: RunInput): Promise<Receipt> {
  let receipt
  try {
    receipt = await api('runs', input)
  } catch (e) {
    if (e instanceof HttpError && e.status < 500) throw e
    try {
      receipt = await api('runs?requestId=' + input.requestId)
    } catch {
      throw new Error('receipt_uncertain')
    }
  }
  if (!isReceipt(receipt) || receipt.requestId !== input.requestId) throw new Error('receipt_uncertain')
  return receipt
}
export function subscribe(
  filter: string,
  cursor: number,
  apply: (e: PublicEvent) => void,
  ready: (state: boolean) => void,
  reset: () => void,
) {
  const source = new EventSource('/v1/events?' + filter + '&after=' + cursor)
  source.addEventListener('stream.ready', () => ready(true))
  source.addEventListener(eventName, (event) => {
    const e = JSON.parse(event.data)
    if (!isEvent(e)) {
      reset()
      return
    }
    if (e.offset <= cursor) return
    cursor = e.offset
    apply(e)
  })
  source.onerror = () => {
    ready(false)
    if (source.readyState === EventSource.CLOSED) reset()
  }
  return () => source.close()
}
export function failure(e: unknown) {
  const errors: Record<string, string> = {
    revision_conflict: '已被另一个页面修改。请重新加载或另存副本。',
    request_conflict: '请求编号已被使用。',
    thread_busy: '对话正在生成，请稍后再试。',
    head_conflict: '对话已更新，请核对最新消息。',
    credential_unavailable: '缺少匹配的服务端凭据。',
    maxOutputTokens: '请检查最大输出 Token。',
    compression: '请启用摘要节点。节选模式还需要设置节选长度。',
    summary_input_overflow: '单条记录和旧摘要超过模型输入上限，请调整上下文预算。',
    summary_capacity_exceeded: '摘要未能缩短上下文，请调整摘要指令或预算。',
    summary_failed: '模型未返回完整摘要，当前分支未改变。',
    receipt_uncertain: '暂时无法确认提交结果，请用原请求核对。',
  }
  if (e instanceof Error)
    return (
      errors[e.message] ?? (e instanceof HttpError ? '请求失败 · ' + e.message : '操作失败 · ' + e.message)
    )
  return '操作失败'
}
