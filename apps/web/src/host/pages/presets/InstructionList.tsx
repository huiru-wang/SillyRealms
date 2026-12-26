import { memo, useRef, useState, type ReactNode } from 'react';
import { GripVertical, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button, IconButton, RowButton } from '../../../ui/components/ui/Button.js';
import { Menu } from '../../../ui/components/ui/Menu.js';
import { ejsRanges } from '../../../ui/components/ui/TemplateEditor/ejs.js';
import templateStyles from '../../../ui/components/ui/TemplateEditor/TemplateEditor.module.css';
import { Switch } from '../../../ui/components/ui/Switch.js';
import { randomId } from '../../../ui/random-id.js';
import type { Instruction } from '../../client/preset-editor.js';
import { PromptEditorDialog } from './PromptEditorDialog.js';
import styles from './Presets.module.css';

export function InstructionList({
  items,
  onChange,
}: {
  items: Instruction[];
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
  }
  return (
    <section>
      <div className={styles.heading}>
        <h3>{t('instructions')}</h3>
        <Button size="compact" icon={<Plus size={15} />} onClick={() => setEditing({ id: randomId(), content: '' })}>
          {t('addInstruction')}
        </Button>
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
              <IconButton
                className={styles.grip}
                aria-label={t('drag') + ' ' + label}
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
              <RowButton className={styles.instruction} onClick={() => setEditing(item)}>
                <strong title={label}>{label}</strong>
                <TemplateSummary value={item.content} />
              </RowButton>
              <Switch
                label={t('enable') + ' ' + label}
                checked={item.enabled !== false}
                onChange={(enabled) => update({ ...item, enabled })}
              />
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
            </div>
          );
        })}
      </div>
      {editing && (
        <PromptEditorDialog
          instruction={editing}
          creating={!items.includes(editing)}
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

const TemplateSummary = memo(function TemplateSummary({ value }: { value: string }) {
  const source = value.trimStart();
  const text = source.slice(0, 320).replace(/[\uD800-\uDBFF]$/, '');
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const { from, to, kind } of ejsRanges(text)) {
    parts.push(
      text.slice(cursor, from),
      <span key={from} data-ejs={kind}>
        {text.slice(from, to)}
      </span>,
    );
    cursor = to;
  }
  return (
    <small className={templateStyles.syntax}>
      {parts}
      {text.slice(cursor)}
      {text.length < source.length && '…'}
    </small>
  );
});
