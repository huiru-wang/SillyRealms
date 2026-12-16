import type { RunPage, StageEvent } from '../stage-contract.ts';

/** Undefined requests an authoritative read. Returning page means an idempotent update. */
export function mergeTool(page: RunPage, { data }: StageEvent<'run.tool'>): RunPage | undefined {
  const run = page.items.find(item => item.id === data.runId);
  const { tool } = data;
  if (!run || !run.messages.some(message => message.id === tool.afterMessageId)) return undefined;
  const index = run.tools.findIndex(item =>
    item.assistantEntryId === tool.assistantEntryId && item.toolCallId === tool.toolCallId);
  const previous = run.tools[index];
  if (previous) {
    if (tool.status === 'running') return page;
    if (previous.afterMessageId !== tool.afterMessageId || previous.order !== tool.order ||
        previous.assistantSeq !== tool.assistantSeq) return undefined;
    if (previous.status !== 'running')
      return previous.status === tool.status && previous.resultEntryId === tool.resultEntryId ? page : undefined;
  }
  if (run.finishedAt !== null) return undefined;
  const tools = run.tools.slice();
  if (index === -1) tools.push(tool);
  else tools[index] = tool;
  tools.sort((a,b) => a.assistantSeq - b.assistantSeq || a.order - b.order);
  return { ...page, items: page.items.map(item => item === run ? { ...item, tools } : item) };
}
