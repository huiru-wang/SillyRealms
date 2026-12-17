import { useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Copy, GripVertical, Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button, IconButton, RowButton } from '../../components/ui/Button';
import { Switch } from '../../components/ui/Switch';
import { randomId } from '../../random-id';
import type { Instruction } from './client';
import { PromptEditorDialog } from './PromptEditorDialog';
import styles from './Presets.module.css';

export function InstructionList({
  items,
  readonly,
  variables,
  onChange,
}: {
  items: Instruction[];
  readonly: boolean;
  variables: string[];
  onChange: (items: Instruction[]) => void;
}) {
  const { t } = useTranslation('presets');
  const list = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<Instruction>();
  const [drop, setDrop] = useState<number>();
  function move(from: number, to: number) {
    if (to < 0 || to >= items.length || from === to) return;
    const ordered = items.slice();
    ordered.splice(to, 0, ...ordered.splice(from, 1));
    onChange(ordered);
    requestAnimationFrame(() => list.current?.querySelectorAll<HTMLButtonElement>('[data-grip]')[to]?.focus());
  }
  return (
    <section>
      <div className={styles.heading}>
        <h3>{t('instructions')}</h3>
        {!readonly && (
          <Button size="compact" icon={<Plus size={15} />} onClick={() => setEditing({ id: randomId(), content: '' })}>
            {t('addInstruction')}
          </Button>
        )}
      </div>
      <div ref={list} className={styles.list}>
        {items.map((item, index) => {
          const label = item.name || item.id;
          const update = (next: Instruction) => onChange(items.map((v) => (v === item ? next : v)));
          return (
            <div key={item.id} className={styles.row} data-row={index} data-drop={drop === index || undefined}>
              {!readonly && (
                <IconButton
                  size="compact"
                  className={styles.grip}
                  aria-label={t('drag') + ' ' + label}
                  data-grip
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                      e.preventDefault();
                      move(index, index + (e.key === 'ArrowDown' ? 1 : -1));
                    }
                  }}
                  onPointerDown={(e) => {
                    if (e.button === 0) e.currentTarget.setPointerCapture(e.pointerId);
                  }}
                  onPointerMove={(e) => {
                    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                    const row = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-row]');
                    if (row && list.current?.contains(row)) setDrop(Number(row.dataset.row));
                  }}
                  onPointerUp={() => {
                    if (drop !== undefined) move(index, drop);
                    setDrop(undefined);
                  }}
                  onLostPointerCapture={() => setDrop(undefined)}
                >
                  <GripVertical size={16} />
                </IconButton>
              )}
              <RowButton className={styles.instruction} onClick={() => setEditing(item)}>
                <strong>{label}</strong>
                <small>{item.content}</small>
              </RowButton>
              <Switch
                label={t('enable') + ' ' + label}
                checked={item.enabled !== false}
                disabled={readonly}
                onChange={(enabled) => update({ ...item, enabled })}
              />
              {!readonly && (
                <div className={styles.actions}>
                  <IconButton
                    size="compact"
                    disabled={!index}
                    aria-label={t('moveUp') + ' ' + label}
                    onClick={() => move(index, index - 1)}
                  >
                    <ArrowUp size={14} />
                  </IconButton>
                  <IconButton
                    size="compact"
                    disabled={index === items.length - 1}
                    aria-label={t('moveDown') + ' ' + label}
                    onClick={() => move(index, index + 1)}
                  >
                    <ArrowDown size={14} />
                  </IconButton>
                  <IconButton
                    size="compact"
                    aria-label={t('copy') + ' ' + label}
                    onClick={() =>
                      onChange([
                        ...items.slice(0, index + 1),
                        { ...item, id: randomId(), name: t('copyName', { name: label }) },
                        ...items.slice(index + 1),
                      ])
                    }
                  >
                    <Copy size={14} />
                  </IconButton>
                  <IconButton
                    size="compact"
                    aria-label={t('delete') + ' ' + label}
                    onClick={() => onChange(items.filter((v) => v !== item))}
                  >
                    <Trash2 size={14} />
                  </IconButton>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {editing && (
        <PromptEditorDialog
          instruction={editing}
          variables={variables}
          readonly={readonly}
          onClose={() => setEditing(undefined)}
          onApply={(value) => {
            onChange(items.includes(editing) ? items.map((v) => (v === editing ? value : v)) : [...items, value]);
            setEditing(undefined);
          }}
        />
      )}
    </section>
  );
}
