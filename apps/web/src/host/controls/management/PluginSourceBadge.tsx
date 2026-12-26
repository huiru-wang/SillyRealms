import {Github} from 'lucide-react';
import {useTranslation} from 'react-i18next';
import type {PluginSource} from '../../client/plugins.js';
import {Badge} from '../../../ui/components/ui/Field.js';
import styles from './PluginSourceBadge.module.css';

export function PluginSourceBadge({source}:{source:PluginSource}){
  const {t}=useTranslation('common');
  return <Badge className={styles.source} data-source={source}>
    {source==='github'?<><Github size={13} aria-hidden="true"/>GitHub</>:t(source==='builtin'?'pluginBuiltin':'pluginLocal')}
  </Badge>;
}
