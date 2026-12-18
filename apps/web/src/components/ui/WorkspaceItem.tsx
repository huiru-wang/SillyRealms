import {useLayoutEffect, useRef, useState, type ButtonHTMLAttributes} from 'react';
import {Link,type LinkProps} from 'react-router-dom';

/** Match the library-workspace container query, including when the sidebar changes size. */
export function useLibraryWorkspace(){
 const workspace=useRef<HTMLDivElement>(null);
 const [wide,setWide]=useState(false);
 useLayoutEffect(()=>{
  const element=workspace.current!;
  const measure=()=>setWide(element.getBoundingClientRect().width>744);
  measure();
  const observer=new ResizeObserver(measure);
  observer.observe(element);
  return ()=>observer.disconnect();
 },[]);
 return {workspace,wide};
}

/** Use a link for routed details and a button for in-place editing. */
export function WorkspaceItem({selected,...props}:(LinkProps|ButtonHTMLAttributes<HTMLButtonElement>)&{selected:boolean}){
 const current=selected?'page':undefined;
 return 'to' in props
  ? <Link {...props} className="sr-workspace-item" aria-current={current}/>
  : <button {...props} type="button" className="sr-workspace-item" aria-current={current}/>;
}
