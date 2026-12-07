import {ErrorNotice} from '../../app/ui';
import { systemNodeCanDisable } from '@sillyrealms/sdk/preset-nodes';
import { InfoHelp } from '../../components/ui/InfoHelp';
import {useNotify} from '../../components/ui/Notifications';
import {Loading} from '../../components/ui/Loading';
import {SidebarToggle} from '../../components/ui/SidebarToggle';
import {errorMessage} from '../../i18n/errors.ts';
import {useTranslation} from 'react-i18next';
import {useManagement} from '../../app/ManagementData';
import {usePagedResource} from '../../data';
import {supportsTextBinding, type ModelConfig} from '../models/types';
import type {PresetType} from './types';
import { SamplingRow } from './SamplingRow';
import { samplingFields } from './sampling';
import {PageHeader} from '../../components/ui/PageHeader';
import {Switch} from '../../components/ui/Switch';
import {SelectField} from '../../components/ui/SelectField';
import {Badge,Input,Textarea} from '../../components/ui/Field';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent, PointerEvent as ReactPointerEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowDown, ArrowUp, Check, ChevronRight, Copy, FileText, GripVertical, Layers3, Plus, SlidersHorizontal, Star, Trash2, Undo2 } from 'lucide-react';
import { Button,IconButton,RowButton,UploadButton } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import type { ContextStrategy, PresetNode, PromptNode, PresetThinkingLevel, WebPreset } from './types';
import { getPresetValidationError, usePresetStore } from './PresetStore';
import { PromptEditorDialog } from './PromptEditorDialog';
import {WorkspaceItem} from '../../components/ui/WorkspaceItem';
import {Menu} from '../../components/ui/Menu';
import type { PromptValue } from './PromptEditorDialog';
import styles from './Presets.module.css';

// Primary: node order and prompt content. Save remains the single primary action.
// Reuse Presets.module.css spacing, typography and Web theme tokens.
type Dialog = { kind: 'createPreset' } | { kind: 'reloadPreset' } | { kind: 'summary' } | { kind: 'node'; node: PromptNode; isNew: boolean; insertAt?: number } | { kind: 'deletePreset' } | { kind: 'deleteNode'; node: PromptNode };
type DropTarget = { id: string; after: boolean };
type Drag = { id: string; pointerId: number; startY: number; x: number; y: number; active: boolean; target: DropTarget | null; frame: number; handle: HTMLButtonElement; dispose: () => void };

