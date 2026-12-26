import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {useRuleDrag} from './useRuleDrag.js';
import {layoutMotion} from '../../ui/components/ui/usePresence.js';
import {useTranslation} from 'react-i18next';
import {BookOpen,GripVertical,Puzzle} from 'lucide-react';
import {slots,keyOf,localize,orderedRules,applicable,ruleLimit,type BoundRule,type StageSlot} from '@sillyrealms/contracts/stage';
import type {Prepared,UIChange} from '@sillyrealms/contracts/session';
import type {Feedback} from '@sillyrealms/contracts/frame';
import {Button} from '../../ui/components/ui/Button.js';
import {Panel} from '../../ui/components/ui/Field.js';
import {Switch} from '../../ui/components/ui/Switch.js';
import type {useSessionPanel} from './SessionPanel.js';
import styles from './SessionPanel.module.css';

function SlotIcon({slot}:{slot:StageSlot}){
  const [x,y,width,height]=slotBounds[slot];
  return <svg width="22" height="16" viewBox="0 0 22 16" fill="none" aria-hidden="true" className={styles.slotIcon}>
    <rect x=".75" y=".75" width="20.5" height="14.5" rx="3" stroke="currentColor" strokeWidth="1.25"/>
    {(slot==='story.run.aside'||slot==='story.after'||slot==='floating')&&<path d="M4 4.5h11M4 7.5h7" stroke="currentColor" strokeLinecap="round"/>}
    {slot==='composer.button'&&<rect x="3.5" y="7.5" width="15" height="5" rx="1.5" stroke="currentColor"/>}
    <rect x={x} y={y} width={width} height={height} rx="1" fill="var(--accent)"/>
  </svg>;
}
const slotBounds:Record<StageSlot,[number,number,number,number]>={
  header:[3,3,16,4],
  'sidebar.left':[3,3,5,10],
  'sidebar.right':[14,3,5,10],
  'story.after':[3,10,16,3],
  'story.run.aside':[14,5,5,7],
  floating:[10,6,9,7],
  'composer.button':[4,8,5,4],
};

