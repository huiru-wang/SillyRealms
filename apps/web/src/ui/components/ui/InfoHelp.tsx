import { Info } from 'lucide-react';
import { IconButton } from './Button.js';
import styles from './InfoHelp.module.css';

export function InfoHelp({ id, label, text }: { id: string; label: string; text: string }) {
  return <>
    <IconButton inset aria-label={label} aria-describedby={id} data-sr-help={id}><Info size={15}/></IconButton>
    <div id={id} role="tooltip" popover="manual" className={styles.panel}>{text}</div>
  </>;
}
