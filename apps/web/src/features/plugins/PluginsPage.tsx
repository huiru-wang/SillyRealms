import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Copy, Upload } from 'lucide-react';
import { useParams, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useNotify } from '../../components/ui/Notifications';
import { useTabIndicator } from '../../components/ui/useTabIndicator';
import { PageHeader } from '../../components/ui/PageHeader';
import { Modal } from '../../components/ui/Modal';
import { Button, IconButton, UploadButton } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Field';
import { Switch } from '../../components/ui/Switch';
import { WorkspaceItem } from '../../components/ui/WorkspaceItem';
import { ErrorNotice, Loading } from '../../app/ui';
import { useResource } from '../../data';
import { api, ApiError } from '../../api';
import { pluginDisplayText, type PluginItem } from './catalog';
import { currentLocale } from '../../i18n/instance';
import { usePresetStore } from '../presets/PresetStore';
import { PluginSetting } from './setting-host';
import styles from './Plugins.module.css';

type Preview = {
  publisher: string;
  incomingVersion: string;
  exists: boolean;
  currentVersion: string | null;
  presets: {id: string; exists: boolean}[];
  token: string;
};
type ImportDialog = {file: File; details: Preview; selected: Set<string>};

function isPreview(value: unknown): value is Preview {
  if (!value || typeof value !== 'object') return false;
  const fields = value as Record<string, unknown>;
  return ['publisher','incomingVersion','token'].every(key => typeof fields[key] === 'string')
    && (fields.currentVersion === null || typeof fields.currentVersion === 'string')
    && typeof fields.exists === 'boolean' && Array.isArray(fields.presets)
    && fields.presets.every(preset => typeof preset?.id === 'string' && typeof preset.exists === 'boolean');
}

function PluginStatus({ plugin }: { plugin: PluginItem }) {
  const { t } = useTranslation('common');
  if (plugin.error) return <Badge intent="danger">{t('pluginLoadFailed')}</Badge>;
  return <Badge intent={plugin.enabled ? 'success' : 'neutral'}>
    {t(plugin.enabled ? 'pluginEnabled' : 'pluginDisabled')}
  </Badge>;
}

function PluginDetailSections({ plugin, children }: { plugin: PluginItem; children: ReactNode }) {
  const { t } = useTranslation('common');
  const [active, setActive] = useState<'settings' | 'management'>('management');
  const hasSettings = !!plugin.ui?.settings && !plugin.error;
  const showSettings = hasSettings && active === 'settings';
  const tabs = useTabIndicator(showSettings ? 'settings' : 'management');

  return <>
    <nav ref={tabs} className={styles.tabs} aria-label={plugin.name || plugin.id}>
      <Button variant="tab" aria-current={!showSettings ? 'page' : undefined} onClick={() => setActive('management')}>
        {t('pluginManagement')}
      </Button>
      {hasSettings && <Button variant="tab" aria-current={showSettings ? 'page' : undefined} onClick={() => setActive('settings')}>
        {t('pluginSettings')}
      </Button>}
    </nav>
    {showSettings && <section className={styles.detailBody+' sr-tab-panel'} aria-label={t('pluginSettings')}>
      <PluginSetting plugin={plugin}/>
    </section>}
    <section className={styles.detailBody+' sr-tab-panel'} aria-label={t('pluginManagement')} hidden={showSettings}>
      {children}
    </section>
  </>;
}

