import { useId } from 'react';
import { Switch } from '../../components/ui/Switch';
import styles from './Sessions.module.css';
import type { SessionCapabilities } from '../../../../../packages/sr-sdk/src/stage-contract';
export const initialCapabilities: SessionCapabilities = {
  characterSprites: true,
  actionSuggestions: true,
  replyAssist: true,
};
const labels = { characterSprites: '角色立绘', actionSuggestions: '行动建议', replyAssist: 'AI 帮答' };
export function CapabilityFields({
  value,
  onChange,
  disabled,
}: {
  value: SessionCapabilities;
  onChange(value: SessionCapabilities): void;
  disabled: boolean;
}) {
  const group = useId();
  return (
    <fieldset className={styles.capabilities} disabled={disabled}>
      <legend>会话功能</legend>
      {(Object.keys(labels) as (keyof SessionCapabilities)[]).map((key) => (
        <div key={key}>
          <label htmlFor={group + key}>{labels[key]}</label>
          <Switch
            id={group + key}
            checked={value[key]}
            disabled={disabled}
            label={labels[key]}
            onChange={(checked) => onChange({ ...value, [key]: checked })}
          />
        </div>
      ))}
    </fieldset>
  );
}
