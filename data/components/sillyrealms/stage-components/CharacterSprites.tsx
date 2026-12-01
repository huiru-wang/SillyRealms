import React from 'react';
import { useSRCharacterSprites, useSRComposerButtons, useSRWorld } from '@sillyrealms/sdk';

const styles = `
.sr-sprite-area {
  position: absolute; z-index: 1; inset: 0 0 calc(var(--sr-composer-inset, 0px) + 12px);
  pointer-events: none;
}
/* Compose with a reading pane even when a world places its sprite layer outside the pane. */
body:has(.sr-reading-pane[data-vn-playing]) .sr-sprite-area { display:none; }
.sr-sprite-viewer {
  position: absolute; right: 8px; bottom: 0; transform-origin: bottom right;
  max-width: min(27%, 220px); pointer-events: none;
}
.sr-sprite-viewer img {
  display: block; width: auto; max-width: 100%; height: auto; max-height: 36vh;
  user-select: none;
}
.sr-sprite-viewer[data-multiple="true"] img { pointer-events: auto; touch-action: none; }
@media (any-pointer: coarse) {
  .sr-sprite-viewer img { pointer-events: auto; touch-action: none; -webkit-touch-callout: none; }
}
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
  .sr-sprite-area { bottom: calc(var(--sr-composer-inset, 0px) + 8px); }
  .sr-sprite-viewer img { max-height: 26vh; }
}
`;

type Items = ReturnType<typeof useSRCharacterSprites>['items'];

type Placement = { leftward: number; upward: number; scale: number };
type Point = { x: number; y: number };
type Gesture =
  | { kind: 'press' | 'swipe' | 'drag'; start: Point; time: number; placement: Placement }
  | { kind: 'pinch'; distance: number; scale: number }
  | { kind: 'released' };

function distance(a: Point, b: Point) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
function clamp(value: number, max: number) {
  return Math.min(Math.max(0, value), Math.max(0, max));
}

function SpriteViewer({ items, placement, onPlace }: {
  items: Items; placement: Placement; onPlace: (value: Placement) => void;
}) {
  const world = useSRWorld();
  const [index, setIndex] = React.useState(0);
  const area = React.useRef<HTMLDivElement>(null);
  const viewer = React.useRef<HTMLDivElement>(null);
  const [bounds, setBounds] = React.useState({ width: 0, height: 0, imageWidth: 0, imageHeight: 0, viewport: 0 });
  React.useLayoutEffect(() => {
    const container = area.current!, imageBox = viewer.current!;
    function measure() {
      setBounds({ width: container.clientWidth, height: container.clientHeight,
        imageWidth: imageBox.offsetWidth, imageHeight: imageBox.offsetHeight, viewport: window.innerHeight });
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    observer.observe(imageBox);
    window.addEventListener('resize', measure);
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); };
  }, []);

  // Measure the untransformed image so the minimum is its actual fitted size.
  const width = Math.max(0, bounds.width - 16);
  const fit = bounds.imageHeight && bounds.imageWidth
    ? Math.min(width / bounds.imageWidth, bounds.height / bounds.imageHeight, bounds.viewport * 0.5 / bounds.imageHeight)
    : 1;
  function constrain(value: Placement): Placement {
    const scale = Math.min(Math.max(1, value.scale), fit);
    return { scale, leftward: clamp(value.leftward, width - bounds.imageWidth * scale),
      upward: clamp(value.upward, bounds.height - bounds.imageHeight * scale) };
  }
  const shown = constrain(placement);
  const points = React.useRef(new Map<number, Point>()).current;
  const gesture = React.useRef<Gesture | null>(null);
  const current = index < items.length ? index : 0;
  const item = items[current];
  const multiple = items.length > 1;
  const move = (step: number) => setIndex((previous) => (previous + step + items.length) % items.length);

  function down(event: React.PointerEvent<HTMLImageElement>) {
    if (event.pointerType === 'mouse') return;
    const point = { x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
    points.set(event.pointerId, point);
    if (points.size === 1) {
      gesture.current = { kind: 'press', start: point, time: event.timeStamp, placement: shown };
    } else if (points.size === 2) {
      const [a, b] = points.values();
      gesture.current = { kind: 'pinch', distance: Math.max(1, distance(a, b)), scale: shown.scale };
    } else {
      gesture.current = { kind: 'released' };
    }
  }
  function track(event: React.PointerEvent<HTMLImageElement>) {
    const active = gesture.current;
    if (!active || !points.has(event.pointerId)) return;
    const point = { x: event.clientX, y: event.clientY };
    points.set(event.pointerId, point);
    if (active.kind === 'released') return;
    if (active.kind === 'pinch') {
      const [a, b] = points.values();
      onPlace(constrain({ ...shown, scale: active.scale * distance(a, b) / active.distance }));
      return;
    }
    if (active.kind === 'press') {
      if (event.timeStamp - active.time >= 300) active.kind = 'drag';
      else if (distance(point, active.start) > 8) active.kind = 'swipe';
    }
    if (active.kind === 'drag') onPlace(constrain({ ...active.placement,
      leftward: active.placement.leftward + active.start.x - point.x,
      upward: active.placement.upward + active.start.y - point.y }));
  }
  function finish(event: React.PointerEvent<HTMLImageElement>) {
    if (!points.delete(event.pointerId)) return;
    const active = gesture.current;
    if (multiple && event.type === 'pointerup' && active &&
        (active.kind === 'swipe' || (active.kind === 'press' && event.timeStamp - active.time < 300))) {
      const dx = event.clientX - active.start.x, dy = event.clientY - active.start.y;
      if (Math.abs(dx) >= 28 && Math.abs(dx) > Math.abs(dy)) move(dx < 0 ? 1 : -1);
    }
    // Lifting either finger after a pinch must not turn the remaining finger into a swipe.
    gesture.current = points.size ? { kind: 'released' } : null;
  }

  return (
    <div className="sr-sprite-area" ref={area}>
      <style>{styles}</style>
      <div className="sr-sprite-viewer" ref={viewer} data-multiple={multiple}
        style={{ transform: `translate(${-shown.leftward}px, ${-shown.upward}px) scale(${shown.scale})` }}>
        <img src={world.assetUrl(item.asset) ?? undefined} alt={item.name} draggable={false}
          onPointerDown={down} onPointerMove={track} onPointerUp={finish} onPointerCancel={finish}
          onLostPointerCapture={finish} onContextMenu={event => { if (points.size) event.preventDefault(); }} />
        {multiple && <>
          <button type="button" className="sr-sprite-prev" aria-label="上一张立绘" onClick={() => move(-1)}>‹</button>
          <button type="button" className="sr-sprite-next" aria-label="下一张立绘" onClick={() => move(1)}>›</button>
        </>}
      </div>
    </div>
  );
}

export default function CharacterSprites() {
  const { items, messageId } = useSRCharacterSprites();
  const [visible, setVisible] = React.useState(true);
  const [placement, setPlacement] = React.useState<Placement>({ leftward: 0, upward: 0, scale: 1 });
  useSRComposerButtons([{ label: '立绘', pressed: visible, toggleIcon: 'visibility', onClick: () => setVisible((v) => !v) }]);
  return visible && items.length > 0
    ? <SpriteViewer key={messageId} items={items} placement={placement} onPlace={setPlacement} />
    : null;
}
