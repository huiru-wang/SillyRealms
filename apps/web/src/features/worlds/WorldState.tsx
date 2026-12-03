import {ErrorNotice} from '../../app/ui';
import {errorMessage} from '../../i18n/errors.ts';
import {useTranslation} from 'react-i18next';
import {useEffect, useMemo, useState} from 'react';
import {ChevronLeft, ChevronRight} from 'lucide-react';
import type {StateSchema, StateScope} from '@sillyrealms/sdk/state-validation';
import {Button, RowButton} from '../../components/ui/Button';
import {describeWorldState, shouldEnterStateDetail, stateDescriptionLabel, type StateDescriptionGroup, type StateDescriptionNode} from './state-description';
import {InfoHelp} from '../../components/ui/InfoHelp';
import {useStateNavigation} from './StateBrowser';
import styles from './StateBrowser.module.css';

function StateName({node}: {node: StateDescriptionNode}) {
  const {t} = useTranslation('worlds');
  const typeLabels: Record<StateDescriptionNode['type'], string> = {
  string: t('string'), number: t('number'), boolean: t('boolean'), json: 'JSON', object: t('object'),
  array: t('array'), null: t('null'), mixed: t('mixed'), unknown: t('unspecified'),
};
  return <span className={styles.stateName}><span>{stateDescriptionLabel(node)}</span><span className={styles.stateType}>{typeLabels[node.type]}</span></span>;
}

function StateDescription({node}: {node: StateDescriptionNode}) {
  return <>
    {node.description && <p className={styles.description}>{node.description}</p>}
    {node.rootRule && <p className={styles.description}>{node.rootRule}</p>}
  </>;
}

function StateBrowser({groups}: {groups: StateDescriptionGroup[]}) {
  const {t} = useTranslation('worlds');
  const scopes = {
  global: {title: t('globalState'), description: t('sharedByAllSessionsInThisWorld')},
  session: {title: t('sessionState'), description: t('storedSeparatelyForEachSession')},
  run: {title: t('runState'), description: t('changesAsTheStoryProgressesInitialValues')},
};
  const {id, root, mobile, current: visit, enter, back} = useStateNavigation<{scope: StateScope; node: StateDescriptionNode}>(groups, '[data-world-content]');
  const current = visit?.data;
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  useEffect(() => {setExpanded(new Set());}, [groups]);
  const renderNode = (node: StateDescriptionNode, scope: StateScope, depth: number, parentLabel: string) => {
    const identity = scope + ':' + node.path, label = stateDescriptionLabel(node);
    const triggerId = id + ':' + identity, panelId = triggerId + ':content';
    const hasChildren = node.children.length > 0;
    const drill = hasChildren && shouldEnterStateDetail(mobile, depth);
    const open = expanded.has(identity);
    return <div className={styles.node} key={node.path}>
      {hasChildren ? <RowButton className={styles.nodeHeading} id={triggerId}
          aria-label={t(open && !drill ? 'worlds:collapseDescription' : 'worlds:expandDescription', {path: node.path})}
          aria-expanded={drill ? undefined : open} aria-controls={drill ? undefined : panelId} onClick={() => {
            if (drill) {enter({scope, node}, parentLabel, triggerId); return;}
            setExpanded(previous => {const next = new Set(previous); if (next.has(identity)) next.delete(identity); else next.add(identity); return next;});
          }}>
          <ChevronRight aria-hidden="true" size={16}/>
          <StateName node={node}/>
      </RowButton> : <div className={styles.nodeHeading}><StateName node={node}/></div>}
      <StateDescription node={node}/>
      {hasChildren && !drill && <div id={panelId} hidden={!open} className={styles.children}>
        {open && node.children.map(child => renderNode(child, scope, depth + 1, label))}
      </div>}
    </div>;
  };
  return <div ref={root} className={styles.browser}>
    {current ? <section className={styles.stateScope} data-scope={current.scope}>
      <Button variant="text" size="compact" icon={<ChevronLeft size={16}/>} onClick={back}>{t('worlds:backTo',{name:visit.parentLabel})}</Button>
      <div className={styles.detailHeading}>
        <h3 id={id + '-detail'} tabIndex={-1}><StateName node={current.node}/></h3>
        <p>{scopes[current.scope].title} · {current.node.path}</p>
        <StateDescription node={current.node}/>
      </div>
      {current.node.children.map(node => renderNode(node, current.scope, 0, stateDescriptionLabel(current.node)))}
    </section> : groups.map(group => <section key={group.scope} className={styles.stateScope} data-scope={group.scope}>
      <div className={styles.scopeHeading + ' ' + styles.headingWithInfo}>
        <h3>{scopes[group.scope].title}</h3>
        <InfoHelp id={id + ':scope:' + group.scope} label={t('worlds:viewDescription', {path: scopes[group.scope].title})} text={scopes[group.scope].description}/>
      </div>
      {group.nodes.map(node => renderNode(node, group.scope, 0, scopes[group.scope].title))}
    </section>)}
  </div>;
}

export function WorldState({state}: {state: StateSchema | undefined}) {
  const {t} = useTranslation('worlds');
  const result = useMemo(() => {
    try {return {groups: describeWorldState(state), error: null};}
    catch (reason) {return {groups: [], error: {reason}};}
  }, [state]);
  if (result.error) return <ErrorNotice message={t('stateDescriptionsForThisWorldAreCurrently')+' · '+errorMessage(result.error.reason,'worlds:couldNotValidateState')}/>;
  if (!result.groups.length) return <p>{t('thisWorldHasNoStateToDisplay')}</p>;
  return <StateBrowser groups={result.groups}/>;
}