export function PresetLibraryPage() {
  const {t} = useTranslation('presets');
 const notify=useNotify();
  const STRATEGIES: { id: ContextStrategy; label: string; hint: string }[] = [
  { id: 'rolling_summary', label: t('rollingSummary'), hint: t('summarizeEarlierConversationAndKeepRecentTurns') },
  { id: 'sliding_window', label: t('slidingWindow'), hint: t('keepRecentTurnsAndRemoveEarlierOnes') },
];
  const THINKING_LEVELS: { value: PresetThinkingLevel; label: string }[] = [
  { value: 'minimal', label: t('minimal') },
  { value: 'low', label: t('low') },
  { value: 'medium', label: t('medium') },
  { value: 'high', label: t('high') },
  { value: 'xhigh', label: t('extraHigh') },
  { value: 'max', label: t('maximum') },
];
  const store = usePresetStore();
  const { draftById, isDirty, editPreset, savePreset, revertPreset, createPreset, duplicatePreset, deletePreset, setDefaultPreset, getDefaultPrompt } = store;
  const { presetId } = useParams<{ presetId?: string }>();
  const presets = store.sortedPresets;
  const loading = store.loading || store.replyCatalog.loading;
  const {modelsRevision}=useManagement();
  const models=usePagedResource<ModelConfig>('v1/api-model-configs?limit=100',modelsRevision,true);
  const selectedId = presetId ?? store.defaultPresetId ?? store.replyDefaultId ?? presets[0]?.id;
  const preset = selectedId && Object.hasOwn(draftById, selectedId) ? draftById[selectedId] : undefined;
  const type = preset?.type ?? presets.find(item=>item.id===selectedId)?.type ?? 'narrative';
  const reply = type === 'reply_assist';
  const defaultPresetId = reply ? store.replyDefaultId : store.defaultPresetId;
  useEffect(()=>{if(selectedId)void store.loadDetail(selectedId);},[selectedId,store.loadDetail]);
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [drop, setDrop] = useState<DropTarget | null>(null);
  const contentRef = useRef<HTMLFormElement>(null);
  const groupRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const positions = useRef(new Map<string, number>());
  const drag = useRef<Drag | null>(null);
  const formId = useId();
  const dirty = !!preset && isDirty(preset.id);

  useLayoutEffect(() => {
    document.getElementById('main-content')?.scrollTo({ top: 0 });
  }, []);
  useLayoutEffect(() => {
    cancelCurrentDrag();
    const element = contentRef.current;
    if (element) element.scrollTop = positions.current.get(selectedId ?? '') ?? 0;
    setDialog(null);
    return () => { if (element && selectedId) positions.current.set(selectedId, element.scrollTop); };
  }, [selectedId]);
  useEffect(() => {
    const cancel = () => cancelCurrentDrag();
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('blur', cancel);
      const current = drag.current; drag.current = null;
      if (current) { cancelAnimationFrame(current.frame); current.dispose(); }
    };
  }, []);

  function cancelCurrentDrag() {
    const current = drag.current; drag.current = null;
    if (current) { cancelAnimationFrame(current.frame); current.dispose(); }
    setDragId(null); setDrop(null);
  }

  function update(patch: Partial<WebPreset>) {
    if (preset) editPreset(preset.id, current => ({ ...current, ...patch }));
  }
  async function perform(fn:()=>Promise<unknown>){try{await fn();}catch(error){notify({error:error instanceof Error?error:t('operationFailed')});}}
  async function save(event: FormEvent) {
    event.preventDefault();if(!preset)return;
    const validation=getPresetValidationError(preset);if(validation){notify({error:validation});return;}
    await perform(async()=>{await savePreset(preset.id);notify({key:'presets:presetSaved'});});
  }
  function select(id:string){navigate('/presets/'+encodeURIComponent(id));}
  function create(){setDialog({kind:'createPreset'});}
  function createForType(type:PresetType){void perform(async()=>{const id=await createPreset(type);setDialog(null);select(id);requestAnimationFrame(()=>nameRef.current?.select());});}
  function changeNode(id: string, transform: (node: PromptNode) => PromptNode) {
    if (preset) editPreset(preset.id, current => ({ ...current, nodes: current.nodes.map(node => node.kind !== 'context' && node.id === id ? transform(node) : node) }));
  }
  function moveNode(id: string, offset: number) {
    if (!preset) return;
    const from = preset.nodes.findIndex(node => node.id === id);
    const to = from + offset;
    if (from < 0 || to < 0 || to >= preset.nodes.length) return;
    const node = preset.nodes[from];
    if (node.kind !== 'custom') return;
    const next = [...preset.nodes];
    next.splice(from, 1); next.splice(to, 0, node);
    update({ nodes: next });
    notify({key:'presets:nodeMoved',values:{name:node.name,position:to+1}});

    requestAnimationFrame(() => {
      const moved = groupRef.current?.querySelector<HTMLElement>('[data-preset-node="' + CSS.escape(id) + '"]');
      moved?.querySelector<HTMLButtonElement>('button[data-node-drag-handle]')?.focus({ preventScroll: true });
      moved?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    });
  }
  function inDragArea(x: number, y: number) {
    const group = groupRef.current?.getBoundingClientRect();
    const pane = contentRef.current?.getBoundingClientRect();
    return !!group && !!pane && x >= Math.max(group.left, pane.left) && x <= Math.min(group.right, pane.right)
      && y >= Math.max(group.top - 6, pane.top) && y <= Math.min(group.bottom + 6, pane.bottom);
  }
  function targetAt(x: number, y: number, id: string): DropTarget | null {
    if (!inDragArea(x, y)) return null;
    const rows = [...(groupRef.current?.querySelectorAll<HTMLElement>('[data-preset-node]') ?? [])].filter(row => row.dataset.presetNode !== id);
    if (!rows.length) return null;
    const before = rows.find(row => y < row.getBoundingClientRect().top + row.offsetHeight / 2);
    return before ? { id: before.dataset.presetNode!, after: false } : { id: rows.at(-1)!.dataset.presetNode!, after: true };
  }
  function trackPointer(event: PointerEvent) {
    const current = drag.current;
    if (!current || event.pointerId !== current.pointerId) return;
    current.x = event.clientX; current.y = event.clientY;
    if (!current.active && Math.abs(event.clientY - current.startY) < 5) return;
    current.active = true;
    event.preventDefault();
    setDragId(current.id);
    current.target = targetAt(event.clientX, event.clientY, current.id);
    setDrop(current.target);
  }
  function beginDrag(event: ReactPointerEvent<HTMLButtonElement>, id: string) {
    if (!event.isPrimary || event.button !== 0) return;
    cancelCurrentDrag();
    event.preventDefault(); event.currentTarget.focus();

    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const current: Drag = { id, pointerId: event.pointerId, startY: event.clientY, x: event.clientX, y: event.clientY, active: false, target: null, frame: 0, handle, dispose: () => { } };
    drag.current = current;
    // Document listeners also finish a drag if pointer capture is lost or the
    // release lands outside the handle/node list.
    const move = (pointer: PointerEvent) => trackPointer(pointer);
    const up = (pointer: PointerEvent) => endDrag(pointer);
    const cancel = (pointer: PointerEvent) => endDrag(pointer, true);
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    current.dispose = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      if (handle.hasPointerCapture(current.pointerId)) handle.releasePointerCapture(current.pointerId);
    };
    const scroll = () => {
      if (drag.current !== current) return;
      const pane = contentRef.current;
      if (pane && current.active && inDragArea(current.x, current.y)) {
        const bounds = pane.getBoundingClientRect();
        const speed = current.y < bounds.top + 48 ? -9 : current.y > bounds.bottom - 48 ? 9 : 0;
        if (speed) { pane.scrollTop += speed; current.target = targetAt(current.x, current.y, id); setDrop(current.target); }
      }
      current.frame = requestAnimationFrame(scroll);
    };
    current.frame = requestAnimationFrame(scroll);
  }
  function endDrag(event: PointerEvent, cancel = false) {
    const current = drag.current;
    if (!current || event.pointerId !== current.pointerId) return;
    cancelAnimationFrame(current.frame); drag.current = null;
    current.dispose();
    if (current.active) {
      // A release must not activate whichever control lies below the pointer.
      const suppressClick = (click: MouseEvent) => { click.preventDefault(); click.stopPropagation(); };
      window.addEventListener('click', suppressClick, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener('click', suppressClick, true), 0);
    }
    const target = !cancel && current.active ? targetAt(event.clientX, event.clientY, current.id) : null;
    if (target && preset) {
      const nodes = preset.nodes.filter(node => node.id !== current.id);
      const item = preset.nodes.find(node => node.id === current.id);
      const targetIndex = nodes.findIndex(node => node.id === target.id);
      if (item && item.kind !== 'system' && targetIndex >= 0) {
        nodes.splice(targetIndex + (target.after ? 1 : 0), 0, item);
        update({ nodes }); notify({key:'presets:nodeOrderUpdated'});
      }
    }
    setDragId(null); setDrop(null);
  }
  function openCustom(insertAt = preset?.nodes.length ?? 0) {
    setDialog({ kind: 'node', isNew: true, insertAt, node: {
      id: globalThis.crypto?.randomUUID?.() ?? 'node-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2),
      name: '', kind: 'custom', role: 'system', prompt: '', enabled: true,
    } });
  }
  function nodeName(node: PresetNode) {
    if (node.kind === 'context') return t('context');
    if (node.kind === 'custom') return node.name;
    return t('systemNodes.' + (node.id === 'currentState' ? 'worldState' : node.id));
  }
  function nodeRow(node: PresetNode, index: number) {
    const source = node.kind === 'context' || node.kind === 'system' ? 'builtin' : node.kind;
    const name = nodeName(node);
    const infoId = formId + '-node-' + index;
    const heading = <span className={styles.nodeName} title={name}>{name}</span>;
    const badge = <Badge className={styles.nodeSource} id={infoId+'-source'} data-variant={'node-'+source}>
      {t(source === 'custom' ? 'custom' : 'sourceBuiltin')}
    </Badge>;
    if (node.kind === 'context') return <div className={styles.nodeRow} key={node.id} data-preset-node={node.id}
      data-drop={drop?.id === node.id ? (drop.after ? 'after' : 'before') : undefined}>
      <span className={styles.nodeLead} aria-hidden="true"><FileText size={16} /></span>
      <div className={styles.nodeMain}>{heading}<small title={t('contextInsertion')}>{t('contextInsertion')}</small></div>
      {badge}
    </div>;
    const switchableSystem = node.kind === 'system' && systemNodeCanDisable(reply ? 'reply_assist' : 'narrative', node.id);
    const movable = node.kind === 'custom';
    const role = t(({system:'systemMessage',user:'userMessage',assistant:'assistantMessage'} as const)[node.role]);
    return <div className={styles.nodeRow} key={node.id} data-preset-node={node.id}
      data-custom-node={movable ? node.id : undefined} data-disabled={!node.enabled}
      data-dragging={dragId === node.id} data-drop={drop?.id === node.id ? (drop.after ? 'after' : 'before') : undefined}>
      {movable ? <IconButton className={styles.dragHandle} data-node-drag-handle aria-label={t('presets:dragNode',{name})} title={t('dragToReorderOrUseTheArrow')}
        onPointerDown={event => beginDrag(event, node.id)}
        onKeyDown={event => {
          if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {event.preventDefault(); cancelCurrentDrag(); moveNode(node.id, event.key === 'ArrowUp' ? -1 : 1);}
          if (event.key === 'Escape' && drag.current) {event.preventDefault(); cancelCurrentDrag();}
        }}><GripVertical size={16} /></IconButton>
        : <span className={styles.nodeLead} aria-hidden="true">{node.id === 'main' ? <SlidersHorizontal size={16} /> : <FileText size={16} />}</span>}
      <RowButton className={styles.nodeMain} data-node-edit aria-describedby={infoId+'-source '+infoId+'-description'} aria-label={t('presets:editNode',{name})}
        onClick={() => setDialog({kind: 'node', node, isNew: false})}>
        {heading}
        <small id={infoId+'-description'} title={role}>{role}</small>
      </RowButton>
      <div className={styles.nodeState}>{movable || switchableSystem
        ? <Switch checked={node.enabled} label={t('presets:enableNode',{name})}
          onChange={() => changeNode(node.id, current => ({...current, enabled: !current.enabled}))} />
        : <span className={styles.nodeFixed}>{t('alwaysEnabled')}</span>}</div>
      {badge}
      <Menu context="node" label={t('presets:moreNodeActions',{name})} items={[
        ...(movable?[
          {label:t('moveUp'),icon:<ArrowUp size={14}/>,disabled:index===0,onSelect:()=>moveNode(node.id,-1)},
          {label:t('moveDown'),icon:<ArrowDown size={14}/>,disabled:index===preset!.nodes.length-1,onSelect:()=>moveNode(node.id,1)}
        ]:[]),
        {label:t('insertAbove'),icon:<Plus size={14}/>,separatorBefore:movable,onSelect:()=>openCustom(index)},
        {label:t('insertBelow'),icon:<Plus size={14}/>,onSelect:()=>openCustom(index+1)},
        ...(movable?[{label:t('deleteNode'),icon:<Trash2 size={14}/>,danger:true,separatorBefore:true,onSelect:()=>setDialog({kind:'deleteNode',node})}]:[])
      ]}/>
    </div>;
  }

  function applyPrompt(value: PromptValue) {
    if (!preset || !dialog) return;
    if (dialog.kind === 'summary') update({ summaryPrompt: value.prompt });
    if (dialog.kind === 'node') {
      const next = dialog.node.kind !== 'system' ? {...dialog.node, ...value} : {...dialog.node, prompt: value.prompt};
      if (dialog.isNew) {
        const nodes = [...preset.nodes];
        nodes.splice(dialog.insertAt ?? nodes.length, 0, next);
        update({nodes});
        requestAnimationFrame(() => groupRef.current?.querySelector<HTMLElement>('[data-preset-node="' + CSS.escape(next.id) + '"]')?.scrollIntoView({
          block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
        }));
      } else changeNode(next.id, () => next);
    }
  }

  return <section className={styles.page} data-preset-workspace data-detail={!!presetId}>
    <PageHeader title={t('presets')} className={styles.pageHeader} identityClassName={styles.pageIdentity} actions={<>

      <UploadButton data-action="import-preset" aria-label={t('importPreset')} accept=".json,application/json" disabled={store.busy} onChange={event=>{const file=event.target.files?.[0];if(file)void perform(async()=>select(await store.importPreset(await file.text())));}}>{t('import')}</UploadButton>
      <Button variant="primary" data-action="create-preset" disabled={store.busy} aria-label={t('newPreset')} icon={<Plus size={16}/>} onClick={create}>{t('newPreset')}</Button>
    </>}/>

    <div className={styles.workspace}>
      <section className={styles.library} aria-label={t('presetLibrary')}>
        {loading&&<Loading text={t('loadingPresets')}/>}
        {store.error&&<ErrorNotice message={t('sessions:narrativePreset')+' · '+errorMessage(store.error)} onRetry={()=>store.reload()}/>}
        {store.replyCatalog.error&&<ErrorNotice message={t('sessions:assistPreset')+' · '+errorMessage(store.replyCatalog.error)} onRetry={()=>store.replyCatalog.reload()}/>}
        <div className={styles.presetList} data-preset-list tabIndex={0} aria-label={t('presetList')}>
          {presets.map(item => <WorkspaceItem key={item.id} to={'/presets/'+encodeURIComponent(item.id)} selected={item.id===selectedId} data-preset-item={item.id}>
            <span className={styles.itemHeading}><strong data-preset-title title={item.name}>{item.name || t('untitledPreset')}</strong>
              {isDirty(item.id) && <span className={styles.dirtyDot} title={t('unsaved')} aria-label={t('unsaved')} />}
              {item.id === (item.type === 'reply_assist' ? store.replyDefaultId : store.defaultPresetId) && <Badge className={styles.defaultState} data-status="default">{t('default')}</Badge>}
            </span>
            <span className={styles.itemMeta}>
              <span data-preset-description className={styles.itemDescription} title={item.description || undefined}>{item.description || t('noDescription')}</span>
              <span className={styles.itemType}><Badge>{t(item.type === 'reply_assist' ? 'sessions:assistPreset' : 'sessions:narrativePreset')}</Badge></span>
            </span>
          </WorkspaceItem>)}
          {!loading && !store.error && !store.replyCatalog.error && !presets.length && <div className={styles.emptyList}><Layers3 size={24} /><p>{t('noPresetsYet')}</p>
            <Button data-action="create-preset" size="compact" variant="ghost" onClick={create}>{t('createYourFirstPreset')}</Button>
          </div>}
        </div>
      </section>

      <section className={styles.editor} aria-label={t('presetConfiguration')}>
        {selectedId&&store.detailsLoading[selectedId]&&<Loading text={t('loadingPresetDetails')}/>}
        {selectedId&&store.detailErrors[selectedId]&&<ErrorNotice message={store.detailErrors[selectedId]} onRetry={()=>void store.loadDetail(selectedId,true)}/>}
        {preset&&store.conflicts[preset.id]&&<div><ErrorNotice message={t('thisPresetChangedElsewhereYourDraftIs')}/><Button onClick={()=>setDialog({kind:'reloadPreset'})}>{t('loadServerVersion')}</Button></div>}
        <div className={styles.editorHeader}>
          <div className={styles.editorTitle}>
            <SidebarToggle className={styles.detailToggle}/>
            {preset && <h2 title={preset.name}>{preset.name || t('untitledPreset')}</h2>}
          </div>
          {preset && <span className={styles.saveState} data-dirty={dirty}>{dirty ? <><span className={styles.dirtyDot} />{t('unsaved')}</> : <><Check size={12} />{t('saved')}</>}</span>}
          {preset && <div className={styles.editorActions}>
            <Menu context="preset" key={preset.id} label={t('morePresetActions')} items={[
              {label:t('setAsDefault'),icon:<Star size={14}/>,disabled:preset.id===defaultPresetId,onSelect:()=>void perform(async()=>{await setDefaultPreset(preset.id);notify({key:'presets:setAsTheDefaultPreset'});})},
              {label:t('duplicatePreset'),icon:<Copy size={14}/>,onSelect:()=>void perform(async()=>select(await duplicatePreset(preset.id)))},
              {label:t('discardChanges'),icon:<Undo2 size={14}/>,disabled:!dirty,onSelect:()=>{revertPreset(preset.id);notify({key:'presets:restoredTheSavedVersion'});}},
              {label:t('exportSavedPreset'),href:'/api/v1/presets/'+encodeURIComponent(preset.id)+'/export'},
              {label:t('deletePreset'),icon:<Trash2 size={14}/>,danger:true,separatorBefore:true,onSelect:()=>setDialog({kind:'deletePreset'})}
            ]}/>
            <Button type="submit" form={formId} variant="primary" aria-label={t('savePreset')} disabled={!dirty||store.busy}>{t('savePreset')}</Button>
          </div>}
        </div>
        {preset ? <form id={formId} key={preset.id} ref={contentRef} noValidate onSubmit={save} className={styles.editorContent} data-preset-content tabIndex={0} aria-label={t('presetConfigurationContent')}>

          <section className={styles.formSection} aria-labelledby={formId + '-basic'} data-preset-section="basic">
            <div className={styles.sectionHeading}><h3 id={formId + '-basic'}>{t('basicInformation')}</h3></div>
            <div className={styles.basicFields}>
              <label className={styles.field}>{t('presetName')}<Input ref={nameRef} aria-label={t('presetName')} required value={preset.name} onChange={event => update({ name: event.target.value })} /></label>
              <label className={styles.field}>{t('presetDescription')}<Input aria-label={t('presetDescription')} placeholder={t('brieflyDescribeThisPresetSStorytellingStyle')} value={preset.description} onChange={event => update({ description: event.target.value })} /></label>
            </div>
          </section>
          <section className={styles.formSection} aria-labelledby={formId + '-model'} data-preset-section="model">
            <div className={styles.sectionHeading}><h3 id={formId + '-model'}>{t('modelParameters')}</h3></div>
            <SelectField fieldClassName={styles.field} label={t('sessions:apiModel')} className={styles.modelSelect} value={preset.apiModelConfigId??''} onChange={event=>update({apiModelConfigId:event.target.value||null})}>
                <option value="">{t('settings:unset')}</option>{preset.apiModelConfigId&&!models.page?.items.some(item=>item.id===preset.apiModelConfigId)&&<option value={preset.apiModelConfigId}>{t('sessions:currentModel')}</option>}{models.page?.items.filter(supportsTextBinding).map(model=><option key={model.id} value={model.id}>{model.name} · {model.modelId}</option>)}
              </SelectField>
            <div className={styles.settingsGroup}>
              {samplingFields.map(field => <SamplingRow key={field.key} field={field} value={preset[field.key]}
                onChange={value => update({ [field.key]: value })} />)}
              <div className={styles.parameterRow}>
                <div className={styles.settingCopy}>
                  <label htmlFor={formId + '-thinking'}>{t('reasoning')}</label>
                  <InfoHelp id={formId + '-thinking-help'} label={t('parameterHelp', { label: t('reasoning') })} text={t('appliesToModelsWithReasoningSupportAnd')} />
                </div>
                <Switch id={formId + '-thinking'} checked={preset.thinkingEnabled} label={t('enableReasoning')} describedBy={formId + '-thinking-help'} onChange={() => update({ thinkingEnabled: !preset.thinkingEnabled })} />
              </div>
              {preset.thinkingEnabled && <SelectField fieldClassName={styles.parameterRow} labelClassName={styles.settingCopy}
                label={t('reasoningLevel')} labelAction={<InfoHelp id={formId + '-thinking-level-help'} label={t('parameterHelp', { label: t('reasoningLevel') })} text={t('appliesWhenReasoningIsEnabledUnsupportedLevels')} />}
                className={styles.parameterInput} id={formId + '-thinking-level'} aria-describedby={formId + '-thinking-level-help'} value={preset.thinkingLevel??''} onChange={event => update({ thinkingLevel: event.target.value ? event.target.value as PresetThinkingLevel : undefined })}>
                  <option value="">{t('default')}</option>
                  {THINKING_LEVELS.map(level => <option key={level.value} value={level.value}>{level.label}</option>)}
                </SelectField>}
            </div>
          </section>
          <section className={styles.formSection} aria-labelledby={formId + '-context'} data-preset-section="context">
            <div className={styles.sectionHeading}><h3 id={formId + '-context'}>{t('context')}</h3></div>
            {!reply && <fieldset className={styles.strategyField}><legend>{t('historyStrategy')}</legend>
              <div className={styles.strategies}>{STRATEGIES.map(strategy => <label key={strategy.id} className={styles.strategyChoice}>
                <input type="radio" name={'strategy-' + preset.id} value={strategy.id} checked={preset.contextStrategy === strategy.id} onChange={() => update({ contextStrategy: strategy.id })} />
                <span className={styles.strategyBody}>
                  <span className={styles.strategyTitle}><strong>{strategy.label}</strong><span className={styles.strategyCheck} aria-hidden="true"><Check size={12} /></span></span>
                  <small>{strategy.hint}</small>
                </span>
              </label>)}</div>
            </fieldset>}
            <div className={styles.budgetRow}>
              {!reply && <label className={styles.field}>{t('maximumInputContext')}<div className={styles.numberField}><Input aria-label={t('maximumInputContext')} type="number" required min={2} step={1} value={preset.maxContextTokens || ''} onChange={event => update({ maxContextTokens: Number(event.target.value) })} /><span>tokens</span></div></label>}
              <label className={styles.field}>{t('maximumOutputLength')}<div className={styles.numberField}><Input aria-label={t('maximumOutputLength')} type="number" required min={1} step={1} value={preset.maxOutputTokens || ''} onChange={event => update({ maxOutputTokens: Number(event.target.value) })} /><span>tokens</span></div></label>
            </div>
            {!reply && <RowButton className={styles.summaryButton} onClick={() => setDialog({ kind: 'summary' })}>
              <FileText size={16} aria-hidden="true" /><span><strong>{t('summaryPrompt')}</strong><small>{preset.contextStrategy === 'sliding_window' ? t('slidingWindowsDoNotUseSummaries') : t('editThePromptUsedToSummarizeHistory')}</small></span><ChevronRight size={16} aria-hidden="true" />
            </RowButton>}
          </section>
          <section className={styles.formSection} aria-labelledby={formId + '-nodes'} data-preset-section="nodes">
            <div className={styles.sectionHeading}>
              <h3 id={formId + '-nodes'}>{t('promptArrangement')}</h3>
              <Button size="compact" variant="ghost" icon={<Plus size={15}/>} data-add-node onClick={()=>openCustom()}>{t('addNode')}</Button>
            </div>
            <div className={styles.nodeStack} ref={groupRef} data-preset-nodes>
              {preset.nodes.map(nodeRow)}
            </div>
            <p className={styles.fieldHelp}>{t('promptsFollowTheListOrderCustomNodes')}</p>
          </section>
        </form> : <div className={styles.emptyEditor}><Layers3 size={32} /><h2>{presetId ? t('presetNotFound') : t('startWithAPreset')}</h2><p>{presetId ? t('thisPresetMayHaveBeenDeletedReturn') : t('createAPresetToDefineYourStorytelling')}</p><Button data-action={presetId ? undefined : 'create-preset'} onClick={presetId ? () => navigate('/presets') : create}>{presetId ? t('backToPresets') : t('newPreset')}</Button></div>}
      </section>
    </div>

    {dialog?.kind === 'createPreset' && <Modal title={t('newPreset')} onClose={()=>setDialog(null)} onBeforeClose={()=>!store.busy}
      footer={<Button disabled={store.busy} onClick={()=>setDialog(null)}>{t('cancel')}</Button>}>
      <div className={styles.presetTypeChoices} role="group" aria-label={t('sessions:presetType')}>
        <Button disabled={store.busy} onClick={()=>createForType('narrative')}>{t('sessions:narrativePreset')}</Button>
        <Button disabled={store.busy} onClick={()=>createForType('reply_assist')}>{t('sessions:assistPreset')}</Button>
      </div>
    </Modal>}
    {preset && dialog && (dialog.kind === 'summary' || dialog.kind === 'node') && <PromptEditorDialog
      replyAssist={reply}
      key={dialog.kind === 'node' ? dialog.node.id : dialog.kind}
      title={dialog.kind === 'summary' ? t('summaryPrompt') : dialog.isNew ? t('addCustomNode') : nodeName(dialog.node)}
      metadata={dialog.kind === 'node' && dialog.node.kind !== 'system'}
      nodeId={dialog.kind === 'node' ? dialog.node.id : undefined}
      initialValue={dialog.kind === 'node' ? dialog.node : {name: '', role: 'system', prompt: preset.summaryPrompt}}
      description={dialog.kind === 'summary' ? t('summarizeEarlierStoryContentWhilePreservingRelationships')
        : dialog.node.kind !== 'system' ? t('chooseAMessageRoleWriteThePrompt') : t('editThisNodeSPromptSystemVariables')}
      onRestore={dialog.kind === 'node' && dialog.node.kind === 'system' ? () => getDefaultPrompt(dialog.node.id,type) : undefined}
      onApply={applyPrompt} onClose={() => setDialog(null)} />}
    {preset&&dialog?.kind==='reloadPreset'&&<Modal title={t('loadServerVersion')} onClose={()=>setDialog(null)} footer={<><Button onClick={()=>setDialog(null)}>{t('cancel')}</Button><Button variant="primary" onClick={()=>{void store.loadDetail(preset.id,true);setDialog(null);}}>{t('discardDraftAndLoad')}</Button></>}><p>{t('unsavedEditsToThisPresetWillBe')}</p></Modal>}
    {preset && dialog?.kind === 'deletePreset'  && <Modal title={t('deletePreset')} onClose={() => setDialog(null)}
      footer={<div className={styles.dialogActions}><Button onClick={() => setDialog(null)}>{t('cancel')}</Button><Button variant="primary" intent="danger" onClick={() => {
        const remaining = presets.filter(item => item.id !== preset.id);
        const next = remaining[Math.min(presets.findIndex(item => item.id === preset.id), remaining.length - 1)];
        void perform(async()=>{await deletePreset(preset.id);setDialog(null);navigate(next?'/presets/'+next.id:'/presets');notify({key:'presets:presetDeleted'});});
      }}>{t('deletePreset')}</Button></div>}>
      <p>{t('presets:deleteConfirmation',{name:preset.name})}</p>{preset.id === defaultPresetId && <p>{t('changeTheDefaultPresetInSettingsFirst')}</p>}
    </Modal>}
    {preset && dialog?.kind === 'deleteNode' && <Modal title={t('deleteNode')} onClose={() => setDialog(null)}
      footer={<div className={styles.dialogActions}><Button onClick={() => setDialog(null)}>{t('cancel')}</Button><Button variant="primary" intent="danger" onClick={() => {
        const index = preset.nodes.findIndex(node => node.id === dialog.node.id);
        const remaining = preset.nodes.filter(node => node.id !== dialog.node.id);
        const next = remaining.slice(index).find(node => node.kind !== 'context')
          ?? remaining.slice(0, index).reverse().find(node => node.kind !== 'context');
        update({ nodes: remaining }); setDialog(null);
        requestAnimationFrame(() => {
          const target = next
            ? groupRef.current?.querySelector<HTMLButtonElement>('[data-preset-node="' + CSS.escape(next.id) + '"] button[data-node-edit]')
            : document.querySelector<HTMLButtonElement>('button[data-add-node]');
          target?.focus({ preventScroll: true }); target?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        });
      }}>{t('deleteNode')}</Button></div>}>
      <p>{t('presets:deleteNodeConfirmation',{name:dialog.node.name})}</p>
    </Modal>}
  </section>;
}
