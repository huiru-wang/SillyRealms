/** Cancellation is local even when a credential store or provider ignores its signal. */
export function raceAbort<T>(work: PromiseLike<T>, signal: AbortSignal): Promise<T> {
  let abort!: () => void;
  const cancelled = new Promise<never>((_resolve, reject) => {
    abort = () => reject(new DOMException('Model operation aborted', 'AbortError'));
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
  return Promise.race([Promise.resolve(work), cancelled]).finally(() => signal.removeEventListener('abort', abort));
}
