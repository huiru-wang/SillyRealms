import { useEffect, useMemo, useRef, useState } from 'react';
import { useBlocker } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Plus, Star } from 'lucide-react';
import { api, ApiError, json } from '../../client/request.js';
import { useManagement } from '../../controls/management/ManagementData.js';
import { ErrorNotice, Loading } from '../../../ui/app/ui.js';
import { useLibraryWorkspace, WorkspaceItem } from '../../../ui/components/ui/WorkspaceItem.js';
import { Button, IconButton, UploadButton } from '../../../ui/components/ui/Button.js';
import { ConfirmDeleteDialog } from '../../../ui/components/ui/ConfirmDeleteDialog.js';
import { Badge, Field, Input, Textarea } from '../../../ui/components/ui/Field.js';
import { Menu } from '../../../ui/components/ui/Menu.js';
import { PageHeader } from '../../../ui/components/ui/PageHeader.js';
import {PresetPlugins} from './PresetPlugins.js';
import { Modal } from '../../../ui/components/ui/Modal.js';
import { useNotify } from '../../../ui/components/ui/Notifications.js';
import { usePagedResource, useResource } from '../../controls/management/data.js';
import {
  base,
  itemPath,
  presetLabel,
  resetDefinition,
  saveDefinition,
  type Definition,
  type Detail,
  type Extensions,
  type Summary,
} from '../../client/preset-editor.js';
import { InstructionList } from './InstructionList.js';
import styles from './Presets.module.css';

