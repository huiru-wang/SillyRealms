import { useEffect, useState, type ReactNode } from 'react';
import {PluginUninstall} from './PluginUninstall.js';
import {PluginInstall} from './PluginInstall.js';
import {watchPlugins} from '../../client/plugins.js';
import {errorMessage} from '../../../ui/i18n/errors.js';
import { CircleArrowUp, Copy, LockKeyhole, Trash2 } from 'lucide-react';
import { useParams, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useNotify } from '../../../ui/components/ui/Notifications.js';
import { useTabIndicator } from '../../../ui/components/ui/useTabIndicator.js';
import { PageHeader } from '../../../ui/components/ui/PageHeader.js';
import {PackageView} from '../../stage/index.js';
import {useSurface} from '../../controls/appearance/index.js';
import { Button, IconButton } from '../../../ui/components/ui/Button.js';
import { Badge } from '../../../ui/components/ui/Field.js';
import { Switch } from '../../../ui/components/ui/Switch.js';
import { useLibraryWorkspace, WorkspaceItem } from '../../../ui/components/ui/WorkspaceItem.js';
import { ErrorNotice, Loading } from '../../../ui/app/ui.js';
import { PluginSourceBadge } from '../../controls/management/ManagementData.js';
import { useResource } from '../../controls/management/data.js';
import { api } from '../../client/request.js';
import { PluginCapabilities } from './PluginCapabilities.js';
import { pluginDisplayText, type PluginItem } from './catalog.js';
import { currentLocale } from '../../../ui/i18n/instance.js';

import styles from './Plugins.module.css';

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
  const surface=useSurface();
  const hasSettings = !!plugin.manifest?.settings && !plugin.error;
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
      <PackageView {...surface} id={plugin.id}/>
    </section>}
    <section className={styles.detailBody+' sr-tab-panel'} aria-label={t('pluginManagement')} hidden={showSettings}>
      {children}
    </section>
  </>;
}

function usePluginCatalog(){
  const catalog=useResource<{items:PluginItem[]}>('/plugins');
  const {replace}=catalog;
  const notify=useNotify();
  useEffect(()=>{
    const controller=new AbortController();
    let retry:number|undefined,connected=false,refresh:AbortController|undefined;
    const subscribe=()=>{
      void watchPlugins(controller.signal,({id})=>{
        if(controller.signal.aborted)return;
        const changed=connected||!!id;
        connected=true;
        if(!changed)return;
        // Refresh in place so a notification keeps the current tab and any open dialog.
        refresh?.abort();
        refresh=new AbortController();
        const {signal}=refresh;
        void api<{items:PluginItem[]}>('/plugins',{signal}).then(rows=>{
          if(!signal.aborted)replace(rows);
        }).catch(error=>{if(!signal.aborted)notify({error});});
      }).catch(()=>{}).finally(()=>{
        if(!controller.signal.aborted)retry=window.setTimeout(subscribe,5000);
      });
    };
    subscribe();
    return ()=>{controller.abort();refresh?.abort();clearTimeout(retry);};
  },[replace,notify]);
  return catalog;
}

