import { lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../../ui/components/ui/Button.js';
import { Field, Input } from '../../../ui/components/ui/Field.js';
import { Modal } from '../../../ui/components/ui/Modal.js';
import type { Instruction } from '../../client/preset-editor.js';
import styles from './Presets.module.css';

const TemplateEditor = lazy(() => import('../../../ui/components/ui/TemplateEditor/TemplateEditor.js'));

export function PromptEditorDialog({
  instruction,
  creating,
  onApply,
  onClose,
}: {
  instruction: Instruction;
  creating: boolean;
  onApply: (value: Instruction) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('presets');
  const [name, setName] = useState(instruction.name ?? '');
  const [content, setContent] = useState(instruction.content);

  return (
    <Modal
      size="editor"
      title={t(creating ? 'addInstruction' : 'editInstruction')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('cancel')}</Button>
          <Button
            variant="primary"
            disabled={!content.trim()}
            onClick={() => onApply({ ...instruction, name: name.trim(), content })}
          >
            {t('apply')}
          </Button>
        </>
      }
    >
      <div className={styles.promptForm}>
        <Field width="name" label={t('instructionName')}>
          <Input
            value={name}
            placeholder={creating ? t('instructionNameHint') : instruction.id}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <div className={styles.promptBody}>
          <Suspense
            fallback={
              <div className="sr-field" aria-busy="true">
                <span className="sr-field-caption">{t('content')}</span>
                <div className={styles.editor} />
              </div>
            }
          >
            <TemplateEditor
              label={t('content')}
              className={styles.editor}
              placeholder={t('contentHint')}
              initialValue={instruction.content}
              onChange={setContent}
            />
          </Suspense>
          <span className={styles.characterCount}>{t('characters', { count: Array.from(content).length })}</span>
        </div>
      </div>
    </Modal>
  );
}
