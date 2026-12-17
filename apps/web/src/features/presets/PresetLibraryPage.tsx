import { useEffect, useRef, useState } from 'react';
import { useBlocker } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Download, Plus, Star, Upload } from 'lucide-react';
import { api, ApiError, json } from '../../api';
import { useManagement } from '../../app/ManagementData';
import { ErrorNotice, Loading } from '../../app/ui';
import { Button, IconButton, RowButton, UploadButton } from '../../components/ui/Button';
import { Badge, Field, Input, Textarea } from '../../components/ui/Field';
import { Menu } from '../../components/ui/Menu';
import { PageHeader } from '../../components/ui/PageHeader';
import { Switch } from '../../components/ui/Switch';
import { Modal } from '../../components/ui/Modal';
import { useNotify } from '../../components/ui/Notifications';
import { usePagedResource, useResource } from '../../data';
import { base, itemPath, saveDefinition, type Definition, type Detail, type Extensions, type Summary } from './client';
import { InstructionList } from './InstructionList';
import { PresetPreview } from './PresetPreview';
import styles from './Presets.module.css';

function createDraft(): Definition {
  return {
    id: 'draft',
    name: '',
    instructions: [],
    context: { maxContextTokens: 65536, maxOutputTokens: 8192 },
    contextProviders: [],
    tools: [],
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
  const { t } = useTranslation('presets');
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
  const [error, setError] = useState<unknown>();
  const controller = useRef<AbortController | null>(null);
  const dirty = !!draft && JSON.stringify(draft) !== JSON.stringify(detail?.definition);
  const readonly = !!detail && !detail.editable;
  const defaultId = settings.value?.item.defaultAgentId;
  const blocker = useBlocker(dirty || busy);
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (!busy && window.confirm(t('discard'))) blocker.proceed();
    else blocker.reset();
  }, [blocker, busy, t]);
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
  function discard() {
    return !busy && (!dirty || window.confirm(t('discard')));
  }
  function display(next?: Detail) {
    setDetail(next);
    setDraft(next?.definition);
    setConflict(false);
    setError(undefined);
    setShared(false);
  }
  async function read(id: string, open = true) {
    if (!discard()) return;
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
  const initialId = list.page?.items[0]?.id;
  const removed = useRef<string | null>(null);
  useEffect(() => {
    if (
      !draft &&
      !loading &&
      !busy &&
      !list.loading &&
      !error &&
      initialId &&
      initialId !== removed.current &&
      window.matchMedia('(min-width:761px)').matches
    )
      void read(initialId, false);
  }, [initialId, draft, loading, list.loading, error, busy]);
  async function write(operation: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setShared(false);
    try {
      await operation();
      refresh((v) => v + 1);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && dirty) setConflict(true);
      else notify({ error: e });
    } finally {
      setBusy(false);
    }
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
    void write(async () => {
      const definition = { ...draft, name: copy ? t('copyName', { name }) : name };
      const result = await saveDefinition(definition, detail, copy);
      display(result);
    });
  }
  function start() {
    if (!discard()) return;
    controller.current?.abort();
    setLoading(false);
    display();
    setDraft(createDraft());
    setShow(true);
  }
  function importFile(file: File) {
    if (!discard()) return;
    controller.current?.abort();
    setLoading(false);
    void write(async () => {
      const result = await saveDefinition(JSON.parse(await file.text()));
      display(result);
      setShow(true);
    });
  }
  const options = extensions.value;
  const variables =
    options?.providers.filter((p) => draft?.contextProviders.includes(p.id)).flatMap((p) => p.variables) ?? [];
  const selected = detail?.definition.id;
  return (
    <section className={styles.page} data-detail={show} data-preset-workspace>
      <PageHeader
        title={t('title')}
        actions={
          <>
            <UploadButton
              aria-label={t('import')}
              icon={<Upload size={16} />}
              accept=".json,application/json"
              disabled={busy}
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                if (file) importFile(file);
              }}
            />
            <Button variant="primary" disabled={busy} onClick={start} icon={<Plus size={16} />}>
              {t('add')}
            </Button>
          </>
        }
      />
      <div className={styles.workspace}>
        <aside className={styles.library}>
          <div className={styles.scroll}>
            {list.page?.items.map((item) => (
              <RowButton
                key={item.id}
                className="sr-workspace-item"
                disabled={busy}
                aria-current={item.id === selected ? 'page' : undefined}
                onClick={() => (item.id === selected ? setShow(true) : void read(item.id))}
              >
                <span className={styles.heading}>
                  <strong>
                    {item.id === selected && dirty ? '● ' : ''}
                    {item.name}
                  </strong>
                  {!item.editable && <small>{t('readonly')}</small>}
                  {item.isDefault && <Star size={15} aria-label={t('default')} />}
                </span>
              </RowButton>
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
              onClick={() => {
                if (discard()) {
                  controller.current?.abort();
                  setLoading(false);
                  display();
                  setShow(false);
                }
              }}
            >
              <ArrowLeft size={18} />
            </IconButton>
            <strong>{draft?.name || t('add')}</strong>
            {!!detail?.referenceCount && <small>{t('references', { count: detail.referenceCount })}</small>}
            {readonly && <Badge>{t('readonly')}</Badge>}
            {dirty && <small>{t('unsaved')}</small>}
            {draft && (
              <div className={styles.actions}>
                {!readonly && (
                  <Button variant="primary" loading={busy} disabled={!dirty || conflict} onClick={() => save()}>
                    {t('save')}
                  </Button>
                )}
                <Menu
                  label={t('more')}
                  disabled={busy}
                  items={[
                    ...(detail ? [{ label: t(readonly ? 'copy' : 'saveAs'), onSelect: () => save(true, true) }] : []),
                    { label: t('export'), icon: <Download size={14} />, onSelect: () => exportFile(draft) },
                    ...(detail
                      ? [
                          {
                            label: t(defaultId === selected ? 'unsetDefault' : 'setDefault'),
                            onSelect: () =>
                              void write(async () => {
                                await saveSettings({ defaultAgentId: defaultId === selected ? null : selected });
                              }),
                          },
                        ]
                      : []),
                    ...(detail && dirty
                      ? [{ label: t('reload'), onSelect: () => void read(detail.definition.id) }]
                      : []),
                    ...(detail?.editable
                      ? [
                          {
                            label: t('delete'),
                            danger: true,
                            onSelect: () => {
                              if (!window.confirm(t('confirmDelete', { name: draft.name }))) return;
                              void write(async () => {
                                await api(itemPath(detail.definition.id), {
                                  method: 'DELETE',
                                  body: json({ expectedRevision: detail.revision }),
                                });
                                removed.current = detail.definition.id;
                                display();
                                setShow(false);
                              });
                            },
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
                {conflict && detail && (
                  <div role="alert">
                    {t('conflict')} <Button onClick={() => void read(detail.definition.id)}>{t('reload')}</Button>
                  </div>
                )}
                <fieldset className={styles.stack} disabled={busy}>
                  <Field label={t('name')}>
                    <Input
                      readOnly={readonly}
                      value={draft.name}
                      onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    />
                  </Field>
                  <InstructionList
                    items={draft.instructions}
                    readonly={readonly}
                    variables={variables}
                    onChange={(instructions) => setDraft({ ...draft, instructions })}
                  />
                  <section className={styles.stack}>
                    <h3>{t('context')}</h3>
                    <div className={styles.budgets}>
                      {(['maxContextTokens', 'maxOutputTokens'] as const).map((key) => (
                        <Field key={key} label={t(key)}>
                          <Input
                            type="number"
                            min="1"
                            step="1"
                            readOnly={readonly}
                            value={draft.context[key] || ''}
                            onChange={(e) =>
                              setDraft({ ...draft, context: { ...draft.context, [key]: Number(e.target.value) } })
                            }
                          />
                        </Field>
                      ))}
                    </div>
                    <Field label={t('summaryPrompt')}>
                      <Textarea
                        readOnly={readonly}
                        placeholder={t('platformPrompt')}
                        value={draft.context.summaryPrompt ?? ''}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            context: { ...draft.context, summaryPrompt: e.target.value || undefined },
                          })
                        }
                      />
                    </Field>
                  </section>
                  {extensions.error && <ErrorNotice message={extensions.error} onRetry={extensions.reload} />}
                  {(['contextProviders', 'tools'] as const).map((key) => (
                    <section key={key}>
                      <h3>{t(key)}</h3>
                      {(key === 'tools' ? options?.tools : options?.providers)?.map(({ id }) => (
                        <div className={styles.row} key={id}>
                          <span>{id}</span>
                          <Switch
                            label={id}
                            checked={draft[key].includes(id)}
                            disabled={readonly}
                            onChange={(on) =>
                              setDraft({
                                ...draft,
                                [key]: on ? [...draft[key], id] : draft[key].filter((v) => v !== id),
                              })
                            }
                          />
                        </div>
                      ))}
                    </section>
                  ))}
                  <PresetPreview definition={draft} />
                </fieldset>
              </div>
            )
          )}
        </div>
      </div>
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