export type Management={
  busy:boolean;
  errors:Extract<Feedback,{type:'ui.instance.error'}>[];
  located:Extract<Feedback,{type:'ui.located'}>|undefined;
  locate:(key:string|null)=>void;
  retry:(id?:string)=>void;
};
type Props=Management&{view:Prepared;panel:ReturnType<typeof useSessionPanel>;write:(change:object)=>Promise<unknown>};
export function ComponentPanel({panel,view,write,busy,errors,located,locate,retry}:Props){
  const {t,i18n}=useTranslation('stage');
  const {ui,runtimeConfig}=view,{tab,highlightKey}=panel;
  const [pinned,pin]=useState(false);
  const [preview,setPreview]=useState<BoundRule[]>();
  const enabled=new Map(runtimeConfig.ui.components.map(row=>[keyOf(row),row.enabled]));
  const rows=preview??orderedRules(ui,runtimeConfig.ui.messageRules);
  const list=useRef<HTMLDivElement>(null);
  const positions=useRef(new Map<HTMLElement,number>());
  const order=JSON.stringify(rows.map(keyOf));
  const drag=useRuleDrag(panel.open&&tab==='rules'&&!busy&&rows.length>1,order,move);
  useLayoutEffect(()=>{
    const previous=positions.current;
    const next=new Map<HTMLElement,number>();
    list.current?.querySelectorAll<HTMLElement>('[data-rule]').forEach(row=>next.set(row,row.offsetTop));
    positions.current=next;
    if(!list.current||!previous.size||preview||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    const timing=layoutMotion(list.current);
    for(const [row,top] of next){
      const delta=(previous.get(row)??top)-top;
      if(delta)row.animate([{transform:'translateY('+delta+'px)'},{transform:'none'}],timing);
    }
  },[tab,order,preview]);
  const action=(ui:UIChange)=>write({ui});
  useEffect(()=>{if(!highlightKey)pin(false);},[highlightKey]);
  function move(from:number,to:number,pointer=false){
    if(busy||from<0||to<0||from>=rows.length||to>=rows.length||from===to)return;
    const visible=new Set(rows.map(keyOf)),next=[...rows];
    next.splice(to,0,...next.splice(from,1));
    let index=0;
    const order=runtimeConfig.ui.messageRules.map(row=>{
      const {providerId,id}=visible.has(keyOf(row))?next[index++]!:row;
      return {providerId,id};
    });
    if(pointer)setPreview(next);
    void action({op:'rules.order',order}).finally(()=>{if(pointer)setPreview(undefined);});
  }
  function issues(key:string,kind:'slot'|'rule'){
    return errors.filter(e=>e.target.kind===kind&&keyOf(e.target)===key).map(e=>
      <div role="alert" key={e.instance}>{t('ui.'+e.phase)} <Button disabled={busy} onClick={()=>retry(e.phase==='stale'?undefined:e.instance)}>{t('common.retry')}</Button></div>);
  }
  function ruleRow({rule,providerId,id,enabled}:BoundRule,index:number){
    const name=localize(rule.name,i18n.language),source=ui[providerId]!,target={providerId,id};
    return <div className={styles.row} key={keyOf(target)} tabIndex={0} data-rule={index}
      aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" aria-label={name} role="listitem"
      data-sortable={rows.length>1&&!busy} onPointerDown={drag}
      onKeyDown={e=>{if(e.altKey&&['ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();move(index,index+(e.key==='ArrowUp'?-1:1));}}}>
      <span className={styles.grip} data-rule-grip="" aria-hidden title={t('ui.reorder')}><GripVertical size={16}/></span>
      <div className={styles.name} title={localize(rule.description,i18n.language)}>{name}
        <small>{t('ui.'+source.kind)} · {source.name}</small>
        <small>{rule.roles.map(r=>t('ui.'+r)).join(' / ')} · {rule.replacement.type==='component'?t('ui.component'):rule.replacement.type==='html'?'HTML':'Markdown'}</small>
      </div>
      <Switch label={name} checked={enabled} disabled={busy} onChange={enabled=>void action({op:'rule.enabled',target,enabled})}/>
      {issues(keyOf(target),'rule')}
    </div>;
  }
  const reveal=(key:string|null)=>{if(!pinned)locate(key);};
  return <div key={tab} className={styles.list+' sr-tab-panel'} id={'panel-'+tab} role="tabpanel" aria-labelledby={'tab-'+tab}>
    {view.uiErrors.map(e=><div role="alert" key={e.providerId}>{e.providerId} · {t('ui.'+e.kind)} <Button disabled={busy} onClick={()=>retry()}>{t('common.retry')}</Button></div>)}
    {tab==='rules'?<>
      <p>{t('ui.order')}</p>
      {(['user','assistant'] as const).map(role=>{
        const count=applicable(rows,role).length;
        return count>ruleLimit&&<p role="alert" key={role}>{t('ui.'+role)} · {count} / {ruleLimit} · {t('matcher.rulesLimit')}</p>;
      })}
      <div className={styles.srOnly} aria-live="polite">{rows.map(({rule},i)=>(i+1)+' '+localize(rule.name,i18n.language)).join(', ')}</div>
      {rows.length?<div role="list" ref={list} className={styles.rules}>{rows.map(ruleRow)}</div>:<p>{t('ui.none')}</p>}
    </>:<>
      {!Object.values(ui).some(s=>s?.slots.length)&&<p>{t('ui.none')}</p>}
      {slots.map(slot=>{
        const heading='component-slot-'+slot;
        const items=Object.entries(ui).flatMap(([providerId,d])=>d?.slots.filter(s=>s.slot===slot).map(s=>{
          const target={providerId,id:s.id},key=keyOf(target),name=localize(s.name,i18n.language),checked=enabled.get(key);
          const active=highlightKey===key;
          if(checked===undefined)return null;
          const SourceIcon=d.kind==='world'?BookOpen:Puzzle;
          const sourceId='component-source-'+encodeURIComponent(key);
          return <div key={key} className={styles.component} data-active={active} onMouseEnter={()=>reveal(key)}
            onMouseLeave={()=>reveal(null)}>
            <button className={styles.name} onFocus={()=>reveal(key)} onBlur={()=>reveal(null)}
              onClick={()=>{pin(true);locate(key);}} aria-pressed={active}>{name}
              <small id={sourceId}><SourceIcon size={13} aria-hidden/>{t('ui.'+d.kind)} · {d.name}</small>
            </button>
            <Switch label={name} describedBy={sourceId} disabled={busy} checked={checked} onChange={enabled=>{
              if(active)locate(null);
              void action({op:'component.enabled',target,enabled});
            }}/>
            {active&&(located?.status==='closed'||located?.status==='narrow')&&keyOf(located.target)===key&&
              <small role="status">{t(located.status==='narrow'?'ui.asideNarrow':'ui.closed')}</small>}
            {issues(key,'slot')}
          </div>;
        })??[]).filter(Boolean);
        return items.length?<div key={slot} className={styles.slot}>
          <h3 id={heading}><SlotIcon slot={slot}/>{t('ui.'+slot.replaceAll('.','_'))}</h3>
          <Panel aria-labelledby={heading} className={styles.group}>{items}</Panel>
        </div>:null;
      })}
    </>}
  </div>;
}
