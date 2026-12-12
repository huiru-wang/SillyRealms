// Keep the captured button in the list. Its slot moves with CSS order while an inert copy follows the pointer.
export function liftWorldTag(strip: HTMLElement, source: HTMLElement, names: string[], startX: number, startY: number) {
  const rows = Array.from(strip.querySelectorAll<HTMLElement>('[data-library-tag]'));
  const movable = rows.filter(row => names.includes(row.dataset.libraryTag!));
  const original = movable.indexOf(source);
  const bounds = source.getBoundingClientRect();
  const ghost = source.cloneNode(true) as HTMLElement;
  ghost.removeAttribute('data-library-tag');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
  ghost.dataset.tagGhost = '';
  Object.assign(ghost.style, {width:bounds.width+'px', height:bounds.height+'px', left:'0', top:'0',
    transform:'translate('+bounds.left+'px,'+bounds.top+'px)'});
  document.body.append(ghost);
  source.dataset.lifted = '';
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let slot = original, x = startX, y = startY, frame = 0;
  let landing: Animation | undefined;
  const sliding = new Map<HTMLElement, Animation>();

  function place(index: number) {
    if (index === slot) return;
    const order = movable.filter(row => row !== source);
    order.splice(index, 0, source);
    const previous = movable.map(row => row.getBoundingClientRect());
    for (const animation of sliding.values()) animation.cancel();
    sliding.clear();
    rows.forEach(row => {
      const position = order.indexOf(row);
      row.style.order = String(position < 0 ? rows.indexOf(row) + order.length : position);
    });
    slot = index;
    if (!reducedMotion) movable.forEach((row, i) => {
      if (row === source) return;
      const next = row.getBoundingClientRect();
      const dx = previous[i].left - next.left, dy = previous[i].top - next.top;
      if (dx || dy) sliding.set(row, row.animate([{transform:'translate('+dx+'px,'+dy+'px)'},{transform:'none'}],
        {duration:145,easing:'ease-out'}));
    });
  }
  function update(scroll: boolean) {
    cancelAnimationFrame(frame);
    const box = strip.getBoundingClientRect();
    const horizontal = getComputedStyle(strip).flexDirection === 'row';
    const p = horizontal ? x : y;
    const inside = x >= box.left - 8 && x <= box.right + 8 && y >= box.top - 8 && y <= box.bottom + 8;
    ghost.style.transform = 'translate('+(bounds.left+x-startX)+'px,'+(bounds.top+y-startY)+'px) rotate(-3deg)';
    if (!inside) { place(original); return false; }
    if (scroll) {
      const start = horizontal ? box.left : box.top, end = horizontal ? box.right : box.bottom;
      const step = p < start+24 ? -7 : p > end-24 ? 7 : 0;
      const offset = horizontal ? strip.scrollLeft : strip.scrollTop;
      if (step) {
        strip.scrollBy(horizontal ? step : 0, horizontal ? 0 : step);
        if (offset !== (horizontal ? strip.scrollLeft : strip.scrollTop))
          frame = requestAnimationFrame(() => update(true));
      }
    }
    // offset positions describe the destination layout, even while neighbors are animating.
    const along = p - (horizontal ? box.left-strip.scrollLeft : box.top-strip.scrollTop);
    const neighbors = movable.filter(row => row !== source);
    const index = neighbors.filter(row => along >= (horizontal
      ? row.offsetLeft + row.offsetWidth/2 : row.offsetTop + row.offsetHeight/2)).length;
    place(index);
    return true;
  }

  function clean() {
    cancelAnimationFrame(frame);
    landing?.cancel();
    for (const animation of sliding.values()) animation.cancel();
    rows.forEach(row => row.style.removeProperty('order'));
    delete source.dataset.lifted;
    ghost.remove();
  }
  return {
    move(clientX:number, clientY:number) { x=clientX; y=clientY; update(true); },
    cancel:clean,
    drop(clientX:number, clientY:number, commit:(target:string,after:boolean)=>void) {
      cancelAnimationFrame(frame);
      x=clientX; y=clientY;
      const inside = update(false);
      const end = source.getBoundingClientRect();
      if (inside && slot !== original) commit(movable[slot].dataset.libraryTag!, slot > original);
      // The caller has queued the optimistic order. Release temporary CSS ordering in the same paint.
      rows.forEach(row => row.style.removeProperty('order'));
      if (reducedMotion) { clean(); return; }
      landing = ghost.animate([{transform:ghost.style.transform},{transform:'translate('+end.left+'px,'+end.top+'px)'}],
        {duration:155,easing:'cubic-bezier(.2,.7,.2,1)',fill:'forwards'});
      landing.onfinish = clean;
    },
  };
}
