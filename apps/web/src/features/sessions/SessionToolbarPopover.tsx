import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { restoreDialogFocus } from '../../components/ui/focus';

type OpenMode = 'closed' | 'hover' | 'click';

export function SessionToolbarPopover({ label, panelLabel, sectionLabel, panelClassName = '', openOnHover = false, onOpenChange, children }: {
  label: string; panelLabel: string; sectionLabel?: string; panelClassName?: string; openOnHover?: boolean; onOpenChange?: (value: boolean) => void; children: ReactNode;
}) {
  const [mode, setMode] = useState<OpenMode>('closed');
  const open = mode !== 'closed';
  useEffect(() => { onOpenChange?.(open); }, [open, onOpenChange]);
  const trigger = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const id = useId();

  function cancelClose() { clearTimeout(timer.current); }
  function leave() {
    if (mode === 'hover') {
      cancelClose();
      timer.current = setTimeout(() => setMode(current => current === 'hover' ? 'closed' : current), 160);
    }
  }
  useEffect(() => cancelClose, []);

  useLayoutEffect(() => {
    const element = panel.current, button = trigger.current;
    if (!open || !element || !button) return;
    const visual = window.visualViewport;
    function place() {
      if (!element || !button) return;
      const bounds = button.getBoundingClientRect(), edge = 12;
      const left = visual?.offsetLeft ?? 0, top = visual?.offsetTop ?? 0;
      const width = visual?.width ?? window.innerWidth, height = visual?.height ?? window.innerHeight;
      const panelWidth = Math.min(560, Math.max(0, width - edge * 2));
      const panelTop = Math.max(top + edge, bounds.bottom + (openOnHover ? 0 : 4));
      element.style.width = panelWidth + 'px';
      element.style.left = Math.max(left + edge, Math.min(bounds.right - panelWidth, left + width - edge - panelWidth)) + 'px';
      element.style.top = panelTop + 'px';
      element.style.setProperty('--toolbar-popover-room', Math.max(0, top + height - panelTop - edge) + 'px');
    }
    place();
    const observer = new ResizeObserver(place);
    for (const target of [button, button.parentElement?.parentElement, button.closest('header')]) {
      if (target) observer.observe(target);
    }
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    visual?.addEventListener('resize', place);
    visual?.addEventListener('scroll', place);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      visual?.removeEventListener('resize', place);
      visual?.removeEventListener('scroll', place);
    };
  }, [open, openOnHover]);

  useLayoutEffect(() => {
    if (mode === 'click') panel.current?.focus({ preventScroll: true });
  }, [mode]);

  useEffect(() => {
    if (!open) return;
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      setMode('closed');
      if (trigger.current && (mode === 'click' || panel.current?.contains(document.activeElement))) {
        restoreDialogFocus(trigger.current, true);
      }
    }
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !trigger.current?.contains(event.target) && !panel.current?.contains(event.target)) {
        setMode('closed');
      }
    }
    document.addEventListener('keydown', escape);
    if (mode === 'hover') document.addEventListener('pointerdown', outside, true);
    return () => {
      document.removeEventListener('keydown', escape);
      document.removeEventListener('pointerdown', outside, true);
    };
  }, [open, mode]);

  const Chevron = open ? ChevronUp : ChevronDown;
  return <section className="host-usage" aria-label={sectionLabel}>
    <button ref={trigger} className="host-usage-toggle" type="button" aria-expanded={open} aria-controls={open ? id : undefined}
      onPointerEnter={event => {
        if (openOnHover && event.pointerType === 'mouse') {
          cancelClose();
          setMode(current => current === 'closed' ? 'hover' : current);
        }
      }} onPointerLeave={leave} onClick={event => {
        if (mode !== 'hover' || event.detail === 0) setMode(current => current === 'click' ? 'closed' : 'click');
      }}>
      {label}<Chevron size={15} aria-hidden="true" />
    </button>
    {open && createPortal(<div className="host-usage-layer" data-hover={mode === 'hover' || undefined}
      onPointerDown={event => {
        if (event.target === event.currentTarget) event.preventDefault();
      }}
      onClick={event => {
        // Keep the layer through the whole tap so its click cannot land on the trigger underneath.
        if (event.target !== event.currentTarget) return;
        setMode('closed');
        if (trigger.current) restoreDialogFocus(trigger.current, false);
      }}>
      <div ref={panel} id={id} className={'host-usage-content ' + panelClassName} role="region" aria-label={panelLabel} tabIndex={-1}
        onPointerEnter={cancelClose} onPointerLeave={leave}
        onBlur={event => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setMode('closed');
        }}>
        {children}
      </div>
    </div>, document.body)}
  </section>;
}
