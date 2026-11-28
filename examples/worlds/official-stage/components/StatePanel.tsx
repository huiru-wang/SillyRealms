import React from 'react';
import { useSRComposerButtons, useSRState, useSRWorld, type Scope } from '@sillyrealms/sdk';
function Field({ scope, path }: { scope: Scope; path: string }) {
  const { value, error } = useSRState(path, { scope });
  return (
    <div>
      <dt>{path}</dt>
      <dd>{error?.message ?? JSON.stringify(value)}</dd>
    </div>
  );
}
export default function StatePanel() {
  const world = useSRWorld(),
    [open, setOpen] = React.useState(false);
  useSRComposerButtons([{ label: '状态', onClick: () => setOpen((v) => !v) }]);
  if (!open) return null;
  return (
    <aside
      style={{
        position: 'absolute',
        right: 0,
        top: 0,
        maxHeight: 'min(80%, calc(100% - var(--sr-composer-inset, 0px)))',
        zIndex: 2,
        overflow: 'auto',
        background: 'var(--reading-bg)',
        padding: '16px 16px var(--space-6, 24px)',
      }}
    >
      <button onClick={() => setOpen(false)}>关闭</button>
      {(['global', 'session', 'message'] as const).map((scope) => (
        <dl key={scope}>
          {world.stateRoots[scope].map((path) => (
            <Field key={path} path={path} scope={scope} />
          ))}
        </dl>
      ))}
    </aside>
  );
}
