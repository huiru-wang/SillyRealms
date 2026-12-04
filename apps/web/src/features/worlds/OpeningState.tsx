import {ErrorNotice} from '../../app/ui';
import {errorMessage} from '../../i18n/errors.ts';
import {useTranslation} from 'react-i18next';
import {useEffect, useMemo, useState, type ReactNode} from 'react';
import {ChevronLeft, ChevronRight} from 'lucide-react';
import type {StateSchema} from '@sillyrealms/sdk/state-validation';
import {Button, RowButton} from '../../components/ui/Button';
import {Badge} from '../../components/ui/Field';
import {StateHelp, useStateNavigation} from './StateBrowser';
import {openingStateRows, type Row} from './opening-state';
import {shouldEnterStateDetail} from './state-description';
import {INITIAL_ARRAY_PAGE_SIZE, initialTextPreview, initialValueChildren, initialValueSize, initialValueText, type InitialValueNode} from './initial-state-values';
import shared from './StateBrowser.module.css';
import styles from './OpeningState.module.css';

function InitialValues({rows}: {rows: Row[]}) {
  const {t} = useTranslation('worlds');
  const {id, root, mobile, current, enter, back} = useStateNavigation<InitialValueNode>(rows, '[data-modal-body]');
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [limits, setLimits] = useState<Map<string, number>>(() => new Map());
  const [fullText, setFullText] = useState<Set<string>>(() => new Set());
  useEffect(() => {setExpanded(new Set()); setLimits(new Map()); setFullText(new Set());}, [rows]);

  const renderChildren = (node: InitialValueNode, depth: number): ReactNode => {
    const limit = limits.get(node.path) ?? INITIAL_ARRAY_PAGE_SIZE;
    const children = initialValueChildren(node, limit);
    const remaining = Array.isArray(node.value) ? node.value.length - children.length : 0;
    return <>
      {children.map(child => renderNode(child, depth, node.key))}
      {remaining > 0 && <div className={styles.more}><Button variant="text" size="compact" onClick={() => setLimits(previous => new Map(previous).set(node.path, limit + INITIAL_ARRAY_PAGE_SIZE))}>{t('worlds:showRemaining',{count:remaining})}</Button></div>}
    </>;
  };
  const renderNode = (node: InitialValueNode, depth: number, parentLabel: string, overridden?: boolean): ReactNode => {
    const count = initialValueSize(node.value);
    const triggerId = id + ':' + node.path, panelId = triggerId + ':content';
    const drill = shouldEnterStateDetail(mobile, depth), open = expanded.has(node.path);
    const rowClass = shared.nodeHeading + ' ' + styles.fieldRow;
    const rootField = overridden !== undefined;
    const fieldName = <span className={styles.fieldName}>
      <span className={styles.label} title={node.key}>{node.key}</span>
      {overridden !== undefined && <span id={triggerId + ':source'}><Badge>{t(overridden ? 'openingOverride' : 'worldDefault')}</Badge></span>}
    </span>;
    if (count > 0) return <div key={node.path} className={shared.node}>
      <RowButton className={rowClass} data-root={rootField} id={triggerId}
        aria-label={t(drill ? 'worlds:viewPath' : open ? 'worlds:collapsePath' : 'worlds:expandPath', {path:node.path})}
        aria-describedby={[overridden !== undefined && triggerId + ':source', triggerId + ':count'].filter(Boolean).join(' ')}
        aria-expanded={drill ? undefined : open} aria-controls={drill ? undefined : panelId} onClick={() => {
          if (drill) {enter(node, parentLabel, triggerId); return;}
          setExpanded(previous => {const next = new Set(previous); if (next.has(node.path)) next.delete(node.path); else next.add(node.path); return next;});
        }}>
        <ChevronRight size={16} aria-hidden="true"/>
        {fieldName}
        <span className={styles.count} id={triggerId + ':count'}>{t('worlds:itemCount', {count})}</span>
      </RowButton>
      {!drill && <div id={panelId} className={shared.children} hidden={!open}>{open && renderChildren(node, depth + 1)}</div>}
    </div>;
    const text = initialValueText(node.value), preview = initialTextPreview(text), showFull = fullText.has(node.path);
    return <div key={node.path} className={shared.node}>
      <div className={rowClass} data-root={rootField}>
        {fieldName}
        <div className={styles.value}>
          <span className={styles.valueText} title={text}>{preview.text}</span>
          {preview.shortened && <Button variant="text" size="compact" aria-expanded={showFull} aria-controls={panelId} aria-label={t(showFull?'worlds:collapseFullText':'worlds:expandFullText',{path:node.path})} onClick={() => setFullText(previous => {const next = new Set(previous); if (next.has(node.path)) next.delete(node.path); else next.add(node.path); return next;})}>{showFull ? t('collapseFullText2') : t('expandFullText2')}</Button>}
        </div>
      </div>
      {preview.shortened && <div id={panelId} className={styles.fullText} hidden={!showFull}>{showFull && text}</div>}
    </div>;
  };
  const help = <StateHelp label={t('aboutOpeningState')}>{t('theseAreTheInitialStoryValuesUsed')}</StateHelp>;
  return <div ref={root} className={shared.browser}>
    <section className={shared.stateScope} data-scope="run">
      {current ? <>
        <div className={shared.toolbar}>
          <Button variant="text" size="compact" icon={<ChevronLeft size={16}/>} onClick={back}>{t('worlds:backTo',{name:current.parentLabel})}</Button>
          {help}
        </div>
        <div className={shared.detailHeading}><h3 id={id + '-detail'} tabIndex={-1}>{current.data.key}</h3><p>{t('worlds:runStatePath',{path:current.data.path})}</p></div>
        {renderChildren(current.data, 0)}
      </> : <>
        <div className={shared.scopeHeading + ' ' + shared.toolbar}><h3>{t('runState')}</h3>{help}</div>
        {rows.length ? rows.map(row => renderNode({key: row.name, path: row.name, value: row.value}, 0, t('runState'), row.overridden))
          : <p>{t('thisWorldHasNoDeclaredRunState')}</p>}
      </>}
    </section>
  </div>;
}

export function OpeningState({state, override}: {state: StateSchema | undefined; override: unknown}) {
  const {t} = useTranslation('worlds');
  const result = useMemo(() => {
    try {return {rows: openingStateRows(state, override), error: null};}
    catch (reason) {return {rows: [], error: {reason}};}
  }, [state, override]);
  if (result.error) return <ErrorNotice message={t('theInitialStateForThisOpeningIs')+' · '+errorMessage(result.error.reason,'worlds:couldNotValidateState')}/>;
  return <InitialValues rows={result.rows}/>;
}
