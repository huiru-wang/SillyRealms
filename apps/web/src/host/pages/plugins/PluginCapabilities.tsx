import {useTranslation} from 'react-i18next';
import {PluginCapabilityBadge} from '../../controls/management/ManagementData.js';
import type {PluginItem} from './catalog.js';
import styles from './Plugins.module.css';

export function PluginCapabilities({manifest}:{manifest:PluginItem['manifest']}){
  const {t}=useTranslation('common');
  if(!manifest)return null;
  const {runtime,ui}=manifest;
  const provider=runtime?.provider;
  const kinds=[
    [provider?.variables?.length,'variables','presets:variables'],
    [provider?.context,'context','presets:context'],
    [provider?.tools?.length,'tool','presets:tools'],
    [runtime?.hooks?.length,'hook','pluginHooks'],
    [ui?.components?.length,'component','stage:ui.components'],
    [ui?.messageRules?.length,'messageRule','pluginMessageRules'],
    [manifest.agent,'preset','presets:title'],
    [manifest.settings,'settings','pluginSettingsPage'],
  ] as const;
  const visible=kinds.filter(([declared])=>declared);
  if(!visible.length)return null;
  return <>
    <dt className={styles.capabilityLabel}>{t('pluginCapabilities')}</dt>
    <dd className={styles.capabilities}>
      {visible.map(([,kind,label])=><PluginCapabilityBadge key={kind} kind={kind}>{t(label)}</PluginCapabilityBadge>)}
    </dd>
  </>;
}
