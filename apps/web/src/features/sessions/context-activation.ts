import { api } from '../../api.ts';

export type ActivationCondition = {
  mode: 'always' | 'never' | 'on_mention' | 'on_demand';
  description?: string;
  enabled?: false;
  keywords?: string[];
  keywordLogic?: 'any' | 'all';
  excludeKeywords?: string[];
};
export type ActivationResult = {
  lorebook: { id: string; title?: string | null; condition?: ActivationCondition }[];
  characters: { id: string; name?: string; avatar?: string | null }[];
};

/** Superseded or unmounted readers must never replace a newer result. */
export async function readContextActivation(
  sessionId: string, signal: AbortSignal,
  receive: (result: ActivationResult | null) => void, failed: () => void,
): Promise<void> {
  let response: { contextActivation: ActivationResult | null };
  try {
    response = await api('v1/sessions/' + encodeURIComponent(sessionId) + '/context-activation',
      { signal, cache: 'no-store' });
  } catch {
    if (!signal.aborted) failed();
    return;
  }
  if (!signal.aborted) receive(response.contextActivation);
}

export function conditionLines(rule: ActivationCondition, t: (key: string) => string, locale: string) {
  const lines: { label: string; detail?: string }[] = [];
  const format = (words: string[], all = false) =>
    new Intl.ListFormat(locale, { type: all ? 'conjunction' : 'disjunction' }).format(words);
  if (rule.enabled === false) lines.push({ label: t('worlds:disabled') });
  if (rule.mode === 'on_mention') {
    const label = t(rule.keywordLogic === 'all' ? 'activationAll' : 'activationAny');
    lines.push({ label, detail: format(rule.keywords ?? [], rule.keywordLogic === 'all') });
    if (rule.excludeKeywords?.length) lines.push({ label: t('activationExclude'), detail: format(rule.excludeKeywords) });
  } else if (rule.mode === 'on_demand') {
    lines.push({ label: t('worlds:onDemand'), detail: rule.description });
  } else {
    lines.push({ label: t(rule.mode === 'never' ? 'worlds:never' : 'worlds:always') });
  }
    return lines;
}