function createDraft(): Definition {
  return {
    id: 'draft',
    name: '',
    instructions: [],
    context: { maxContextTokens: 65536, maxOutputTokens: 8192 },
    version: 1, plugins: {},
  };
}
function exportFile(definition: Definition) {
  const href = URL.createObjectURL(new Blob([JSON.stringify(definition, null, 2)], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = definition.name + '.json';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}
export function PresetLibraryPage() {
  const { t, i18n } = useTranslation('presets');
  const { workspace, wide } = useLibraryWorkspace();
  const modified = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }),
    [i18n.language],
  );
  const { settings, saveSettings } = useManagement();
  const notify = useNotify();
  const [revision, refresh] = useState(0);
  const list = usePagedResource<Summary>(base + '?limit=50', revision);
  const extensions = useResource<Extensions>(base + '/extensions');
  const [detail, setDetail] = useState<Detail>(),
    [draft, setDraft] = useState<Definition>();
  const [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(false),
    [show, setShow] = useState(false);
  const [shared, setShared] = useState(false),
    [conflict, setConflict] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [pendingChange, setPendingChange] = useState<() => void>();
  const [error, setError] = useState<unknown>();
  const controller = useRef<AbortController | null>(null);
  const dirty = !!draft && JSON.stringify(draft) !== JSON.stringify(detail?.definition);
  const defaultId = settings.value?.defaultAgentId;
  const navigationLocked = busy || deleting || resetting || shared || !!pendingChange;
  const blocker = useBlocker(dirty || navigationLocked);
  const discardAction = blocker.state === 'blocked' && !navigationLocked ? blocker.proceed : pendingChange;
  useEffect(() => {
    if (blocker.state === 'blocked' && navigationLocked) blocker.reset();
  }, [blocker, navigationLocked]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  useEffect(() => () => controller.current?.abort(), []);
  function requestChange(action: () => void) {
    if (navigationLocked) return;
    if (dirty) setPendingChange(() => action);
    else action();
  }
  function cancelDiscard() {
    setPendingChange(undefined);
    if (blocker.state === 'blocked') blocker.reset();
  }
  function display(next?: Detail) {
    setDetail(next);
    setDraft(next?.definition);
    setConflict(false);
    setError(undefined);
    setShared(false);
  }
  function read(id: string, open = true) {
    requestChange(() => void load(id, open));
  }
  async function load(id: string, open: boolean) {
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setLoading(true);
    display();
    setShow(open);
    try {
      const value = await api<Detail>(itemPath(id), { signal: request.signal });
      if (!request.signal.aborted) display(value);
    } catch (e) {
      if (!request.signal.aborted) setError(e);
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }
  const deepLink=useRef(new URLSearchParams(location.hash.split('?')[1]).get('id'));
  const initialId=deepLink.current??list.page?.items[0]?.id;
  const removed = useRef<string | null>(null);
  useEffect(() => {
    if (!draft && !loading && !busy && !list.loading && !error && initialId && initialId !== removed.current && (wide||deepLink.current))
      {read(initialId, !!deepLink.current);deepLink.current=null;}
  }, [wide, initialId, draft, loading, list.loading, error, busy]);
  async function commit(operation: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setShared(false);
    setResetting(false);
    try {
      await operation();
      refresh((v) => v + 1);
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 409 && (dirty || resetting))) throw e;
      setConflict(true);
      notify({ error: 'presets:conflict' });
    } finally {
      setBusy(false);
    }
  }
  function write(operation: () => Promise<void>) {
    void commit(operation).catch((error) => notify({ error }));
  }
  function save(copy = false, confirmed = false) {
    if (!draft) return;
    if (!copy && !confirmed && detail && detail.referenceCount > 1) {
      setShared(true);
      return;
    }
    const name = draft.name.trim();
    if (
      !name ||
      ![draft.context.maxContextTokens, draft.context.maxOutputTokens].every((v) => Number.isSafeInteger(v) && v > 0)
    ) {
      notify({ error: 'presets:invalid' });
      return;
    }
    write(async () => {
      const definition = { ...draft, name: copy ? t('copyName', { name }) : name };
      const result = await saveDefinition(definition, detail, copy);
      display(result);
    });
  }
  function start() {
    controller.current?.abort();
    setLoading(false);
    display();
    setDraft(createDraft());
    setShow(true);
  }
  function importFile(file: File) {
    controller.current?.abort();
    setLoading(false);
    write(async () => {
      const result = await saveDefinition(JSON.parse(await file.text()));
      display(result);
      setShow(true);
    });
  }
  const [options,remember]=useState<Extensions>();
  useEffect(()=>{if(extensions.value)remember(extensions.value);},[extensions.value]);
  useEffect(()=>{
    window.addEventListener('focus',extensions.reload);
    return ()=>window.removeEventListener('focus',extensions.reload);
  },[extensions.reload]);
  const selected = detail?.definition.id;
  return (
    <section className={styles.page} data-detail={show} data-preset-workspace>
      <PageHeader
        title={t('title')}
        actions={
          <>
            <UploadButton
              aria-label={t('import')}
              accept=".json,application/json"
              disabled={busy}
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                if (file) requestChange(() => importFile(file));
              }}
            >
              {t('import')}
            </UploadButton>
            <Button variant="primary" disabled={busy} onClick={() => requestChange(start)} icon={<Plus size={16} />}>
              {t('add')}
            </Button>
          </>
        }
      />
      <div ref={workspace} className={styles.workspace}>
        <aside className={styles.library}>
          <div className={styles.scroll}>
            {list.page?.items.map((item) => (
              <WorkspaceItem
                key={item.id}
                selected={item.id === selected}
                disabled={busy}
                onClick={() => (item.id === selected ? setShow(true) : read(item.id))}
              >
                <span className={styles.itemHeading}>
                  <strong title={presetLabel(item)}>{item.name}</strong>
                  {item.id === selected && dirty && (
                    <span className={styles.dirtyDot} role="img" aria-label={t('unsaved')} />
                  )}
                  {item.id===settings.value?.defaultAgentId && (
                    <Badge className={styles.defaultLabel} data-status="default">
                      <Star size={13} aria-label={t('default')} />
                      {t('default')}
                    </Badge>
                  )}
                </span>
                <span className={styles.itemMeta}>
                  {item.updatedAt > 0 && (
                    <time dateTime={new Date(item.updatedAt).toISOString()}>{modified.format(item.updatedAt)}</time>
                  )}
                  <small>{item.source==='system'?t('systemSource'):item.source==='user'?t('userSource'):item.source}</small>
                </span>
              </WorkspaceItem>
            ))}
            {list.error ? (
              <ErrorNotice message={list.error} onRetry={list.reload} />
            ) : list.loading ? (
              <Loading />
            ) : list.page?.hasMore ? (
              <Button onClick={list.more}>{t('loadMore')}</Button>
            ) : (
              !list.page?.items.length && <p>{t('empty')}</p>
            )}
          </div>
        </aside>
        <div className={styles.detail}>
          <div className={styles.heading}>
            <IconButton
              className={styles.back}
              aria-label={t('back')}
              disabled={busy}
              onClick={() =>
                requestChange(() => {
                  controller.current?.abort();
                  setLoading(false);
                  display();
                  setShow(false);
                })
              }
            >
              <ArrowLeft size={18} />
            </IconButton>
            {draft && <h2 title={draft.name}>{draft.name || t('add')}</h2>}
            {!!detail?.referenceCount && <small>{t('references', { count: detail.referenceCount })}</small>}
            {dirty && <small>{t('unsaved')}</small>}
            {draft && (
              <div className={styles.actions}>
                <Button
                  variant="primary"
                  loading={busy}
                  disabled={!dirty || conflict}
                  onClick={() => save()}
                >
                  {t('save')}
                </Button>
                <Menu
                  label={t('more')}
                  disabled={busy}
                  items={[
                    ...(detail ? [{ label: t('saveAs'), onSelect: () => save(true, true) }] : []),
                    { label: t('export'), onSelect: () => exportFile(draft) },
                    ...(detail && defaultId!==selected
                      ? [
                          {
                            label: t('setDefault'),
                            onSelect: () =>
                              write(async () => {
                                await saveSettings({ defaultAgentId: detail.definition.id });
                              }),
                          },
                        ]
                      : []),
                    ...(detail?.restorable
                      ? [{ label: t('reset'), disabled: conflict, onSelect: () => setResetting(true) }]
                      : []),
                    ...(detail && (dirty || conflict)
                      ? [{ label: t('reload'), onSelect: () => read(detail.definition.id) }]
                      : []),
                    ...(detail?.deletable
                      ? [
                          {
                            label: t('delete'),
                            danger: true,
                            onSelect: () => setDeleting(true),
                          },
                        ]
                      : []),
                  ]}
                />
              </div>
            )}
          </div>
          {loading ? (
            <Loading />
          ) : error ? (
            <ErrorNotice message={error} />
          ) : (
            draft && (
              <div key={draft.id} className={styles.scroll}>
                <fieldset className={styles.stack} disabled={busy}>
                  {conflict && detail && (
                    <div>
                      <Button onClick={() => read(detail.definition.id)}>{t('reload')}</Button>
                    </div>
                  )}
                  <Field width="name" label={t('name')}>
                    <Input data-definition={draft.id} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
                  </Field>
                  <InstructionList
                    items={draft.instructions}
                    onChange={(instructions) => setDraft({ ...draft, instructions })}
                  />
                  <section className={styles.stack}>
                    <h3>{t('context')}</h3>
                    <div className={styles.budgets}>
                      {(['maxContextTokens', 'maxOutputTokens'] as const).map((key) => (
                        <Field width="number" key={key} label={t(key)}>
                          <Input
                            type="number"
                            min="1"
                            step="1"
                            value={draft.context[key] || ''}
                            onChange={(e) =>
                              setDraft({ ...draft, context: { ...draft.context, [key]: Number(e.target.value) } })
                            }
                          />
                        </Field>
                      ))}
                    </div>
                    <Field width="summary" label={t('summaryPrompt')}>
                      <Textarea
                        placeholder={t('platformPrompt')}
                        value={draft.context.summaryPrompt ?? ''}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            context: { ...draft.context, summaryPrompt: e.target.value },
                          })
                        }
                      />
                    </Field>
                  </section>
                  {extensions.error && <ErrorNotice message={extensions.error} onRetry={extensions.reload} />}
                  {options?<PresetPlugins d={draft} source={detail?.source} catalog={options.providers} change={setDraft}/>:extensions.loading&&<Loading/>}
                </fieldset>
              </div>
            )
          )}
        </div>
      </div>
      {discardAction && draft && (
        <Modal
          title={draft.name.trim() || t('add')}
          onClose={cancelDiscard}
          footer={
            <>
              <Button onClick={cancelDiscard}>{t('cancel')}</Button>
              <Button
                variant="primary"
                intent="danger"
                onClick={() => {
                  setPendingChange(undefined);
                  discardAction();
                }}
              >
                {t('confirmDiscard')}
              </Button>
            </>
          }
        >
          <p>{t('discard')}</p>
        </Modal>
      )}
      {resetting && detail && (
        <Modal
          title={t('reset')}
          onClose={() => setResetting(false)}
          footer={
            <>
              <Button onClick={() => setResetting(false)}>{t('cancel')}</Button>
              <Button
                variant="primary"
                intent="danger"
                onClick={() => write(async () => display(await resetDefinition(detail)))}
              >
                {t('confirmReset')}
              </Button>
            </>
          }
        >
          <p>{t('resetMessage', { name: detail.definition.name })}</p>
          {detail.referenceCount > 0 && <p>{t('shared', { count: detail.referenceCount })}</p>}
        </Modal>
      )}
      {deleting && detail && (
        <ConfirmDeleteDialog
          title={t('delete')}
          message={t('confirmDelete', { name: detail.definition.name })}
          onClose={() => setDeleting(false)}
          onConfirm={() =>
            commit(async () => {
              await api(itemPath(detail.definition.id), {
                method: 'DELETE',
                body: json({ expectedRevision: detail.revision,expectedReferenceCount:detail.referenceCount }),
              });
              removed.current = detail.definition.id;
              display();
              setShow(false);
            })
          }
        />
      )}
      {shared && detail && (
        <Modal
          title={t('save')}
          onClose={() => setShared(false)}
          footer={
            <>
              <Button onClick={() => setShared(false)}>{t('cancel')}</Button>
              <Button onClick={() => save(true, true)}>{t('saveAs')}</Button>
              <Button variant="primary" onClick={() => save(false, true)}>
                {t('sharedSave')}
              </Button>
            </>
          }
        >
          {t('shared', { count: detail.referenceCount })}
        </Modal>
      )}
    </section>
  );
}
