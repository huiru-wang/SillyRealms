/** Content-free receipts from the selection and the final request, for run observability. */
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
export {measureContext,type MessageSource} from '../../shared/composition.js';
