import {Badge} from '../../../ui/components/ui/Field.js';
import styles from './PluginCapabilityBadge.module.css';

type Kind='variables'|'context'|'tool'|'skill'|'hook'|'component'|'messageRule'|'preset'|'settings';

export function PluginCapabilityBadge({kind,children}:{kind:Kind;children:string}){
  return <Badge className={styles.badge} data-kind={kind}>{children}</Badge>;
}
