import {trapTab} from './focus-navigation.js';

type ModalStack={layers:HTMLElement[];rootWasInert:boolean};
const stacks=new WeakMap<Document,ModalStack>();

export function activateModal(doc:Document,panel:HTMLElement,requestClose:()=>void){
  const root=doc.getElementById('root');
  const stack=stacks.get(doc)??{layers:[],rootWasInert:root?.inert??false};
  const previous=stack.layers.at(-1);
  if(previous)previous.inert=true;
  stack.layers.push(panel);
  stacks.set(doc,stack);
  if(root)root.inert=true;
  function key(event:KeyboardEvent){
    if(stack.layers.at(-1)!==panel||event.defaultPrevented||event.isComposing)return;
    if(event.key==='Escape'){event.preventDefault();requestClose();return;}
    trapTab(event,panel);
  }
  doc.addEventListener('keydown',key);
  return ()=>{
    doc.removeEventListener('keydown',key);
    stack.layers.splice(stack.layers.indexOf(panel),1);
    panel.inert=false;
    const top=stack.layers.at(-1);
    if(top)top.inert=false;
    else{
      if(root)root.inert=stack.rootWasInert;
      stacks.delete(doc);
    }
  };
}
