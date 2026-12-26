/** Native tab order for visible controls in this document or modal. */
export function tabStops(root:ParentNode):HTMLElement[] {
  const items=Array.from(root.querySelectorAll<HTMLElement>('a[href],area[href],button,input,select,textarea,iframe,summary,[tabindex],[contenteditable],audio[controls],video[controls]'))
    .filter(element=>element.tabIndex>=0&&!element.matches(':disabled')&&!element.closest('[inert]')&&element.getClientRects().length>0&&getComputedStyle(element).visibility!=='hidden');
  const radio=(element:HTMLElement)=>element.tagName==='INPUT'&&(element as HTMLInputElement).type==='radio'&&(element as HTMLInputElement).name;
  return items.filter(element=>{
    if(!radio(element))return true;
    const input=element as HTMLInputElement;
    const group=items.filter(other=>radio(other)&&(other as HTMLInputElement).name===input.name&&(other as HTMLInputElement).form===input.form) as HTMLInputElement[];
    return element===(group.find(other=>other.checked)??group[0]);
  }).sort((left,right)=>{
    const a=left.tabIndex,b=right.tabIndex;
    return a===b?0:a===0?1:b===0?-1:a-b;
  });
}

/** Enter or wrap a modal only in response to the user's Tab key. */
export function trapTab(event:KeyboardEvent,panel:HTMLElement){
  if(event.key!=='Tab'||event.defaultPrevented||event.isComposing)return;
  const active=panel.ownerDocument.activeElement;
  const items=tabStops(panel);
  if(active&&panel.contains(active)&&active!==(event.shiftKey?items[0]:items.at(-1)))return;
  event.preventDefault();
  (event.shiftKey?items.at(-1):items[0])?.focus();
}
