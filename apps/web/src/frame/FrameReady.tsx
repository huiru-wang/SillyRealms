import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { FrameStartup } from '../frame-startup';

export function FrameReady({ startup, onReady, children }: {
  startup: FrameStartup; onReady: () => void; children: ReactNode;
}) {
  const [revision, inspect] = useState<number | null>(null);
  const images = useRef(new WeakMap<HTMLImageElement, string>());
  useEffect(() => startup.afterCommit(inspect), [startup]);
  useEffect(() => {
    if (revision === null || !startup.isIdle(revision)) return;
    const assets: Promise<unknown>[] = [];
    for (const image of document.images) {
      const source = image.currentSrc || image.src;
      if (!source || image.loading === 'lazy' || !image.getClientRects().length || images.current.get(image) === source) continue;
      images.current.set(image, source);
      assets.push(image.decode());
    }
    if (document.fonts.status === 'loading') assets.push(document.fonts.ready);
    if (assets.length) {
      void startup.track(Promise.allSettled(assets));
      return;
    }
    startup.close();
    onReady();
  }, [revision, startup, onReady]);
  return children;
}
