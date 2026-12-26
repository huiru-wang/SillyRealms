import {useCallback,useId,useLayoutEffect,useRef,useState,type CSSProperties} from 'react';
import {useTranslation} from 'react-i18next';
import {Box,Check,ChevronRight} from 'lucide-react';
import {Range} from '../../ui/components/ui/Range.js';
import {usePresence} from '../../ui/components/ui/usePresence.js';
import {useAnchoredPopover} from '../../ui/components/ui/use-anchored-popover.js';
import type {ThinkingLevel} from '../client/model-types.js';
import styles from '../../ui/styles/Sessions.module.css';

export type ModelChoice={id:string;name:string;providerId:string;modelId:string};
type Props={
  choices:ModelChoice[]; selected:string|null; name:string; levels:readonly ThinkingLevel[];
  level:ThinkingLevel|null; disabled:boolean; saving:boolean; loadingLevels:boolean; retry?:(()=>void)|undefined;
  onEditDepth:(editing:boolean)=>void;
  onSelect:(id:string)=>Promise<boolean>; onDepth:(level:ThinkingLevel)=>Promise<boolean>;
};

export function ComposerThinkingPopover({choices,selected,name,levels,level,disabled,saving,loadingLevels,retry,onSelect,onDepth,onEditDepth}:Props) {
  const {t}=useTranslation();
  const [view,setView]=useState<'depth'|'models'|null>(null);
  const trigger=useRef<HTMLButtonElement>(null),panel=useRef<HTMLDivElement>(null);
  const popupId=useId();
  const showDepth=levels.length>1;
  const page=view==='depth'&&!showDepth?'models':view;
  const close=useCallback(()=>setView(null),[]);
  const visible=usePresence(panel,page);
  useAnchoredPopover(page!==null,close,trigger,panel,'end',256,true);
  useLayoutEffect(()=>{if(disabled)close();},[disabled,close]);
  useLayoutEffect(()=>{
    if(view==='depth'&&!showDepth&&!loadingLevels&&!retry){
      close();
    }
  },[view,showDepth,loadingLevels,retry,close]);
  // The runtime uses the first supported level until a depth is selected.
  const currentLevel=level??levels[0];
  const levelName=showDepth?t('sessions:thinking.'+currentLevel):'';
  const duplicateNames=new Set<string>(),seen=new Set<string>();
  for(const item of choices){if(seen.has(item.name))duplicateNames.add(item.name);seen.add(item.name);}
  // Keep the distinguishing model suffix visible in the available space.
  const suffix = name.match(/(?:^|[ ._-])[^ ._-]{1,6}$/u)?.[0] ?? Array.from(name).slice(-4).join('');
  useLayoutEffect(()=>{
    if(!page)return;
    function escape(e:KeyboardEvent){
      if(e.key!=='Escape'||e.defaultPrevented||e.isComposing)return;
      e.preventDefault();
      if(page==='models'&&showDepth)setView('depth');else close();
    }
    document.addEventListener('keydown',escape);
    return ()=>document.removeEventListener('keydown',escape);
  },[page,showDepth,close]);
  return <>
    <button data-connection={selected??''} ref={trigger} className={styles.modelChip} type="button" disabled={disabled||saving} title={name}
      aria-haspopup="dialog" aria-controls={page?popupId:undefined} aria-expanded={!!page}
      aria-label={[t('sessions:apiModel'),name,levelName].filter(Boolean).join(' · ')}
      onClick={()=>page?close():setView(showDepth?'depth':'models')}>
      <Box className={styles.modelIcon} size={16} aria-hidden="true"/><span className={styles.modelName}><span>{name.slice(0,-suffix.length)}</span><span>{suffix}</span></span>{showDepth&&<small>{levelName}</small>}
    </button>
    {visible&&<div aria-hidden={!page} inert={!page} id={popupId} ref={panel} popover="manual" role="dialog" className={styles.modelPopover+' sr-flyout'}
      aria-label={t(visible==='depth'?'sessions:thinking.depth':'sessions:chooseModel')}>
      {visible==='depth'?<DepthPanel key={selected} name={name} levels={levels} level={currentLevel!} saving={saving}
        onDepth={onDepth} onEditDepth={onEditDepth} onModels={()=>setView('models')}/>:
      <>
        <div className={styles.modelListTitle}>{t('sessions:chooseModel')}</div>
        {choices.map(item=><button key={item.id} type="button" className={styles.modelOption} title={item.name}
          aria-current={item.id===selected} disabled={saving} onClick={async()=>{
            if(item.id!==selected&&!await onSelect(item.id))return;
            setView(current=>current==='models'?'depth':current);
          }}>
          <span>{item.name}{duplicateNames.has(item.name)&&<small>{item.providerId} / {item.modelId} · {item.id}</small>}</span>
          {item.id===selected&&<Check size={16} aria-hidden="true"/>}
        </button>)}
        {retry&&<button type="button" className={styles.modelOption} onClick={retry}>{t('common:retry')}</button>}
      </>}
    </div>}
  </>;
}

function DepthPanel({name,levels,level,saving,onDepth,onModels,onEditDepth}: Pick<Props,'name'|'levels'|'saving'|'onDepth'|'onEditDepth'>&{level:ThinkingLevel;onModels:()=>void}) {
  const {t}=useTranslation();
  const [preview,setPreview]=useState<number|null>(null);
  useLayoutEffect(()=>()=>onEditDepth(false),[onEditDepth]);
  const index=preview??Math.max(0,levels.indexOf(level));
  const label=t('sessions:thinking.'+(preview===null?level:levels[index]));
  const commit=async(input:HTMLInputElement)=>{
    const next=levels[Number(input.value)];
    onEditDepth(false);
    if(next && next!==level) await onDepth(next);
    setPreview(null);
  };
  return <div className={styles.depthPanel}>
    <button data-model-link type="button" className={styles.depthModel} disabled={saving} onClick={onModels} title={name}>
      <span>{name}</span><ChevronRight size={14} aria-hidden="true"/>
    </button>
    <div className={styles.depthAdjustment}>
      <div className={styles.depthTrack} style={{'--fill':index/(levels.length-1)*100+'%'} as CSSProperties}>
        <div className={styles.depthTicks} aria-hidden="true">{levels.map(v=><i key={v}/>)}</div>
        <Range aria-label={t('sessions:thinking.depth')} aria-valuetext={label} min={0} max={levels.length-1} step={1}
          value={index} disabled={saving} onChange={e=>{setPreview(Number(e.currentTarget.value));onEditDepth(true);}}
          onPointerUp={e=>void commit(e.currentTarget)} onPointerCancel={()=>{setPreview(null);onEditDepth(false);}}
          onKeyUp={e=>{if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown'].includes(e.key))void commit(e.currentTarget);}}
          onBlur={e=>{if(preview!==null&&!saving)void commit(e.currentTarget);}}/>
      </div>
      <span className={styles.depthValue}>
        {levels.map(v=><span key={v} aria-hidden="true">{t('sessions:thinking.'+v)}</span>)}
        <span>{label}</span>
      </span>
    </div>
  </div>;
}
