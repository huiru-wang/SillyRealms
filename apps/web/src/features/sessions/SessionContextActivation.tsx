import { ActivityIcon } from '../../../../../packages/sr-sdk/src/activity-icon';
import {ErrorNotice} from '../../app/ui';
import { Fragment, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BookOpen, ChevronDown, ChevronRight, Users } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Field';
import { SessionToolbarPopover } from './SessionToolbarPopover';
import { WorldAssetImage } from '../../world-assets';
import { conditionLines, readContextActivation, type ActivationResult } from './context-activation';
import styles from './SessionContextActivation.module.css';

function reserveFirstCharacterRow(row: HTMLLIElement | null) {
  const region = row?.closest<HTMLElement>('[role="region"]');
  if (!row || !region) return;
  const update = () => region.style.setProperty('--character-row-height', row.getBoundingClientRect().height + 'px');
  update();
  const observer = new ResizeObserver(update);
  observer.observe(row, { box: 'border-box' });
  return () => {
    observer.disconnect();
    region.style.removeProperty('--character-row-height');
  };
}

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
        <span className={styles.groupLabel} data-group={group}><Icon size={16} aria-hidden="true" />
          {t(lore ? 'activationLore' : 'activationCharacters')} <small>{result[group].length}</small>
          <Chevron size={16} aria-hidden="true" />
        </span>
      </Button>
      {expanded && <div className={styles.scroll} id={listId} role="region" aria-labelledby={buttonId} tabIndex={0}>
        {!result[group].length ? <p>{t(lore ? 'activationEmptyLore' : 'activationEmptyCharacters')}</p>
          : lore ? <ul className={styles.entries}>{result.lorebook.map(({ id, title, condition }) => {
            const lines = condition ? conditionLines(condition, t, i18n.resolvedLanguage ?? 'zh-CN') : [];
            const mechanism = lines.map(line => line.label).join(' · ');
            const detail = lines.map(line => line.detail).filter(Boolean).join(' · ');
            return <li key={id}>
              <code title={id}>{id}</code>
              <span title={title ?? undefined}>{title}</span>
              <div className={styles.mechanism} title={mechanism || undefined}>
                {condition?.mode === 'on_mention' && <ActivityIcon kind="spark" />}
                {condition?.mode === 'on_demand' && <ActivityIcon kind="atom" />}
                {mechanism ? <Badge overflow="truncate">{mechanism}</Badge> : <small>{t('activationMissing')}</small>}
              </div>
              <span className={styles.conditionDetail} title={detail || undefined}>{detail}</span>
            </li>;
          })}</ul>
          : <ul className={styles.people}>{result.characters.map(({ id, name, avatar }, index) => <li key={id} ref={index === 0 ? reserveFirstCharacterRow : undefined}>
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
  const [open, setOpen] = useState(false);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<ActivationResult | null>();
  const [failed, setFailed] = useState(false);
  const loaded = useRef<string | null>(null);
  useEffect(() => { loaded.current = null; setResult(undefined); }, [sessionId]);
  useEffect(() => {
    if (!open) return;
    const key = JSON.stringify([sessionId, refreshKey, retry]);
    if (loaded.current === key) return;
    const ac = new AbortController();
    setFailed(false);
    void readContextActivation(sessionId, ac.signal, value => {
      loaded.current = key;
      setResult(value);
    }, () => setFailed(true));
    return () => ac.abort();
  }, [sessionId, refreshKey, retry, open]);
  return <>{failed && <ErrorNotice message={'sessions:activationReadFailed'}/>}<SessionToolbarPopover onOpenChange={setOpen} label={t('activation')} panelLabel={t('activation')} panelClassName={styles.panel} openOnHover>
      {failed && <p><Button size="compact" onClick={() => setRetry(n => n + 1)}>{t('common:retry')}</Button></p>}
      {result ? <ActivationGroups result={result} worldId={worldId} />
        : result === null ? <p>{t('activationNone')}</p> : !failed && <p role="status">{t('common:loading')}</p>}
  </SessionToolbarPopover></>;
}
