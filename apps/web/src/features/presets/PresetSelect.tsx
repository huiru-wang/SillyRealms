import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Layers3, Star } from 'lucide-react';
import { useAnchoredPopover } from '../../components/ui/use-anchored-popover';
import { Button } from '../../components/ui/Button';
import { usePagedResource } from '../../data';
import { base, type Summary } from './client';
import styles from '../sessions/Sessions.module.css';
import css from './Presets.module.css';

type Props = { value?: string; disabled?: boolean; composer?: boolean; onChange: (id: string) => void };
export function PresetSelect({ value, disabled, composer, onChange }: Props) {
  const { t } = useTranslation('presets');
  const items = usePagedResource<Summary>(base + '/options?limit=100', 0, true);
  const options = items.page?.items ?? [];
  const selected = value ?? options.find((item) => item.isDefault)?.id;
  const name =
    options.find((item) => item.id === selected)?.name ?? (items.loading ? t('common:loading') : t('unavailable'));
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLDivElement>(null);
  const id = useId();
  useAnchoredPopover(open, setOpen, trigger, panel, composer ? 'end' : 'start', 256, composer);
  useLayoutEffect(() => {
    if (!open || !panel.current) return;
    const current = panel.current.querySelector<HTMLButtonElement>('button[aria-current="true"]');
    (current ?? panel.current.querySelector<HTMLButtonElement>('button:enabled') ?? panel.current).focus();
  }, [open, items.page, items.error]);
  useLayoutEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  return (
    <>
      <button
        type="button"
        className={composer ? styles.modelChip + ' ' + css.chip : css.choice}
        ref={trigger}
        disabled={disabled}
        aria-label={t('preset') + ' · ' + name}
        title={name}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-haspopup="dialog"
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <Layers3 size={15} />
        <span>{name}</span>
      </button>
      {open && (
        <div
          ref={panel}
          role="dialog"
          tabIndex={-1}
          popover="manual"
          id={id}
          aria-label={t('preset')}
          className={styles.modelPopover + ' sr-flyout'}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              close();
              return;
            }
            const choices = Array.from(panel.current!.querySelectorAll<HTMLButtonElement>('button:enabled'));
            const index = choices.indexOf(document.activeElement as HTMLButtonElement);
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              choices[
                index < 0
                  ? e.key === 'ArrowDown'
                    ? 0
                    : choices.length - 1
                  : (index + (e.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length
              ]?.focus();
            }
          }}
        >
          {options.map((item) => (
            <button
              type="button"
              key={item.id}
              className={styles.modelOption}
              title={item.name}
              aria-current={selected === item.id}
              onClick={() => {
                close();
                if (value !== item.id) onChange(item.id);
              }}
            >
              <span>{item.name}</span>
              {item.isDefault && <Star size={15} aria-label={t('default')} />}
              {selected === item.id && <Check size={15} />}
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
