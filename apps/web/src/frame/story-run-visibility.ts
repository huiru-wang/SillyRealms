export type Proximity='visible'|'near'|'far';
type Listener=(value:Proximity)=>void;

// Observe stable layout tracks, never the conditionally mounted content inside.
export function storyRunVisibility(){
  const tracks=new Map<Element,Listener>();
  let visible:IntersectionObserver|undefined,near:IntersectionObserver|undefined;
  function watch(node:Element,listener:Listener){
    tracks.set(node,listener);
    visible?.observe(node);
    near?.observe(node);
    return ()=>{
      tracks.delete(node);
      visible?.unobserve(node);
      near?.unobserve(node);
    };
  }
  function connect(root:HTMLElement,bounds:HTMLElement){
    let height=-1,viewport=-1;
    function disconnect(){
      visible?.disconnect();
      near?.disconnect();
      visible=near=undefined;
    }
    function resize(){
      if(height===bounds.clientHeight&&viewport===root.clientHeight)return;
      height=bounds.clientHeight;
      viewport=root.clientHeight;
      disconnect();
      root.style.setProperty('--sr-aside-height',height+'px');
      const inside=new WeakMap<Element,boolean>(),retained=new WeakMap<Element,boolean>();
      function observer(margin:number,intersections:WeakMap<Element,boolean>){
        return new IntersectionObserver((entries,current)=>{
          if(current!==visible&&current!==near)return;
          for(const entry of entries){
            const {target,intersectionRect:rect}=entry;
            const report=tracks.get(target);
            if(!report)continue;
            intersections.set(target,entry.isIntersecting&&rect.height>0&&rect.width>0);
            // Both observers report an initial entry after resizing. Wait for both before evicting.
            if(inside.get(target))report('visible');
            else if(inside.has(target)&&retained.has(target))report(retained.get(target)?'near':'far');
          }
        },{root,rootMargin:margin+'px 0px '+(margin+height-viewport)+'px 0px',threshold:[0,0.000001]});
      }
      visible=observer(0,inside);
      near=observer(height,retained);
      for(const node of tracks.keys()){
        visible.observe(node);
        near.observe(node);
      }
    }
    const sizes=new ResizeObserver(resize);
    sizes.observe(root);
    sizes.observe(bounds);
    resize();
    return ()=>{
      sizes.disconnect();
      disconnect();
      root.style.removeProperty('--sr-aside-height');
    };
  }
  return {watch,connect};
}
