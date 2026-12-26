import { createContext, useContext, useEffect, useRef } from 'react';

export const ErrorReporterContext = createContext<((message: string) => void) | null>(null);

/** Renderers forward errors to their host. Standalone SDK consumers retain an accessible fallback. */
export function ErrorNotification({ message }: { message: string }) {
  const report = useContext(ErrorReporterContext);
  const previous = useRef<string | null>(null);
  useEffect(() => {
    if (report && message && previous.current !== message) report(message);
    previous.current = message;
  }, [report, message]);
  return report || !message ? null : <span role="alert">{message}</span>;
}
