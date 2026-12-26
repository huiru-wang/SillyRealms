import type {Reveal} from './reveal-timeline.js';

type Piece={node:Text;from:number;to:number};
const atomic='pre,code,table,kbd,samp,img,video,audio,hr,math,svg,template,style,script,[data-md-part="task-marker"]';

// Read offsets after Markdown parsing, sanitization and quote decoration. A
// formatter's trailing newline between blocks must not consume the next letter.
export function prose(fragment:ParentNode,prefix=''){
  const pieces:Piece[]=[];
  let text=prefix;
  function visit(parent:ParentNode){
    for(const child of parent.childNodes){
      if(child.nodeType===Node.TEXT_NODE){
        const node=child as Text;
        if(!node.length||(!node.data.trim()&&node.data.includes('\n')))continue;
        const from=text.length;
        text+=node.data;
        pieces.push({node,from,to:text.length});
      }else if(child.nodeType===Node.ELEMENT_NODE){
        const element=child as Element;
        if(element.matches(atomic))text+='\uFFFC';
        else if(element.localName==='br')text+='\n';
        else visit(element);
      }
    }
  }
  visit(fragment);
  return {text,pieces};
}

function sameElement(a:Element,b:Element){
  if(a.localName!==b.localName||a.namespaceURI!==b.namespaceURI||a.attributes.length!==b.attributes.length)return false;
  for(const attr of b.attributes)if(a.getAttributeNS(attr.namespaceURI,attr.localName)!==attr.value)return false;
  return true;
}

// Patch only children of elements whose sanitized tag and attributes match.
// No string serialization, event attributes or author-provided keys are used.
function reconcile(parent:ParentNode,source:ParentNode,groups:WeakMap<Node,Reveal>,after?:ChildNode){
  let current=after?after.nextSibling:parent.firstChild;
  for(const next of Array.from(source.childNodes)){
    if(!current){parent.appendChild(next);continue;}
    const old=current;
    current=current.nextSibling;
    if(old.nodeType===Node.TEXT_NODE&&next.nodeType===Node.TEXT_NODE){
      const text=old as Text,value=(next as Text).data;
      if(text.data!==value){
        if(value.startsWith(text.data))text.appendData(value.slice(text.length));
        else text.data=value;
      }
    }else if(old.nodeType===Node.ELEMENT_NODE&&next.nodeType===Node.ELEMENT_NODE
        &&groups.get(old)===groups.get(next)&&sameElement(old as Element,next as Element)){
      if(!old.isEqualNode(next))reconcile(old as Element,next as Element,groups);
    }else if(!old.isEqualNode(next)||groups.get(old)!==groups.get(next))old.replaceWith(next);
  }
  while(current){
    const node=current;
    current=node.nextSibling;
    node.remove();
  }
}

// Preserve both ends (including backward selections) when a quote closes or
// an animation wrapper containing selected text is removed.
function preservingSelection(root:HTMLElement,change:()=>void){
  const selection=root.ownerDocument.getSelection();
  if(!selection||selection.isCollapsed||!selection.anchorNode||!selection.focusNode){
    change();return;
  }
  const point=(node:Node,offset:number)=>{
    if(!root.contains(node))return {node,offset};
    const range=root.ownerDocument.createRange();
    range.selectNodeContents(root);
    range.setEnd(node,offset);
    return range.toString().length;
  };
  const anchor=point(selection.anchorNode,selection.anchorOffset);
  const focus=point(selection.focusNode,selection.focusOffset);
  change();
  if(typeof anchor!=='number'&&typeof focus!=='number')return;
  const locate=(position:typeof anchor)=>{
    if(typeof position!=='number')return position;
    const walker=root.ownerDocument.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    let node:Node|null;
    while((node=walker.nextNode())){
      const size=(node as Text).length;
      if(position<=size)return {node,offset:position};
      position-=size;
    }
    return {node:root,offset:root.childNodes.length};
  };
  const a=locate(anchor),b=locate(focus);
  if(a.node!==selection.anchorNode||b.node!==selection.focusNode||
     a.offset!==selection.anchorOffset||b.offset!==selection.focusOffset)
    selection.setBaseAndExtent(a.node,a.offset,b.node,b.offset);
}

export function documentReconciler(root:HTMLElement,idle:()=>void){
  const groups=new WeakMap<Node,Reveal>();
  const playing=new Map<HTMLElement,Animation>();

  function unwrap(span:HTMLElement){
    const parent=span.parentNode;
    if(!parent)return;
    span.replaceWith(...span.childNodes);
    parent.normalize();
  }
  function clear(){
    if(!playing.size)return;
    preservingSelection(root,()=>{
      for(const [span,animation] of playing){
        animation.cancel();
        unwrap(span);
      }
      playing.clear();
    });
  }

  function patch(fragment:DocumentFragment,pieces:Piece[],reveals:Reveal[],after?:ChildNode){
    const created:HTMLElement[]=[];
    const first=reveals[0]?.from;
    if(first!==undefined){
      for(const {node,from,to} of pieces){
        if(to<=first)continue;
        let cursor=from;
        const parts=node.ownerDocument.createDocumentFragment();
        for(const reveal of reveals){
          const start=Math.max(from,reveal.from),end=Math.min(to,reveal.to);
          if(start>=end||created.length>=48)continue;
          const value=node.data.slice(start-from,end-from);
          if(!value.trim())continue;
          if(start>cursor)parts.append(node.data.slice(cursor-from,start-from));
          const span=node.ownerDocument.createElement('span');
          span.dataset.srReveal='';
          span.textContent=value;
          groups.set(span,reveal);
          created.push(span);
          parts.append(span);
          cursor=end;
        }
        if(cursor>from){
          if(cursor<to)parts.append(node.data.slice(cursor-from));
          node.replaceWith(parts);
        }
      }
    }
    preservingSelection(root,()=>reconcile(root,fragment,groups,after));
    for(const [span,animation] of playing){
      if(!root.contains(span)){
        animation.cancel();
        playing.delete(span);
      }
    }
    for(const span of created){
      if(!root.contains(span))continue;
      const {start,duration}=groups.get(span)!;
      const animation=span.animate([{opacity:0},{opacity:1}],{
        duration,delay:start-performance.now(),easing:'cubic-bezier(.32,.1,.4,1)',fill:'backwards',
      });
      playing.set(span,animation);
      animation.onfinish=()=>{
        if(!playing.delete(span))return;
        preservingSelection(root,()=>unwrap(span));
        if(!playing.size)idle();
      };
    }
  }
  return {patch,clear,active:()=>playing.size>0};
}
