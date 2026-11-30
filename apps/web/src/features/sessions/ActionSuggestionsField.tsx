import { useId } from 'react';
import { Switch } from '../../components/ui/Switch';
import styles from './Sessions.module.css';

export function ActionSuggestionsField({ checked, onChange, disabled }: {
  checked: boolean;
  onChange(value: boolean): void;
  disabled: boolean;
}) {
  const id = useId();
  return <div className={styles.actionSuggestionsField}>
    <label htmlFor={id}>行动建议</label>
    <Switch id={id} label="行动建议" checked={checked} onChange={onChange} disabled={disabled}/>
  </div>;
}
