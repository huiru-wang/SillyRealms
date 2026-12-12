/** Content-free receipts from the activation and the final request, for run observability. */
export type ContextMaterialDiagnostic = {
  id: string;
  name: string;
  role?: 'user' | 'character';
  condition: {
    enabled: boolean;
    load: {
      mode?: 'always' | 'on_mention' | 'on_demand' | 'never';
      keywords?: string[];
      keyword_logic?: 'any' | 'all';
      exclude_keywords?: string[];
      order?: number;
    };
  };
  matched: boolean;
  reason: 'on_demand' | 'matched' | 'disabled' | 'never' | 'invalid_rule' | 'excluded' | 'keyword_unmatched' | 'activation_skipped';
  /** Present only when keyword matching was actually evaluated. */
  keywordMatch?: { logic: 'any' | 'all'; matchedKeywords: string[]; excludedKeywords: string[]; result: boolean };
};
export type ContextNodeDiagnostic = {
  id: string;
  name: string;
  kind: 'system' | 'custom' | 'context';
  role?: 'system' | 'user' | 'assistant';
  /** The configured flag; disabled nodes never contribute instructions. */
  enabled: boolean;
  included: boolean;
  reason: 'included' | 'disabled' | 'empty';
  source: 'preset';
  /** Zero-based positions in the final model request, not log line numbers. */
  messageIndexes: number[];
};
export type ContextDiagnostics = {
  nodes: ContextNodeDiagnostic[];
  characters: ContextMaterialDiagnostic[];
  lore: ContextMaterialDiagnostic[];
  messageCount: number;
};

export type MessageSource = 'system' | 'input' | 'history' | 'summary' | 'material';

/** UTF-8 content bytes plus conventional framing, independent of billed tokens. */
export function measureContext(rows: Iterable<{ source: MessageSource; content: unknown }>) {
  const bytes = { systemBytes: 0, historyBytes: 0, summaryBytes: 0 };
  for (const { source, content } of rows) {
    const size = Buffer.byteLength(typeof content === 'string' ? content : JSON.stringify(content));
    if (source === 'summary') bytes.summaryBytes += size + 16;
    else if (source === 'history') bytes.historyBytes += size + 16;
    else if (source === 'input') {
      bytes.historyBytes += size;
      bytes.systemBytes += 16;
    } else bytes.systemBytes += size + 16;
  }
  return bytes;
}
