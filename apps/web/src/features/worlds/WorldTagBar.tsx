import {useEffect,useRef,useState,type PointerEvent as ReactPointerEvent} from 'react';
import {useTranslation} from 'react-i18next';
import {X} from 'lucide-react';
import {liftWorldTag} from './world-tag-drag';
import {Button} from '../../components/ui/Button';
import {useNotify} from '../../components/ui/Notifications';
import {ErrorNotice} from '../../app/ui';
import {useResource} from '../../data';
import {api} from '../../api';
import type {Tag} from './api/worlds';
import styles from './WorldLibraryPage.module.css';

type Gesture = {
  pointerId:number; name:string; x:number; y:number; active:boolean;
  timer?:number; drag?:ReturnType<typeof liftWorldTag>;
};

type TagChange = {action:'delete'} | {action:'rename'; newName:string} | {action:'move'; target:string; after:boolean};

export function WorldTagBar({selected,onToggle,onTagChanged,revision}:{
  selected:string[]; onToggle:(name:string)=>void; onTagChanged:(name:string,newName?:string)=>void; revision:number;
}){
  const {t}=useTranslation('worlds');
  const tags=useResource<{items:Tag[]}>('v1/worlds/tags',revision);
  const names=(tags.value?.items??[]).map(tag=>tag.name);
  const visible=[...new Set([...names,...selected])];
  const [editing,setEditing]=useState(false),[busy,setBusy]=useState(false);
  const [renaming,setRenaming]=useState<string|null>(null);
  const editor=useRef<HTMLInputElement>(null);
  const lastTap=useRef<{name:string;time:number}|null>(null);
  const landing=useRef<ReturnType<typeof liftWorldTag>|null>(null);
  const gesture=useRef<Gesture|null>(null),bar=useRef<HTMLDivElement>(null);
  const mounted=useRef(false),saving=useRef(false),suppressClick=useRef(false);
  const notify=useNotify();

  function clearGesture(){
    window.clearTimeout(gesture.current?.timer);
    gesture.current?.drag?.cancel();
    gesture.current=null;
  }
  function finishEditing(){
    clearGesture();
    lastTap.current=null;
    setRenaming(null);
    setEditing(false);
  }
  useEffect(()=>{
    if(!editing)return;
    function outside(event:PointerEvent){
      if(bar.current && !event.composedPath().includes(bar.current)){
        // Save while the editor is still mounted, including a click that navigates away.
        editor.current?.blur();
        finishEditing();
      }
    }
    document.addEventListener('pointerdown',outside,true);
    return ()=>document.removeEventListener('pointerdown',outside,true);
  },[editing]);
  useEffect(()=>{
    mounted.current=true;
    const element=bar.current;
    // A held finger can start dragging in the same gesture. Ordinary swipes scroll natively.
    function touchMove(event:TouchEvent){
      if(gesture.current?.active && event.cancelable)event.preventDefault();
    }
    window.addEventListener('blur',clearGesture);
    element?.addEventListener('touchmove',touchMove,{passive:false});
    return ()=>{
      mounted.current=false;
      window.removeEventListener('blur',clearGesture);
      clearGesture();
      landing.current?.cancel();
      element?.removeEventListener('touchmove',touchMove);
    };
  },[]);

  async function change(name:string, mutation:TagChange){
    if(saving.current)return;
    saving.current=true;
    setBusy(true);
    try{
      const {action,...fields}=mutation;
      const body={name,...fields};
      if(mutation.action==='move' && tags.value){
        const {target,after}=mutation;
        const items=tags.value.items.filter(tag=>tag.name!==name);
        const moved=tags.value.items.find(tag=>tag.name===name), index=items.findIndex(tag=>tag.name===target);
        if(moved && index>=0){
          items.splice(index+Number(after),0,moved);
          tags.replace({items});
        }
      }
      const result=await api<{items:Tag[]}>('v1/worlds/tags/'+action,{method:'POST',body:JSON.stringify(body)});
      if(!mounted.current)return;
      tags.replace(result);
      if(mutation.action==='delete')onTagChanged(name);
      if(mutation.action==='rename')onTagChanged(name,mutation.newName);
      if(!result.items.length)setEditing(false);
    }catch(error){
      if(mounted.current){notify({error});tags.reload();}
    }finally{
      saving.current=false;
      if(mounted.current)setBusy(false);
    }
  }
  function startRename(name:string){
    if(!editing || saving.current || !names.includes(name))return;
    clearGesture();
    lastTap.current=null;
    setRenaming(name);
  }
  function saveName(name:string,text:string){
    setRenaming(null);
    const newName=text.trim();
    if(!newName){notify({key:'worlds:emptyTagName'});return;}
    if(newName!==name)void change(name,{action:'rename',newName});
  }
  function begin(event:ReactPointerEvent<HTMLButtonElement>,name:string){
    if(!event.isPrimary || event.button!==0 || saving.current)return;
    clearGesture();
    landing.current?.cancel();
    landing.current=null;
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
  function track(event:ReactPointerEvent<HTMLButtonElement>){
    const press=gesture.current;
    if(!press || press.pointerId!==event.pointerId)return;
    if(!press.drag && Math.hypot(event.clientX-press.x,event.clientY-press.y)<7)return;
    suppressClick.current=true;
    if(!press.active || !names.includes(press.name)){clearGesture();return;}
    const source=event.currentTarget.closest<HTMLElement>('[data-library-tag]')!;
    press.drag??=liftWorldTag(bar.current!,source,names,press.x,press.y);
    press.drag.move(event.clientX,event.clientY);
  }
  function release(event:ReactPointerEvent<HTMLButtonElement>){
    const press=gesture.current;
    if(!press || press.pointerId!==event.pointerId)return;
    window.clearTimeout(press.timer);
    gesture.current=null;
    if(press.drag){
      lastTap.current=null;
      landing.current=press.drag;
      press.drag.drop(event.clientX,event.clientY,(target,after)=>void change(press.name,{action:'move',target,after}));
    }else if(editing && event.pointerType==='touch' && !suppressClick.current){
      const previous=lastTap.current;
      if(previous?.name===press.name && event.timeStamp-previous.time<350)startRename(press.name);
      else lastTap.current={name:press.name,time:event.timeStamp};
    }
  }

  return <nav className={styles.tagBar} aria-label={t('worldTags')} onKeyDown={event=>{
    if(event.key==='Escape' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode!==229)finishEditing();
  }}>
    <div className={styles.categories} ref={bar} data-editing={editing||undefined}>
      {visible.map(name=><span className={styles.tagItem} data-library-tag={name} data-selected={selected.includes(name)||undefined} key={name}>
        {renaming===name ? <input ref={editor} className={styles.tagNameInput} autoFocus defaultValue={name}
          aria-label={t('renameTag',{name})} onFocus={event=>event.currentTarget.select()}
          onBlur={event=>saveName(name,event.currentTarget.value)}
          onKeyDown={event=>{
            if(event.nativeEvent.isComposing || event.nativeEvent.keyCode===229)return;
            if(event.key==='Enter'){event.preventDefault();event.currentTarget.blur();}
            if(event.key==='Escape'){
              event.stopPropagation();
              event.currentTarget.value=name;
              event.currentTarget.blur();
            }
          }}/> : <Button className={styles.tagChip} size="compact" aria-pressed={selected.includes(name)}
          title={t('tagEditHint',{name})} aria-keyshortcuts="F2" aria-disabled={busy||undefined}
          onClick={event=>{if(!busy && !editing && (!event.detail || !suppressClick.current))onToggle(name);}}
          onDoubleClick={()=>{if(!suppressClick.current)startRename(name);}}
          onPointerDown={event=>begin(event,name)} onPointerMove={track} onPointerUp={release}
          onPointerCancel={clearGesture} onLostPointerCapture={clearGesture}
          onContextMenu={event=>{event.preventDefault();setEditing(true);}}
          onKeyDown={event=>{
            if(event.key==='F2'){event.preventDefault();setEditing(true);return;}
            if(!editing)return;
            if(event.key==='Enter'){event.preventDefault();startRename(name);return;}
            const offset=['ArrowUp','ArrowLeft'].includes(event.key)?-1:['ArrowDown','ArrowRight'].includes(event.key)?1:0;
            if(offset){
              event.preventDefault();
              const adjacent=names[names.indexOf(name)+offset];
              if(adjacent && names.includes(name))void change(name,{action:'move',target:adjacent,after:offset>0});
            }
          }}>{name}</Button>}
        {editing&&renaming!==name&&<button type="button" className={styles.tagRemove} disabled={busy}
          aria-label={t('deleteWorldTag',{name})} onClick={()=>void change(name,{action:'delete'})}>
          <X size={13} strokeWidth={1.8} aria-hidden="true"/>
        </button>}
      </span>)}
    </div>
    {tags.error&&<ErrorNotice message={tags.error} onRetry={tags.reload}/>}
  </nav>;
}
