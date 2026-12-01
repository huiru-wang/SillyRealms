import { useLayoutEffect, useRef, useState } from 'react';
import { Info } from 'lucide-react';
import { IconButton } from './Button';
import { menuPlacement } from './menu-placement';
import styles from './InfoHelp.module.css';

export function InfoHelp({ id, label, text }: { id: string; label: string; text: string }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    const button = trigger.current, popup = panel.current;
    if (!open || !button || !popup) return;
    const place = () => {
      const rect = button.getBoundingClientRect(), viewport = window.visualViewport;
      const top = viewport?.offsetTop ?? 0, left = viewport?.offsetLeft ?? 0;
      const bounds = { top, bottom: top + (viewport?.height ?? window.innerHeight) };
      const boundary = button.closest('form')?.getBoundingClientRect() ?? bounds;
      const placement = menuPlacement(rect, boundary, bounds, popup.scrollHeight);
      if (!placement) { popup.hidePopover(); return; }
      popup.style.maxHeight = placement.maxHeight + 'px';
      popup.style.left = Math.max(left + 8, Math.min(rect.left, left + (viewport?.width ?? window.innerWidth) - popup.offsetWidth - 8)) + 'px';
      popup.style.top = (placement.above ? rect.top - 4 - popup.offsetHeight : rect.bottom + 4) + 'px';
      popup.style.visibility = 'visible';
    };
    place();
    window.addEventListener('resize', place);
    document.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      document.removeEventListener('scroll', place, true);
      popup.style.visibility = '';
    };
  }, [open, text]);

  return <>
    <IconButton ref={trigger} inset aria-label={label} popoverTarget={id}><Info size={15}/></IconButton>
    <div ref={panel} id={id} popover="auto" className={styles.panel + ' sr-flyout'}
      onToggle={event => setOpen(event.newState === 'open')}>{text}</div>
  </>;
}