export function PluginsPage() {
  const { t } = useTranslation('common');
  const navigate = useNavigate();

  const [removing,setRemoving]=useState<PluginItem>();
  const [target,setTarget]=useState<PluginItem|null>();
  const { publisher, name } = useParams();
  const catalog = usePluginCatalog();
  const notify = useNotify();
  const {workspace, wide} = useLibraryWorkspace();
  const [busy, setBusy] = useState(false);
  const locale = currentLocale();
  const items = (catalog.value?.items ?? []).map(plugin => ({ ...plugin, ...pluginDisplayText(plugin, locale) }));
  const selected = publisher ? items.find(p => p.id === publisher+'/'+name) : wide ? items[0] : undefined;
  const title = selected?.name;
  const github = selected?.github;
  const updateVersion = github?.status==='available' ? github.version : undefined;
  const updateLabel = updateVersion && t('pluginUpdateTo',{version:updateVersion});

  async function change(path: string, method: string, enabled?: boolean) {
    if (!selected || busy || target!==undefined) return;
    setBusy(true);
    try {
      await api('/plugins/' + selected.id + '/' + path, {
        method, ...enabled!==undefined&&{body:JSON.stringify({enabled})},
      });
      catalog.replace(await api<{ items: PluginItem[] }>('/plugins'));
    } catch (error) {
      notify({ error });
    } finally {
      setBusy(false);
    }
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
    {removing&&<PluginUninstall plugin={removing} close={()=>setRemoving(undefined)} removed={()=>{
      setRemoving(undefined);
      catalog.reload();
      navigate('/plugins',{replace:true});
    }}/>}
    {target!==undefined&&<PluginInstall target={target} close={()=>setTarget(undefined)} installed={item=>{
      setTarget(undefined);
      catalog.reload();
      navigate('/plugins/'+item.id);
    }}/>}
    <PageHeader title={t('plugins')} actions={<Button variant="primary" disabled={busy||catalog.loading}
      aria-label={t('pluginInstall')} onClick={()=>setTarget(null)}><span className={styles.installLong}>{t('pluginInstall')}</span><span className={styles.installShort}>{t('pluginInstallShort')}</span></Button>}/>
    <div ref={workspace} className={styles.workspace} data-wide={wide}>
      {catalog.loading ? <div className={styles.feedback}><Loading/></div> : catalog.error ? (
        <div className={styles.feedback}><ErrorNotice message={catalog.error} onRetry={catalog.reload}/></div>
      ) : <>
        {(wide || !publisher) && <nav className={styles.list} data-plugin-list aria-label={t('plugins')}>
          {items.length === 0 && <p>{t('pluginEmpty')}</p>}
          {items.map(plugin => <WorkspaceItem key={plugin.id} to={'/plugins/' + plugin.id} selected={selected?.id === plugin.id}>
            <span className={styles.itemHeading}><strong title={plugin.name}>{plugin.name}</strong><PluginSourceBadge source={plugin.source}/><PluginStatus plugin={plugin}/></span>
            <span className={styles.itemId} title={plugin.id}>{plugin.id}</span>
          </WorkspaceItem>)}
        </nav>}
        {selected ? <section key={selected.id + ':' + selected.installationRevision} className={styles.detail} aria-label={title}>
          <header className={styles.detailHeader}>
            <h2 title={title}>{title}</h2>
            <PluginSourceBadge source={selected.source}/>
            {updateVersion&&<Button className={styles.updateBadge} size="compact" icon={<CircleArrowUp size={16}/>}
              aria-label={updateLabel} title={updateLabel} aria-haspopup="dialog" disabled={busy} onClick={()=>setTarget(selected)}>
              <span className={styles.updateVersion}>v{updateVersion}</span>
            </Button>}
            <PluginStatus plugin={selected}/>
          </header>
          <PluginDetailSections plugin={selected}>
            <dl className={styles.facts}>
              <dt>{t('pluginPublisher')}</dt>
              <dd className={styles.identifier}><code>{selected.id}</code>{typeof navigator.clipboard?.writeText === 'function' && <IconButton size="compact" aria-label={t('pluginCopyId')} onClick={() => void copyId(selected.id)}><Copy size={14}/></IconButton>}</dd>
              {selected.version && <><dt>{t('pluginVersion')}</dt><dd>{selected.version}</dd></>}
              {github&&<><dt>{t('pluginGithub')}</dt><dd>{github.repository} · {github.commit.slice(0,8)}</dd></>}
              {github?.issue&&<><dt>{t('pluginCheckFailed')}</dt><dd>{errorMessage(github.issue)}</dd></>}
              {selected.description && <><dt>{t('pluginIntro')}</dt><dd>{selected.description}</dd></>}
              <PluginCapabilities manifest={selected.manifest}/>
              {selected.source==='builtin'?<>
                <dt>{t('pluginEnable')}</dt>
                <dd className={styles.lock}><LockKeyhole size={14} aria-hidden="true"/>{t('pluginAlwaysEnabled')}</dd>
              </>:!selected.error && <>
                  <dt><label htmlFor="plugin-enabled">{t('pluginEnable')}</label></dt>
                  <dd><Switch id="plugin-enabled" checked={selected.enabled} disabled={busy} label={t('pluginEnable')}
                    onChange={v => void change('enabled', 'PATCH', v)}/></dd>
              </>}
              {selected.manifest?.runtime?.provider?.tools?.map(tool=><div key={tool.name}><dt>{tool.title}</dt><dd>{tool.name}</dd></div>)}
              {selected.manifest?.agent&&<><dt>{t('presets:title')}</dt><dd>{selected.manifest.agent.id}</dd></>}
            </dl>

            {selected.error==='GITHUB_PLUGIN_ID_MISMATCH'?<p role="alert">{errorMessage(selected.error)}</p>:
              selected.error&&<ErrorNotice message={selected.error} onRetry={busy?undefined:()=>void change('retry','POST')}/>}
            {selected.source!=='builtin'&&<div className={styles.uninstall}>
              <Button intent="danger" disabled={busy} icon={<Trash2 size={16}/>} onClick={()=>setRemoving(selected)}>
                {t('pluginUninstall')}
              </Button>
            </div>}
          </PluginDetailSections>
        </section> : publisher && <div className={styles.empty}><p>{t('pluginMissing')}</p></div>}
      </>}
    </div>
  </section>;
}
