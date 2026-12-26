// Distances are CSS pixels and velocity is measured over the final 100 ms.
const edge = 24;
export function canStartDrawerDrag(x: number, viewport: number, open: boolean) {
  return x >= edge && x <= (open ? viewport - edge : viewport / 2);
}

export class DrawerDrag {
  readonly startX: number;
  readonly startY: number;
  private readonly initial: number;
  private readonly width: number;
  private readonly open: boolean;
  private samples: {x:number; time:number}[];
  dragging = false;

  constructor(x: number, y: number, time: number, visibleWidth: number, width: number, open: boolean) {
    this.startX = x;
    this.startY = y;
    this.width = width;
    this.initial = visibleWidth;
    this.open = open;
    this.samples = [{x,time}];
  }

  move(x: number, y: number, time: number): number | 'pending' | 'cancel' {
    const dx = x - this.startX, dy = y - this.startY;
    if (!this.dragging) {
      if (Math.max(Math.abs(dx),Math.abs(dy)) < 8) return 'pending';
      if (Math.abs(dx) < Math.abs(dy) * 1.3 || (this.open ? dx >= 0 : dx <= 0)) return 'cancel';
      this.dragging = true;
    }
    this.record(x,time);
    return this.progress(x);
  }

  release(x: number, time: number) {
    this.record(x,time);
    const first = this.samples[0]!;
    const distance = x - first.x, elapsed = time - first.time;
    if (elapsed > 0 && Math.abs(distance) >= 20 && Math.abs(distance / elapsed) >= 0.55) return distance > 0;
    const progress = this.progress(x);
    return progress === 0.5 ? this.open : progress > 0.5;
  }

  private progress(x: number) {
    return Math.min(1,Math.max(0,(this.initial + x - this.startX) / this.width));
  }

  private record(x: number, time: number) {
    this.samples.push({x,time});
    while (this.samples.length > 1 && this.samples[0]!.time < time - 100) this.samples.shift();
  }
}

export function ownsGesture(target: Element, boundary: Element) {
  if (target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="slider"],[role="separator"],[draggable="true"],[data-node-drag-handle],[data-library-tag]')) return true;
  for (let node: Element | null = target; node && node !== boundary; node = node.parentElement) {
    if (node.scrollWidth > node.clientWidth + 1 && /^(auto|scroll|overlay)$/.test(getComputedStyle(node).overflowX)) return true;
  }
  return false;
}
