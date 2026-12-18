import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui/Button';
import { Field, Input, Textarea } from '../../components/ui/Field';
import { Modal } from '../../components/ui/Modal';
import { Select } from '../../components/ui/Select';
import type { Instruction } from './client';
import styles from './Presets.module.css';

export function PromptEditorDialog({
  instruction,
  variables,
  onApply,
  onClose,
  readonly,
}: {
  instruction: Instruction;
  variables: string[];
  onApply: (value: Instruction) => void;
  onClose: () => void;
  readonly: boolean;
}) {
  const { t } = useTranslation('presets');
  const [name, setName] = useState(instruction.name ?? ''),
    [content, setContent] = useState(instruction.content);
  const area = useRef<HTMLTextAreaElement>(null);
  function insert(variable: string) {
    const field = area.current;
    if (!field || !variable) return;
    const tag = '<%- ' + variable + ' %>';
    const start = field.selectionStart,
      end = field.selectionEnd;
    setContent(content.slice(0, start) + tag + content.slice(end));
    requestAnimationFrame(() => {
      field.focus();
      field.setSelectionRange(start + tag.length, start + tag.length);
    });
  }
  return (
    <Modal
      size="editor"
      title={readonly ? instruction.name || instruction.id : t('editInstruction')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('cancel')}</Button>
          {!readonly && (
            <Button
              variant="primary"
              disabled={!content.trim()}
              onClick={() => onApply({ ...instruction, name: name.trim() || undefined, content })}
            >
              {t('apply')}
            </Button>
          )}
        </>
      }
    >
      <div className={styles.stack}>
        <Field label={t('name')}>
          <Input
            value={name}
            placeholder={instruction.id}
            readOnly={readonly}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        {!readonly && variables.length > 0 && (
          <Select aria-label={t('variable')} value="" searchable onChange={(e) => insert(e.target.value)}>
            <option value="" disabled>
              {t('variable')}
            </option>
            {variables.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </Select>
        )}
        <Field label={t('content')} description={!readonly && variables.length ? t('variableHint') : undefined}>
          <Textarea
            className={styles.editor}
            spellCheck={false}
            value={content}
            readOnly={readonly}
            ref={area}
            onChange={(e) => setContent(e.target.value)}
          />
        </Field>
      </div>
    </Modal>
  );
}
