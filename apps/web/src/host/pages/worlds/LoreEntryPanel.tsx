import {useEffect, useMemo, useRef, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {FileText, SlidersHorizontal} from 'lucide-react';
import {Button} from '../../../ui/components/ui/Button.js';
import {Badge} from '../../../ui/components/ui/Field.js';
import type {LoreEntry} from './api/worlds.js';
import {WorldDocument} from './WorldDocument.js';
import styles from './WorldDetailPage.module.css';

function Keywords({label, words}: {label: string; words?: string[]|undefined}) {
  if (!words?.length) return null;
  return <div className={styles.configGroup}>
    <dt>{label}</dt>
    <dd className={styles.keywords}>{words.map((word, index) => <Badge key={index}>{word}</Badge>)}</dd>
  </div>;
}

function LoreReader({entry}: {entry: LoreEntry}) {
  const {t} = useTranslation('worlds');
  const viewport = useRef<HTMLDivElement>(null);
  const documentBox = useRef<HTMLDivElement>(null);
  const footer = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<number | null>(null);
  const length = useMemo(() => Array.from(entry.prompt).length, [entry.prompt]);

  useEffect(() => {
    const view = viewport.current!, content = documentBox.current!;
    const measure = () => {
      const range = view.scrollHeight - view.clientHeight;
      // Measure against the room available without the footer so a short document never needs one.
      const overflow = view.clientHeight > 0 && range > (footer.current?.offsetHeight ?? 0) + 1;
      setPosition(overflow ? Math.max(0, Math.min(100, Math.round(100 * view.scrollTop / range))) : null);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(view);
    observer.observe(content);
    view.addEventListener('scroll', measure, {passive:true});
    measure();
    return () => { observer.disconnect(); view.removeEventListener('scroll', measure); };
  }, []);

  return <section className={styles.loreReader}>
    <div className={styles.panelHeading}><FileText size={15} aria-hidden="true"/>{t('entryBody')}
      <small>{t('entryCharacters', {count:length})}</small>
    </div>
    <div className={styles.loreViewport} ref={viewport} role="region" tabIndex={0} aria-label={t('entryBody')}>
      <div ref={documentBox}><WorldDocument title={entry.title || t('lorebookEntry')} content={entry.prompt}/></div>
    </div>
    {position !== null && <div ref={footer} className={styles.readPosition}>
      <span>{t('readingPosition')}</span><span className={styles.readTrack} aria-hidden="true"><i style={{width:position+'%'}}/></span>
      <span>{position}%</span>
    </div>}
  </section>;
}

export function LoreEntryPanel({entry, trigger, id}: {entry: LoreEntry; trigger: string; id: string}) {
  const {t} = useTranslation('worlds');
  const [view, setView] = useState<'body' | 'config'>('body');
  const load = entry.load;
  return <div id={id} role="region" aria-labelledby={id+'-toggle'} className={styles.loreContent} data-view={view}>
    <div className={styles.panelSwitcher} role="group" aria-labelledby={id+'-toggle'}>
      <Button variant="ghost" size="compact" icon={<FileText size={15}/>} aria-pressed={view==='body'} onClick={() => setView('body')}>{t('entryBody')}</Button>
      <Button variant="ghost" size="compact" icon={<SlidersHorizontal size={15}/>} aria-pressed={view==='config'} onClick={() => setView('config')}>{t('entryConfig')}</Button>
    </div>
    <LoreReader entry={entry}/>
    <section className={styles.loreConfig} aria-label={t('entryConfig')}>
      <div className={styles.panelHeading}><SlidersHorizontal size={15} aria-hidden="true"/>{t('entryConfig')}</div>
      <dl className={styles.configFields} tabIndex={0}>
        <div><dt>{t('loadMode')}</dt><dd>{trigger}</dd></div>
        <div><dt>{t('loadOrder')}</dt><dd>{load?.order ?? 0}</dd></div>
        {load?.mode==='on_mention' && <>
          <div><dt>{t('keywordMatch')}</dt><dd>{t(load.keyword_logic==='all'?'matchAll':'matchAny')}</dd></div>
          <Keywords label={t('triggerKeywords')} words={load.keywords}/>
          <Keywords label={t('excludedKeywords')} words={load.exclude_keywords}/>
        </>}
        {load?.mode==='on_demand' && <div className={styles.configGroup}><dt>{t('readingHint')}</dt><dd>{load.description}</dd></div>}
        <div className={styles.configGroup}><dt>{t('entryId')}</dt><dd><code>{entry.id}</code></dd></div>
      </dl>
    </section>
  </div>;
}
