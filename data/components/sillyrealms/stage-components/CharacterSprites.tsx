import React from 'react';
import { useSRCharacterSprites, useSRComposerButtons, useSRSession, useSRWorld } from '@sillyrealms/sdk';

const styles = `
.sr-sprite-viewer {
  position: absolute; z-index: 1; right: 8px; bottom: calc(var(--sr-composer-inset, 0px) + 12px);
  max-width: min(27%, 220px); pointer-events: none;
}
.sr-sprite-viewer img {
  display: block; width: auto; max-width: 100%; height: auto; max-height: 36vh;
  user-select: none;
}
.sr-sprite-viewer[data-multiple="true"] img { pointer-events: auto; touch-action: pan-y pinch-zoom; }
.sr-sprite-viewer button {
  position: absolute; top: 50%; transform: translateY(-50%);
  width: min(38px, 50%); height: 44px; padding: 0; border: 0; border-radius: 50%;
  color: white; background: transparent; text-shadow: 0 1px 4px #19151c, 0 0 2px #19151c;
  font: 28px/1 system-ui,sans-serif; cursor: pointer; opacity: 0; pointer-events: none;
}
.sr-sprite-prev { left: 0; }
.sr-sprite-next { right: 0; }
@media (hover: hover) {
  .sr-sprite-viewer:hover button { opacity: 1; pointer-events: auto; }
}
.sr-sprite-viewer button:focus-visible { opacity: 1; outline: 2px solid var(--sr-story-focus, Highlight); }
@media (max-width: 819px) {
  .sr-sprite-viewer { bottom: max(40%, calc(var(--sr-composer-inset, 0px) + 12px)); }
  .sr-sprite-viewer img { max-height: 26vh; }
}
`;

type Items = ReturnType<typeof useSRCharacterSprites>['items'];

function SpriteViewer({ items }: { items: Items }) {
  const world = useSRWorld();
  const [index, setIndex] = React.useState(0);
  const start = React.useRef<{ x: number; y: number; id: number } | null>(null);
  const current = index < items.length ? index : 0;
  const item = items[current];
  const multiple = items.length > 1;
  const move = (step: number) => setIndex((current + step + items.length) % items.length);

  return (
    <div className="sr-sprite-viewer" data-multiple={multiple}>
      <style>{styles}</style>
      <img src={world.assetUrl(item.asset) ?? undefined} alt={item.name} draggable={false}
        onPointerDown={(event) => {
          if (!multiple || !event.isPrimary || event.pointerType === 'mouse') return;
          start.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerCancel={() => { start.current = null; }}
        onPointerUp={(event) => {
          const origin = start.current;
          if (!origin || origin.id !== event.pointerId) return;
          start.current = null;
          const dx = event.clientX - origin.x, dy = event.clientY - origin.y;
          if (Math.abs(dx) >= 28 && Math.abs(dx) > Math.abs(dy)) move(dx < 0 ? 1 : -1);
        }}
      />
      {multiple && <>
        <button type="button" className="sr-sprite-prev" aria-label="上一张立绘" onClick={() => move(-1)}>‹</button>
        <button type="button" className="sr-sprite-next" aria-label="下一张立绘" onClick={() => move(1)}>›</button>
      </>}
    </div>
  );
}

export default function CharacterSprites() {
  const { items, messageId } = useSRCharacterSprites();
  const session = useSRSession();
  const [visible, setVisible] = React.useState(true);
  useSRComposerButtons([{ label: '立绘', onClick: () => setVisible((v) => !v) }]);
  return visible && session.capabilities.characterSprites && items.length > 0
    ? <SpriteViewer key={messageId} items={items} />
    : null;
}
