import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ErrorNotification } from '../../../../packages/sr-sdk/src/error-notification';
import { StorySlots } from '../../../../packages/sr-sdk/src/stage/reading-viewport';
import { UIState, useBoundState } from '../../../../packages/sr-sdk/src/stage/ui-state';
import type { MountedExtension, StageSlot } from '@sillyrealms/sdk/stage-ui';

class ExtensionBoundary extends React.Component<{ children: React.ReactNode }, { error: string }> {
  state = { error: '' };
  static getDerivedStateFromError(reason: unknown) {
    return { error: String(reason) };
  }
  render() {
    return this.state.error ? (
      <>
        <ErrorNotification message={this.state.error} />
        <button onClick={() => this.setState({ error: '' })}>重试</button>
      </>
    ) : (
      this.props.children
    );
  }
}

function Contribution({ item, load }: { item: MountedExtension; load: (id: string) => React.ComponentType }) {
  const Component = load(item.module);
  return <Component />;
}

function Sidebar({
  store,
  item,
  initial,
  children,
}: {
  store: UIState;
  item: MountedExtension;
  initial: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useBoundState(store, item.id, initial);
  const dialog = useRef<HTMLDialogElement>(null);
  const query = '(max-width: 819px)';
  const [mobile, setMobile] = useState(() => matchMedia(query).matches);
  const [width, setWidth] = useState<number>();
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const media = matchMedia(query);
    const change = () => setMobile(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  useLayoutEffect(() => {
    if (!open || !mobile || !dialog.current) return;
    const sheet = dialog.current;
    const opener = document.activeElement;
    sheet.showModal();
    return () => {
      sheet.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open, mobile]);
  if (!open) return null;
  if (mobile)
    return (
      <dialog
        ref={dialog}
        aria-label="舞台侧栏"
        className="stage-sheet"
        onCancel={() => setOpen(false)}
        onClick={(event) => {
          if (event.target !== dialog.current) return;
          const bounds = event.currentTarget.getBoundingClientRect();
          if (event.clientY < bounds.top || event.clientY > bounds.bottom) setOpen(false);
        }}
      >
        <section>
          <button className="stage-sheet-close" onClick={() => setOpen(false)}>
            收起
          </button>
          {children}
        </section>
      </dialog>
    );
  return (
    <aside ref={panel} className="stage-sidebar" style={{ width }}>
      <div
        role="separator"
        aria-label="侧栏宽度"
        aria-orientation="vertical"
        tabIndex={0}
        className="stage-divider"
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId) && panel.current)
            setWidth(panel.current.getBoundingClientRect().right - e.clientX);
        }}
        onKeyDown={(e) => {
          if (panel.current && ['ArrowLeft', 'ArrowRight'].includes(e.key)) {
            e.preventDefault();
            setWidth(panel.current.offsetWidth + (e.key === 'ArrowLeft' ? 16 : -16));
          }
        }}
      />
      <div className="stage-sidebar-content">{children}</div>
    </aside>
  );
}

type Props = {
  instances: Record<string, string>;
  extensions: MountedExtension[];
  load: (id: string) => React.ComponentType;
  store: (id: string) => UIState;
  composer: ((buttons: React.ReactNode[]) => React.ReactNode) | null;
  children: React.ReactNode;
};
export function StageFrame({ instances, extensions, load, store, composer, children }: Props) {
  const panels = React.useMemo(() => extensions.filter((item) => item.slot === 'sidebar'), [extensions]);
  const openPanel = panels.some(item => store(item.owner).isOpen(item.id));
  panels.forEach((item, index) => {
    const state = store(item.owner);
    state.bindPanel(item.id, !openPanel && index === 0 && !matchMedia('(max-width:819px)').matches, (open) => {
      if (open)
        for (const other of panels) {
          if (other !== item) store(other.owner).write(other.id, false);
        }
    });
  });
  function slot(name: StageSlot) {
    return extensions
      .filter((item) => item.slot === name)
      .map((item, index) => {
        const key = [item.owner, instances[item.owner], item.id].join(':');
        const content = (
          <ExtensionBoundary key={key}>
            <Contribution item={item} load={load} />
          </ExtensionBoundary>
        );
        return name === 'sidebar' ? (
          <Sidebar
            key={key}
            item={item}
            store={store(item.owner)}
            initial={index === 0 && !matchMedia('(max-width:819px)').matches}
          >
            {content}
          </Sidebar>
        ) : (
          content
        );
      });
  }
  return (
    <div className="frame-shell">
      {slot('header')}
      <div className="stage-body">
        <main className="stage-main">
          <div className="frame-content">
            <StorySlots.Provider value={{ before: slot('story.before'), after: slot('story.after') }}>
              {children}
            </StorySlots.Provider>
          </div>
          {composer?.(slot('composer.button'))}
        </main>
        {slot('sidebar')}
      </div>
      <div className="stage-floating">{slot('floating')}</div>
    </div>
  );
}
