import type {SessionRuntime} from '../../../../packages/sr-sdk/src/stage/runtime';

// Textarea selections count CRLF as one character. SDK and AI drafts can retain both.
function sourceOffset(text: string, selectionOffset: number) {
  let offset = 0;
  for (let index = 0; index < selectionOffset && offset < text.length; index++) {
    offset += text.startsWith('\r\n', offset) ? 2 : 1;
  }
  return offset;
}

/** Each recognizer update replaces its previous hypothesis. External edits take precedence. */
export function voiceDraft(runtime: Pick<SessionRuntime, 'draft'|'draftRevision'|'edit'>, start: number, end: number) {
  const original = runtime.draft;
  const before = original.slice(0, sourceOffset(original, start));
  const after = original.slice(sourceOffset(original, end));
  let revision = runtime.draftRevision;
  return (hypothesis: string) => {
    if (runtime.draftRevision !== revision) return 'changed';
    const value = hypothesis ? before + hypothesis + after : original;
    if (value.length > 100000) return 'limit';
    if (runtime.draft !== value) {
      runtime.edit(value);
      revision = runtime.draftRevision;
    }
    return 'ok';
  };
}
