import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Layers3, Star } from 'lucide-react';
import { usePresence } from '../../ui/components/ui/usePresence.js';
import { useAnchoredPopover } from '../../ui/components/ui/use-anchored-popover.js';
import { Button } from '../../ui/components/ui/Button.js';
import { usePagedResource } from '../controls/management/data.js';
import { presetOptionsPath, presetLabel, type Summary } from '../client/preset-editor.js';
import styles from '../../ui/styles/Sessions.module.css';
import {useManagement} from '../controls/management/ManagementData.js';
import css from '../../ui/styles/Sessions.module.css';

type Props = { value: string | null; disabled?: boolean; onChange: (id: string) => void };
export function PresetSelect({ value, disabled, onChange }: Props) {
  const { t } = useTranslation('presets');
  const {settings}=useManagement();
  const items = usePagedResource<Summary>(presetOptionsPath, 0, true);
  const options = items.page?.items ?? [];
  const current = options.find((item) => item.id === value);
  const name =
    value === null
      ? t('preset')
      : current
        ? presetLabel(current)
        : items.loading
          ? t('common:loading')
          : t('unavailable');
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const visible = usePresence(panel, open ? true : null);
  useAnchoredPopover(open, setOpen, trigger, panel, 'end', 256, true);
  useLayoutEffect(() => {
    if (!open || !panel.current) return;
    panel.current.querySelector('[aria-current="true"]')?.scrollIntoView({block:'nearest'});
  }, [open, items.page, items.error]);
  useLayoutEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  function navigate(event: React.KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    const {key} = event;
    if (open && key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      return;
    }
    if (key !== 'ArrowDown' && key !== 'ArrowUp') return;
    event.preventDefault();
    if (!open) { setOpen(true); return; }
    const choices = Array.from(panel.current!.querySelectorAll<HTMLButtonElement>('button:enabled'));
    const index = choices.indexOf(document.activeElement as HTMLButtonElement);
    const step = key === 'ArrowDown' ? 1 : -1;
    const next = index < 0 ? (step > 0 ? 0 : choices.length - 1) : (index + step + choices.length) % choices.length;
    choices[next]?.focus();
  }
  return (
    <>
      <button
        type="button"
        className={styles.modelChip + ' ' + css.chip}
        data-preset={value??''} ref={trigger}
        disabled={disabled}
        aria-label={t('preset') + ' · ' + name}
        title={name}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-haspopup="dialog"
        onClick={() => setOpen(!open)}
        onKeyDown={navigate}
      >
        <Layers3 size={15} />
        <span>{name}</span>
      </button>
      {visible && (
        <div aria-hidden={!open} inert={!open}
          ref={panel}
          role="dialog"
          popover="manual"
          id={id}
          aria-label={t('preset')}
          className={styles.modelPopover + ' sr-flyout'}
          onKeyDown={navigate}
        >
          {options.map((item) => (
            <button
              type="button"
              key={item.id} data-preset-id={item.id}
              className={styles.modelOption}
              title={presetLabel(item)}
              aria-current={value === item.id}
              onClick={() => {
                setOpen(false);
                if (value !== item.id) onChange(item.id);
              }}
            >
              <span>{presetLabel(item)}</span>
              {item.id===settings.value?.defaultAgentId && <Star className={css.defaultStar} size={15} aria-label={t('default')} />}
              {value === item.id && <Check className={css.currentCheck} size={15} />}
            </button>
          ))}
          {items.error ? (
            <Button onClick={items.reload}>{t('common:retry')}</Button>
          ) : (
            !options.length && <p>{t(items.loading ? 'common:loading' : 'empty')}</p>
          )}
        </div>
      )}
    </>
  );
}
