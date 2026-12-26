import { markdownLanguage } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { StateField, type EditorState } from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { ejsRanges } from './ejs.js';
import styles from './TemplateEditor.module.css';

function markEjs(state: EditorState) {
  const ranges = ejsRanges(state.doc.toString()).map(({ from, to, kind, unclosed }) =>
    Decoration.mark({ attributes: { 'data-ejs': kind }, ...(unclosed?{class:styles.unclosed!}:{}) }).range(
      from,
      to,
    ),
  );
  return Decoration.set(ranges);
}

export const templateDecorations = [
  markdownLanguage,
  syntaxHighlighting(
    HighlightStyle.define([
      { tag: tags.heading, class: styles.heading! },
      { tag: tags.strong, class: styles.strong! },
      { tag: tags.emphasis, class: styles.emphasis! },
      { tag: tags.monospace, class: styles.code! },
    ]),
  ),
  StateField.define<DecorationSet>({
    create: markEjs,
    update: (marks, transaction) => (transaction.docChanged ? markEjs(transaction.state) : marks),
    provide: (field) => EditorView.decorations.from(field),
  }),
];
