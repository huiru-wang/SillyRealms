import {useCallback} from 'react';
import {useTranslation} from 'react-i18next';
import {api} from '../../api';
import {ComponentFrame} from '../../frame/ComponentFrame';
import {loadComponents} from '../worlds/compile-world-components';
import type {ComponentSource} from '@sillyrealms/ui-compiler';
import type {PluginItem} from './catalog';

const deployment = (signal: AbortSignal) => api('v1/runtime/config',{signal});

export function PluginSetting({plugin}: {plugin: PluginItem}) {
  const {t} = useTranslation();
  const prepare = useCallback(async (signal: AbortSignal) => {
    const {items,entry} = await api<{items:ComponentSource[];entry:string}>('v1/plugins/'+plugin.id+'/setting',{signal});
    const modules = await loadComponents({kind:'setting',owner:plugin.id,items,entry},signal);
    return {kind:'component' as const,entry,modules};
  },[plugin.id,plugin.version,plugin.ui?.settings]);
  return <ComponentFrame size="setting" title={t('pluginSettings')} prepare={prepare} deployment={deployment}/>;
}
