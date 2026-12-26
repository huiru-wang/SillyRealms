import { useEffectEvent, useId, useLayoutEffect, useRef } from 'react';
import { history, historyKeymap, standardKeymap } from '@codemirror/commands';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { templateDecorations } from './decorations.js';
import styles from './TemplateEditor.module.css';

type Props = {
  className?: string|undefined;
  label: string;
  placeholder: string;
  initialValue: string;
  onChange: (value: string) => void;
};

const hintSlot = new Compartment();

export default function TemplateEditor({ className, label, placeholder: hint, initialValue, onChange }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const labelId = useId();
  const emitChange = useEffectEvent(onChange);
  useLayoutEffect(() => {
    const separator = initialValue.match(/\r\n?|\n/)?.[0] ?? '\n';
    const editor = new EditorView({
      parent: host.current!,
      doc: initialValue,
      extensions: [
        history(),
        keymap.of([...historyKeymap, ...standardKeymap]),
        EditorState.tabSize.of(2),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({ 'aria-labelledby': labelId, 'aria-multiline': 'true', spellcheck: 'false' }),
        hintSlot.of([]),
        templateDecorations,
        EditorView.updateListener.of(({ docChanged, state }) => {
          if (docChanged) emitChange(state.doc.sliceString(0, state.doc.length, separator));
        }),
      ],
    });
    view.current = editor;
    return () => {
      view.current = null;
      editor.destroy();
    };
  }, [initialValue, labelId]);

  useLayoutEffect(() => {
    view.current?.dispatch({ effects: hintSlot.reconfigure(placeholder(hint)) });
  }, [hint, initialValue]);

  return (
    <div className="sr-field">
      <span className="sr-field-caption" id={labelId} onClick={() => view.current?.focus()}>
        {label}
      </span>
      <div ref={host} data-template-editor="" className={`${styles.editor} ${styles.syntax} ${className ?? ''}`} />
    </div>
  );
}