export function PluginsPage() {
  const { t } = useTranslation('common');
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<ImportDialog>();
  const {refreshImported} = usePresetStore();
  const [installRevision, setInstallRevision] = useState(0);
  const [installing, setInstalling] = useState(false);
  const { publisher, name } = useParams();
  const catalog = useResource<{ items: PluginItem[] }>('v1/plugins');
  const notify = useNotify();
  const workspace = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    const element = workspace.current!;
    const measure = () => setWide(element.getBoundingClientRect().width > 744);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const locale = currentLocale();
  const items = (catalog.value?.items ?? []).map(plugin => ({ ...plugin, ...pluginDisplayText(plugin, locale) }));
  const selected = publisher ? items.find(p => p.id === publisher + '/' + name) : wide ? items[0] : undefined;
  const title = selected?.name;

  async function change(path: string, method: string, enabled?: boolean) {
    if (!selected || busy || installing) return;
    setBusy(true);
    try {
      await api('v1/plugins/' + selected.id + '/' + path, {
        method, body: enabled === undefined ? undefined : JSON.stringify({ enabled }),
      });
      catalog.replace(await api<{ items: PluginItem[] }>('v1/plugins'));
    } catch (error) {
      notify({ error });
    } finally {
      setBusy(false);
    }
  }
  async function install(file: File, confirmation?: ImportDialog) {
    if (installing) return;
    setInstalling(true);
    try {
      const body = new FormData();
      body.set('file', file);
      if (confirmation) {
        body.set('confirmation', confirmation.details.token);
        body.set('selectedPresetIds', JSON.stringify([...confirmation.selected]));
      }
      const {item} = await api<{item: PluginItem}>('v1/plugins/install', {method: 'POST', body});
      const others = (catalog.value?.items ?? []).filter(plugin => plugin.id !== item.id);
      catalog.replace({items: [...others, item].sort((a, b) => a.id.localeCompare(b.id))});
      if (confirmation) refreshImported([...confirmation.selected]);
      setDialog(undefined);
      setInstallRevision(n => n+1);
      navigate('/plugins/' + item.id);
    } catch (error) {
      if (error instanceof ApiError && error.errorCode === 'PLUGIN_INSTALL_CONFIRMATION' && isPreview(error.data)) {
        const details = error.data;
        const ids = details.presets.map(preset => preset.id);
        const selected = new Set(ids.filter(id => !confirmation || confirmation.selected.has(id)));
        setDialog({file, details, selected});
      } else {
        notify({error});
        catalog.reload();
      }
    } finally { setInstalling(false); }
  }
  async function copyId(id: string) {
    try {
      await navigator.clipboard.writeText(id);
      notify({ key: 'common:pluginIdCopied' });
    } catch (error) {
      notify({ error });
    }
  }

  return <section className={styles.page}>
    <PageHeader title={!wide && publisher && title ? title : t('plugins')} actions={
      <UploadButton icon={<Upload size={16}/>} accept=".zip,application/zip" loading={installing} disabled={busy || installing || catalog.loading}
        onChange={event => { const file = event.currentTarget.files?.[0]; if (file) void install(file); }}>
        {t(installing ? 'pluginInstalling' : 'pluginInstall')}
      </UploadButton>
    }/>
    <div ref={workspace} className={styles.workspace} data-wide={wide}>
      {catalog.loading ? <div className={styles.feedback}><Loading/></div> : catalog.error ? (
        <div className={styles.feedback}><ErrorNotice message={catalog.error} onRetry={catalog.reload}/></div>
      ) : <>
        {(wide || !publisher) && <nav className={styles.list} data-plugin-list aria-label={t('plugins')}>
          {items.length === 0 && <p>{t('pluginEmpty')}</p>}
          {items.map(plugin => <WorkspaceItem key={plugin.id} to={'/plugins/' + plugin.id} selected={selected?.id === plugin.id}>
            <span className={styles.itemHeading}><strong title={plugin.name}>{plugin.name}</strong><PluginStatus plugin={plugin}/></span>
            <span className={styles.itemId} title={plugin.id}>{plugin.id}</span>
          </WorkspaceItem>)}
        </nav>}
        {selected ? <section key={selected.id + ':' + installRevision} className={styles.detail} aria-label={title}>
          <header className={styles.detailHeader}>
            {wide && <h2>{title}</h2>}
            {selected.official && <Badge>{t('pluginOfficial')}</Badge>}
            <PluginStatus plugin={selected}/>
          </header>
          <PluginDetailSections plugin={selected}>
            <dl className={styles.facts}>
              <dt>{t('pluginPublisher')}</dt>
              <dd className={styles.identifier}><code>{selected.id}</code>{typeof navigator.clipboard?.writeText === 'function' && <IconButton size="compact" aria-label={t('pluginCopyId')} onClick={() => void copyId(selected.id)}><Copy size={14}/></IconButton>}</dd>
              {selected.version && <><dt>{t('pluginVersion')}</dt><dd>{selected.version}</dd></>}
              {selected.description && <><dt>{t('pluginIntro')}</dt><dd>{selected.description}</dd></>}
              {!selected.error && <>
                {!selected.official && <>
                  <dt><label htmlFor="plugin-enabled">{t('pluginEnable')}</label></dt>
                  <dd><Switch id="plugin-enabled" checked={selected.enabled} disabled={busy} label={t('pluginEnable')}
                    onChange={v => void change('enabled', 'PATCH', v)}/></dd>
                </>}
              </>}
            </dl>
            {selected.error && <ErrorNotice message={selected.error} onRetry={busy ? undefined : () => void change('retry', 'POST')}/>}
          </PluginDetailSections>
        </section> : publisher && <div className={styles.empty}><p>{t('pluginMissing')}</p></div>}
      </>}
    </div>
    {dialog && <Modal title={t(dialog.details.exists ? 'pluginOverwriteTitle' : 'pluginImportTitle')}
      onClose={() => setDialog(undefined)} onBeforeClose={() => !installing}
      footer={<>
        <Button disabled={installing} onClick={() => setDialog(undefined)}>{t('cancel')}</Button>
        <Button variant="primary" loading={installing} disabled={installing}
          onClick={() => void install(dialog.file, dialog)}>{t('pluginImportConfirm')}</Button>
      </>}>
      <dl className={styles.facts}>
        <dt>{t('pluginPublisher')}</dt><dd>{dialog.details.publisher}</dd>
        <dt>{t('pluginIncomingVersion')}</dt><dd>{dialog.details.incomingVersion}</dd>
        {dialog.details.exists && <>
          <dt>{t('pluginCurrentVersion')}</dt><dd>{dialog.details.currentVersion ?? t('pluginUnknownVersion')}</dd>
        </>}
      </dl>
      {dialog.details.presets.map(({id, exists}) => (
        <label key={id} className={styles.preset}>
          <input type="checkbox" checked={dialog.selected.has(id)} disabled={installing} onChange={event => {
            const selected = new Set(dialog.selected);
            if (event.target.checked) selected.add(id);
            else selected.delete(id);
            setDialog({...dialog, selected});
          }}/>
          <code>{id}</code>
          {exists && <span>{t('pluginPresetExists')}</span>}
        </label>
      ))}
    </Modal>}
  </section>;
}
