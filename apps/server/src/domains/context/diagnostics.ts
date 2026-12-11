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
  reason: 'on_demand' | 'matched' | 'disabled' | 'never' | 'invalid_rule' | 'excluded' | 'keyword_unmatched';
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
  compaction: {
    strategy: 'sliding_window' | 'rolling_summary';
    initialInputTokens: number;
    fixedInputTokens: number;
    removedRuns: number;
    firstRunId: string | null;
    previousSummaryEntryId: string | null;
    adoptedSummaryEntryId: string | null;
  };
  messageCount: number;
  estimatedInputTokens: number;
  inputBudget: number;
};
