/** Public, content-free view of a single Pi invocation in a narrative run. */
export type ToolView = {
  assistantEntryId: string;
  toolCallId: string;
  assistantSeq: number;
  order: number;
  afterMessageId: string;
  label: string;
  summary: string;
} & (
  | { status: 'running' }
  | { status: 'success' | 'failed' | 'interrupted'; resultEntryId: string }
);
