import type {SessionRuntime} from '../../../../packages/sr-sdk/src/stage/runtime';

/** Each recognizer update replaces its previous hypothesis. External edits take precedence. */
export function voiceDraft(runtime: Pick<SessionRuntime, 'draft'|'draftRevision'|'edit'>, insert:(text:string)=>string) {
  const original = runtime.draft;
  let revision = runtime.draftRevision;
  return (hypothesis: string) => {
    if (runtime.draftRevision !== revision) return 'changed';
    const value = hypothesis ? insert(hypothesis) : original;
    if (value.length > 100000) return 'limit';
    if (runtime.draft !== value) {
      runtime.edit(value);
      revision = runtime.draftRevision;
    }
    return 'ok';
  };
}
