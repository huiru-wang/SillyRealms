import {useCallback,useId,useLayoutEffect,useRef,useState,type CSSProperties} from 'react';
import {useTranslation} from 'react-i18next';
import {Check,ChevronRight,RotateCcw} from 'lucide-react';
import {Range} from '../components/ui/Range';
import {useAnchoredPopover} from '../components/ui/use-anchored-popover';
import type {ThinkingLevel} from '../features/models/types';
import styles from '../features/sessions/Sessions.module.css';

export type ModelChoice={id:string;name:string;providerId:string;modelId:string};
type Props={
  choices:ModelChoice[]; selected:string|null; name:string; levels:readonly ThinkingLevel[];
  level:ThinkingLevel|null; disabled:boolean; saving:boolean; loadingLevels:boolean; retry?:()=>void;
  onEditDepth:(editing:boolean)=>void;
  onSelect:(id:string)=>Promise<boolean>; onDepth:(level:ThinkingLevel|null)=>Promise<boolean>;
};

export function ComposerThinkingPopover({choices,selected,name,levels,level,disabled,saving,loadingLevels,retry,onSelect,onDepth,onEditDepth}:Props) {
  const {t}=useTranslation();
  const [view,setView]=useState<'depth'|'models'|null>(null);
  const trigger=useRef<HTMLButtonElement>(null),panel=useRef<HTMLDivElement>(null);
  const popupId=useId();
  const adjustable=levels.length>1;
  // A retired level must still be resettable if a provider changes its capabilities.
  const showDepth=adjustable || level!==null;
  const page=view==='depth'&&retry&&!showDepth?'models':view;
  const close=useCallback(()=>setView(null),[]);
  useAnchoredPopover(page!==null,close,trigger,panel,'end',256,true);
  useLayoutEffect(()=>{
    if(!page) return;
    const selector=page==='depth'?'input[type="range"]':'[aria-current="true"]';
    const first=panel.current?.querySelector<HTMLElement>(selector) ?? panel.current?.querySelector<HTMLElement>('button:enabled');
    (first??panel.current)?.focus({preventScroll:true});
  },[page,selected]);
  useLayoutEffect(()=>{if(disabled)close();},[disabled,close]);
  useLayoutEffect(()=>{
    if(page==='depth'&&!saving&&document.activeElement===document.body)
      panel.current?.querySelector<HTMLInputElement>('input[type="range"]')?.focus({preventScroll:true});
  },[page,saving]);
  useLayoutEffect(()=>{
    if(view==='depth'&&!showDepth&&!loadingLevels&&!retry){
      close();
      trigger.current?.focus({preventScroll:true});
    }
  },[view,showDepth,loadingLevels,retry,close]);
  const levelName=(v:ThinkingLevel|null)=>t('sessions:thinking.'+(v??'default'));
  const duplicateNames=new Set<string>(),seen=new Set<string>();
  for(const item of choices){if(seen.has(item.name))duplicateNames.add(item.name);seen.add(item.name);}
  function closeAndFocus(){close();trigger.current?.focus({preventScroll:true});}
  return <>
    <button ref={trigger} className={styles.modelChip} type="button" disabled={disabled||saving} title={name}
      aria-haspopup="dialog" aria-controls={page?popupId:undefined} aria-expanded={!!page}
      aria-label={[t('sessions:apiModel'),name,showDepth?levelName(level):''].filter(Boolean).join(' · ')}
      onClick={()=>page?close():setView(showDepth?'depth':'models')}>
      <span>{name}</span>{showDepth&&<small>{levelName(level)}</small>}
    </button>
    {page&&<div id={popupId} ref={panel} popover="manual" role="dialog" tabIndex={-1} className={styles.modelPopover+' sr-flyout'}
      aria-label={t(page==='depth'?'sessions:thinking.depth':'sessions:chooseModel')}
      onKeyDown={e=>{
        if(e.key==='Escape'){e.preventDefault();e.stopPropagation();if(page==='models'&&showDepth)setView('depth');else closeAndFocus();}
      }}>
      {page==='depth'?<DepthPanel key={selected} name={name} levels={levels} level={level} saving={saving}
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

function DepthPanel({name,levels,level,saving,onDepth,onModels,onEditDepth}: Pick<Props,'name'|'levels'|'level'|'saving'|'onDepth'|'onEditDepth'>&{onModels:()=>void}) {
  const {t}=useTranslation();
  const [preview,setPreview]=useState<number|null>(null);
  useLayoutEffect(()=>()=>onEditDepth(false),[onEditDepth]);
  const stops=[null,...levels],savedIndex=stops.indexOf(level);
  const index=preview??Math.max(0,savedIndex);
  const label=t('sessions:thinking.'+((preview===null?level:stops[index])??'default'));
  const commit=async(input:HTMLInputElement)=>{
    const next=stops[Number(input.value)]??null;
    onEditDepth(false);
    if(next!==level) await onDepth(next);
    setPreview(null);
  };
  return <div className={styles.depthPanel}>
    <div className={styles.depthHeading}>
      <button data-model-link type="button" className={styles.depthModel} disabled={saving} onClick={onModels} title={name}>
        <span>{name}</span><ChevronRight size={14} aria-hidden="true"/>
      </button>
      <button type="button" className={styles.depthReset} aria-label={t('sessions:thinking.resetDepth')} title={t('sessions:thinking.resetDepth')}
        disabled={level===null||saving} onClick={()=>void onDepth(null)}><RotateCcw size={16}/></button>
    </div>
    <div className={styles.depthAdjustment}>
      {levels.length>1&&<div className={styles.depthTrack} style={{'--fill':index/(stops.length-1)*100+'%'} as CSSProperties}>
        <div className={styles.depthTicks} aria-hidden="true">{stops.map(v=><i key={v??'default'}/>)}</div>
        <Range aria-label={t('sessions:thinking.depth')} aria-valuetext={label} min={0} max={stops.length-1} step={1}
          value={index} disabled={saving} onChange={e=>{setPreview(Number(e.currentTarget.value));onEditDepth(true);}}
          onPointerUp={e=>void commit(e.currentTarget)} onPointerCancel={()=>{setPreview(null);onEditDepth(false);}}
          onKeyUp={e=>{if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown'].includes(e.key))void commit(e.currentTarget);}}
          onBlur={e=>{if(preview!==null&&!saving)void commit(e.currentTarget);}}/>
      </div>}
      <span className={styles.depthValue} data-reserve={t('sessions:thinking.default')}>
        <span>{label}</span>
      </span>
    </div>
  </div>;
}
