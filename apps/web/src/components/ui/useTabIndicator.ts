import {useLayoutEffect, useRef} from 'react';

/** Move the selected underline from the previous one's on-screen position. */
export function useTabIndicator(selected: string) {
  const nav = useRef<HTMLElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const next = nav.current?.querySelector<HTMLElement>('[aria-current="page"] > .sr-tab-indicator') ?? null;
    const from = previous.current;
    previous.current = next;
    if (!next || !from?.isConnected || next === from || matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const start = from.getBoundingClientRect();
    next.style.transition = 'none';
    next.style.transform = 'none';
    const end = next.getBoundingClientRect();
    if (end.width && start.width) {
      next.style.transform = `translateX(${start.left - end.left}px) scaleX(${start.width / end.width})`;
      // Commit the starting geometry before letting CSS transition to the new tab.
      next.getBoundingClientRect();
    }
    next.style.removeProperty('transition');
    next.style.removeProperty('transform');
  }, [selected]);
  return nav;
}
