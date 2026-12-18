import { useRef, useState } from 'react';
import { FileText, GripVertical, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button, IconButton, RowButton } from '../../components/ui/Button';
import { Menu } from '../../components/ui/Menu';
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
  const [drag, setDrag] = useState<{ from: number; to: number }>();
  function targetAt(x: number, y: number) {
    const row = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-row]');
    return row && list.current?.contains(row) ? Number(row.dataset.row) : undefined;
  }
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
        {readonly && <small>{t('lockedInstructions')}</small>}
        {!readonly && (
          <Button size="compact" icon={<Plus size={15} />} onClick={() => setEditing({ id: randomId(), content: '' })}>
            {t('addInstruction')}
          </Button>
        )}
      </div>
      <div ref={list} className={styles.nodeStack}>
        {items.map((item, index) => {
          const label = item.name || item.id;
          const update = (next: Instruction) => onChange(items.map((v) => (v === item ? next : v)));
          return (
            <div
              key={item.id}
              className={styles.nodeRow}
              data-row={index}
              data-disabled={item.enabled === false || undefined}
              data-dragging={drag?.from === index || undefined}
              data-drop={drag?.to === index ? (drag.from < index ? 'after' : 'before') : undefined}
            >
              {readonly ? (
                <FileText className={styles.nodeIcon} size={16} aria-hidden />
              ) : (
                <IconButton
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
                    const to = targetAt(e.clientX, e.clientY);
                    setDrag(to !== undefined && to !== index ? { from: index, to } : undefined);
                  }}
                  onPointerUp={(e) => {
                    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                    const to = targetAt(e.clientX, e.clientY);
                    if (to !== undefined) move(index, to);
                    setDrag(undefined);
                  }}
                  onLostPointerCapture={() => setDrag(undefined)}
                >
                  <GripVertical size={16} />
                </IconButton>
              )}
              <RowButton className={styles.instruction} onClick={() => setEditing(item)}>
                <strong title={label}>{label}</strong>
                <small>{item.content}</small>
              </RowButton>
              <Switch
                label={t('enable') + ' ' + label}
                checked={item.enabled !== false}
                disabled={readonly}
                onChange={(enabled) => update({ ...item, enabled })}
              />
              {!readonly && (
                <Menu
                  context="node"
                  label={t('more') + ' ' + label}
                  items={[
                    {
                      label: t('moveUp'),
                      disabled: !index,
                      onSelect: () => move(index, index - 1),
                    },
                    {
                      label: t('moveDown'),
                      disabled: index === items.length - 1,
                      onSelect: () => move(index, index + 1),
                    },
                    {
                      label: t('copy'),
                      onSelect: () =>
                        onChange([
                          ...items.slice(0, index + 1),
                          { ...item, id: randomId(), name: t('copyName', { name: label }) },
                          ...items.slice(index + 1),
                        ]),
                    },
                    {
                      label: t('delete'),
                      separatorBefore: true,
                      danger: true,
                      onSelect: () => onChange(items.filter((v) => v !== item)),
                    },
                  ]}
                />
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
