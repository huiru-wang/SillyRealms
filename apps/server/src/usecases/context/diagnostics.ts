/** Content-free receipts from the activation and the final request, for run observability. */
export type ContextMaterialDiagnostic = {
  id: string;
  name: string;
  role?: 'user' | 'character';
  condition: {
    enabled: boolean;
    load: {
      mode?: 'always' | 'on_mention' | 'never';
      keywords?: string[];
      keyword_logic?: 'any' | 'all';
      exclude_keywords?: string[];
      when?: string;
      order?: number;
    };
  };
  matched: boolean;
  reason: 'matched' | 'disabled' | 'never' | 'invalid_rule' | 'excluded' | 'keyword_unmatched' | 'when_false' | 'when_evaluation_failed';
  /** Present only when keyword matching was actually evaluated. */
  keywordMatch?: { logic: 'any' | 'all'; matchedKeywords: string[]; excludedKeywords: string[]; result: boolean };
  /** Present only when the condition evaluator was actually called. */
  whenMatch?: { result: boolean | null; error?: 'evaluation_failed' };
};
export type ContextNodeDiagnostic = {
  id: string;
  name: string;
  kind: 'system' | 'postprocess' | 'custom' | 'context';
  role?: 'system' | 'user' | 'assistant';
  /** The configured flag; disabled nodes never contribute instructions or historical notes. */
  enabled: boolean;
  included: boolean;
  reason: 'included' | 'disabled' | 'empty';
  source: 'preset';
  /** Zero-based positions in the final model request, not log line numbers. */
  messageIndexes: number[];
  modelNoteEntryIds?: string[];
};
export type ContextDiagnostics = {
  nodes: ContextNodeDiagnostic[];
  characters: ContextMaterialDiagnostic[];
  lore: ContextMaterialDiagnostic[];
  allowedStateUpdateRoots: string[];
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
