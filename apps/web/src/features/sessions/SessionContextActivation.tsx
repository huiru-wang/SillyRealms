import { Fragment, useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BookOpen, ChevronDown, ChevronRight, Users } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { SessionToolbarPopover } from './SessionToolbarPopover';
import { WorldAssetImage } from '../../world-assets';
import { conditionLines, readContextActivation, type ActivationResult } from './context-activation';
import styles from './SessionContextActivation.module.css';

export function ActivationGroups({ result, worldId }: { result: ActivationResult; worldId?: string }) {
  const { t, i18n } = useTranslation('sessions');
  const [groups, setGroups] = useState({ lorebook: true, characters: true });
  const prefix = useId();
  return <>{(['lorebook', 'characters'] as const).map(group => {
    const expanded = groups[group];
    const lore = group === 'lorebook';
    const Icon = lore ? BookOpen : Users;
    const Chevron = expanded ? ChevronDown : ChevronRight;
    const buttonId = prefix + group, listId = buttonId + '-results';
    return <Fragment key={group}>
      <Button variant="ghost" className={styles.group} id={buttonId} aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined} onClick={() => setGroups(current => ({ ...current, [group]: !current[group] }))}>
        <span className={styles.groupLabel}><Icon size={16} aria-hidden="true" />
          {t(lore ? 'activationLore' : 'activationCharacters')} <small>{result[group].length}</small>
          <Chevron size={16} aria-hidden="true" />
        </span>
      </Button>
      {expanded && <div className={styles.scroll} id={listId} role="region" aria-labelledby={buttonId} tabIndex={0}>
        {!result[group].length ? <p>{t(lore ? 'activationEmptyLore' : 'activationEmptyCharacters')}</p>
          : lore ? <ul className={styles.entries}>{result.lorebook.map(({ id, title, condition }) => <li key={id}>
            <span><code>{id}</code>{title?.trim() && <span>{title}</span>}</span>
            <small>{condition ? conditionLines(condition, t, i18n.resolvedLanguage ?? 'zh-CN').join('\n') : t('activationMissing')}</small>
          </li>)}</ul>
          : <ul className={styles.people}>{result.characters.map(({ id, name, avatar }) => <li key={id}>
            <span className={styles.avatar} aria-hidden="true">{[...(name || id)][0]}
              <WorldAssetImage worldId={worldId} source={avatar} alt="" loading="lazy" />
            </span>
            <span>{name ?? t('activationMissing')}<code>{id}</code></span>
          </li>)}</ul>}
      </div>}
    </Fragment>;
  })}</>;
}

export function SessionContextActivation({ sessionId, worldId, refreshKey }: {
  sessionId: string; worldId?: string; refreshKey: number;
}) {
  const { t } = useTranslation('sessions');
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<ActivationResult | null>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const ac = new AbortController();
    setFailed(false);
    void readContextActivation(sessionId, ac.signal, setResult, () => setFailed(true));
    return () => ac.abort();
  }, [sessionId, refreshKey, retry]);
  return <SessionToolbarPopover label={t('activation')} panelLabel={t('activation')} panelClassName={styles.panel} openOnHover>
      {failed && <p role="status">{t('activationReadFailed')} <Button size="compact" onClick={() => setRetry(n => n + 1)}>{t('common:retry')}</Button></p>}
      {result ? <ActivationGroups result={result} worldId={worldId} />
        : result === null ? <p>{t('activationNone')}</p> : !failed && <p role="status">{t('common:loading')}</p>}
  </SessionToolbarPopover>;
}
