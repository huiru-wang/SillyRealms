export function listenForWindowErrors(report: (event: ErrorEvent) => void) {
  const listener = (event: ErrorEvent) => {
    if (event.message === 'ResizeObserver loop completed with undelivered notifications.'
      || event.message === 'ResizeObserver loop limit exceeded') return;
    report(event);
  };
  window.addEventListener('error', listener);
  return () => window.removeEventListener('error', listener);
}
