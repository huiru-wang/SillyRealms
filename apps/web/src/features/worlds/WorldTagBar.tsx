import {useEffect,useRef,useState,type PointerEvent as ReactPointerEvent} from 'react';
import {useTranslation} from 'react-i18next';
import {Minus} from 'lucide-react';
import {Button} from '../../components/ui/Button';
import {useNotify} from '../../components/ui/Notifications';
import {ErrorNotice} from '../../app/ui';
import {useResource} from '../../data';
import {api} from '../../api';
import type {Tag} from './api/worlds';
import styles from './WorldLibraryPage.module.css';

type Gesture = {
  pointerId:number; name:string; x:number; y:number; active:boolean;
  timer?:number;
};

export function WorldTagBar({selected,onToggle,onDelete,revision}:{
  selected:string[]; onToggle:(name:string)=>void; onDelete:(name:string)=>void; revision:number;
}){
  const {t}=useTranslation('worlds');
  const tags=useResource<{items:Tag[]}>('v1/worlds/tags',revision);
  const names=(tags.value?.items??[]).map(tag=>tag.name);
  const visible=[...new Set([...names,...selected])];
  const [editing,setEditing]=useState(false),[busy,setBusy]=useState(false);
  const [target,setTarget]=useState<string>();
  const gesture=useRef<Gesture|null>(null),bar=useRef<HTMLDivElement>(null);
  const mounted=useRef(false),saving=useRef(false),suppressClick=useRef(false);
  const notify=useNotify();

  function clearGesture(){
    window.clearTimeout(gesture.current?.timer);
    gesture.current=null;
    setTarget(undefined);
  }
  function finishEditing(){
    clearGesture();
    setEditing(false);
  }
  useEffect(()=>{
    mounted.current=true;
    const element=bar.current;
    // A held finger can start dragging in the same gesture. Ordinary swipes scroll natively.
    function touchMove(event:TouchEvent){
      if(gesture.current?.active && event.cancelable)event.preventDefault();
    }
    element?.addEventListener('touchmove',touchMove,{passive:false});
    return ()=>{
      mounted.current=false;
      window.clearTimeout(gesture.current?.timer);
      gesture.current=null;
      element?.removeEventListener('touchmove',touchMove);
    };
  },[]);

  async function change(name:string, destination?:string){
    if(saving.current)return;
    saving.current=true;
    setBusy(true);
    try{
      const action=destination===undefined?'delete':'move';
      const body=destination===undefined?{name}:{name,target:destination,after:names.indexOf(name)<names.indexOf(destination)};
      const result=await api<{items:Tag[]}>('v1/worlds/tags/'+action,{method:'POST',body:JSON.stringify(body)});
      if(!mounted.current)return;
      tags.replace(result);
      if(action==='delete')onDelete(name);
      if(!result.items.length)setEditing(false);
    }catch(error){
      if(mounted.current){notify({error});tags.reload();}
    }finally{
      saving.current=false;
      if(mounted.current)setBusy(false);
    }
  }
  function begin(event:ReactPointerEvent<HTMLButtonElement>,name:string){
    if(!event.isPrimary || event.button!==0 || saving.current)return;
    clearGesture();
    suppressClick.current=false;
    const press:Gesture={pointerId:event.pointerId,name,x:event.clientX,y:event.clientY,active:editing};
    gesture.current=press;
    event.currentTarget.setPointerCapture(event.pointerId);
    if(!editing)press.timer=window.setTimeout(()=>{
      press.active=true;
      suppressClick.current=true;
      setEditing(true);
    },450);
  }
  function targetAt(event:ReactPointerEvent<HTMLButtonElement>,press:Gesture){
    if(Math.hypot(event.clientX-press.x,event.clientY-press.y)<7)return;
    const item=document.elementFromPoint(event.clientX,event.clientY)?.closest<HTMLElement>('[data-library-tag]');
    if(item && bar.current?.contains(item) && item.dataset.libraryTag!==press.name)return item.dataset.libraryTag;
  }
  function track(event:ReactPointerEvent<HTMLButtonElement>){
    const press=gesture.current;
    if(!press || press.pointerId!==event.pointerId)return;
    if(Math.hypot(event.clientX-press.x,event.clientY-press.y)<7){setTarget(undefined);return;}
    suppressClick.current=true;
    if(!press.active){clearGesture();return;}
    const strip=bar.current!;
    const bounds=strip.getBoundingClientRect();
    if(event.clientX>=bounds.left && event.clientX<=bounds.right && event.clientY>=bounds.top && event.clientY<=bounds.bottom){
      if(strip.scrollWidth>strip.clientWidth){
        if(event.clientX<bounds.left+24)strip.scrollLeft-=16;
        if(event.clientX>bounds.right-24)strip.scrollLeft+=16;
      }
      if(strip.scrollHeight>strip.clientHeight){
        if(event.clientY<bounds.top+24)strip.scrollTop-=16;
        if(event.clientY>bounds.bottom-24)strip.scrollTop+=16;
      }
    }
    setTarget(targetAt(event,press));
  }
  function release(event:ReactPointerEvent<HTMLButtonElement>){
    const press=gesture.current;
    if(!press || press.pointerId!==event.pointerId)return;
    const destination=press.active?targetAt(event,press):undefined;
    if(destination)void change(press.name,destination);
    clearGesture();
  }

  return <nav className={styles.tagBar} aria-label={t('worldTags')} onKeyDown={event=>{
    if(event.key==='Escape')finishEditing();
  }}>
    <div className={styles.categories} ref={bar} data-editing={editing||undefined}>
      {visible.map(name=><span className={styles.tagItem} data-library-tag={name} data-target={target===name||undefined} key={name}>
        <Button className={styles.tagChip} size="compact" aria-pressed={selected.includes(name)}
          title={t('tagEditHint',{name})} aria-keyshortcuts="F2" aria-disabled={busy||undefined}
          onClick={event=>{if(!busy && !editing && (!event.detail || !suppressClick.current))onToggle(name);}}
          onPointerDown={event=>begin(event,name)} onPointerMove={track} onPointerUp={release}
          onPointerCancel={clearGesture} onLostPointerCapture={clearGesture}
          onContextMenu={event=>{event.preventDefault();setEditing(true);}}
          onKeyDown={event=>{
            if(event.key==='F2'){event.preventDefault();setEditing(true);return;}
            if(!editing)return;
            const offset=['ArrowUp','ArrowLeft'].includes(event.key)?-1:['ArrowDown','ArrowRight'].includes(event.key)?1:0;
            if(offset){
              event.preventDefault();
              const adjacent=names[names.indexOf(name)+offset];
              if(adjacent)void change(name,adjacent);
            }
          }}>{name}</Button>
        {editing&&<button type="button" className={styles.tagRemove} disabled={busy}
          aria-label={t('deleteWorldTag',{name})} onClick={()=>void change(name)}>
          <Minus size={14} strokeWidth={3} aria-hidden="true"/>
        </button>}
      </span>)}
    </div>
    {editing&&<Button size="compact" variant="text" onClick={finishEditing}>{t('finishEditingTags')}</Button>}
    {tags.error&&<ErrorNotice message={tags.error} onRetry={tags.reload}/>}
  </nav>;
}
