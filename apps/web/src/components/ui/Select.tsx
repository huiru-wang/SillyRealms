import {useTranslation} from 'react-i18next';
import {i18n} from '../../i18n/instance.ts';
import {Children,isValidElement,useId,useEffect,useLayoutEffect,useMemo,useRef,useState,type ReactNode,type SelectHTMLAttributes,type KeyboardEvent} from 'react';
import {Check,ChevronDown,X} from 'lucide-react';
import {IconButton} from './Button';
import {Input} from './Field';
import {menuPlacement} from './menu-placement';
import {matchingOptionIndices} from './select-options';
import styles from './Select.module.css';

type Props=Omit<SelectHTMLAttributes<HTMLSelectElement>,'multiple'|'size'|'defaultValue'> & {value:string|number;'aria-label':string;searchable?:boolean;clearLabel?:string};
const text=(node:ReactNode):string=>Children.toArray(node).map(child=>isValidElement<{children?:ReactNode}>(child)?text(child.props.children):String(child)).join('');

/** Themed picker with optional catalog search. The native control retains form/change semantics only. */
export function Select({children,value,disabled,searchable=false,clearLabel,id:providedId,className,'aria-label':label,'aria-labelledby':labelledBy,'aria-describedby':description,...props}:Props){
  useTranslation();
 const generated=useId(),id=providedId??generated;
 const wrapper=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),native=useRef<HTMLSelectElement>(null),menu=useRef<HTMLDivElement>(null);
 const [open,setOpen]=useState(false),[active,setActive]=useState(-1);
 const [keyboard,setKeyboard]=useState(false);
 const input=useRef<HTMLInputElement>(null);
 const [query,setQuery]=useState('');
 const search=useRef({text:'',time:0});
 const options=useMemo(()=>Children.toArray(children).flatMap(child=>{
  if(!isValidElement<{value?:string|number;disabled?:boolean;children?:ReactNode;'data-swatch'?:string;'data-swatches'?:readonly (string|undefined)[]}>(child)||child.type!=='option')return [];
  const label=text(child.props.children);
  const swatches=(child.props['data-swatches']??[child.props['data-swatch']]).filter((color):color is string=>!!color);
  return [{value:String(child.props.value??label),label,swatches,disabled:!!child.props.disabled}];
 }),[children]);
 const selected=options.findIndex(option=>option.value===String(value));
 const emptyOption=clearLabel ? options.findIndex(option=>option.value===''&&!option.disabled) : -1;
 const canClear=emptyOption>=0&&String(value)!=='';
 const expanded=open&&!disabled;
 const filter=expanded?query:'';
 const visible=useMemo(()=>matchingOptionIndices(options,filter),[options,filter]);
 const available=visible.filter(index=>!options[index].disabled);
 const highlighted=available.includes(active)?active:available[0]??-1;
 const activeId=expanded&&keyboard&&highlighted>=0?id+'-option-'+highlighted:undefined;
 useEffect(()=>{if(disabled)setOpen(false);},[disabled]);
 function show(index=selected,initialQuery='',fromKeyboard=true){
  if(disabled)return;
  setKeyboard(fromKeyboard);setQuery(initialQuery);setActive(index);setOpen(true);
 }
 function dismiss(){
  setOpen(false);trigger.current?.focus({preventScroll:true});
 }
 function choose(index:number){
  const option=options[index];if(!option||option.disabled||disabled)return;
  dismiss();
  if(native.current&&option.value!==String(value)){
   native.current.value=option.value;
   native.current.dispatchEvent(new Event('change',{bubbles:true}));
  }
 }
 function key(event:KeyboardEvent<HTMLButtonElement|HTMLInputElement>){
  const editing=event.currentTarget===input.current;
  if(event.isDefaultPrevented()||event.nativeEvent.isComposing)return;
  if(event.key==='Escape'&&expanded){event.preventDefault();event.stopPropagation();dismiss();return;}
  if(event.key==='Tab'){if(editing)dismiss();else setOpen(false);return;}
  if(event.key==='Enter'||(!editing&&event.key===' ')){event.preventDefault();expanded?choose(highlighted):show();return;}
  if(editing&&(event.key==='Home'||event.key==='End'))return;
  if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){
   event.preventDefault();setKeyboard(true);
   if(event.key==='Home'){show(available[0]);return;}if(event.key==='End'){show(available.at(-1));return;}
   if(!expanded){show(selected<0&&event.key==='ArrowUp'?available.at(-1):selected);return;}
   const position=available.indexOf(keyboard?highlighted:active);
   const next=event.key==='ArrowDown'?Math.min(position+1,available.length-1):position<0?available.length-1:Math.max(0,position-1);
   setActive(available[next]??-1);return;
  }
  if(editing)return;
  if(event.key.length===1&&!event.ctrlKey&&!event.metaKey&&!event.altKey){
   event.preventDefault();
   if(searchable){show(-1,event.key);return;}
   const now=Date.now(),letter=event.key.toLocaleLowerCase();
   const prefix=now-search.current.time<700?search.current.text+letter:letter;
   search.current={text:prefix,time:now};
   const query=[...prefix].every(char=>char===letter)?letter:prefix;
   const start=query.length===1?(expanded?active:selected)+1:Math.max(0,active);
   const ordered=[...options.keys()].slice(start).concat([...options.keys()].slice(0,start));
   const match=ordered.find(index=>!options[index].disabled&&options[index].label.toLocaleLowerCase().startsWith(query));
   if(match!==undefined)show(match);
  }
 }
 useLayoutEffect(()=>{
  const panel=menu.current,button=trigger.current;if(!expanded||!panel||!button)return;
  function place(){
   if(!panel||!button)return;
   const rect=button.getBoundingClientRect(),viewport=window.visualViewport;
   const x=viewport?.offsetLeft??0,y=viewport?.offsetTop??0,w=viewport?.width??innerWidth,h=viewport?.height??innerHeight;
   const width=Math.min(Math.max(168,rect.width),w-20);
   panel.style.width=width+'px';
   const list=panel.querySelector('[role="listbox"]');
   const contentHeight=panel.scrollHeight+(list?list.scrollHeight-list.clientHeight:0);
   const limit=Math.min(320,h*.6),bounds={top:y,bottom:y+h};
   const placement=menuPlacement(rect,bounds,bounds,Math.min(limit,contentHeight));
   if(!placement){setOpen(false);return;}
   panel.style.maxHeight=Math.min(limit,placement.maxHeight)+'px';
   panel.style.left=Math.max(x+10,Math.min(rect.left,x+w-width-10))+'px';
   panel.style.top=(placement.above?rect.top-4-panel.offsetHeight:rect.bottom+4)+'px';
  }
  panel.showPopover();place();
  panel.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({block:'nearest'});
  input.current?.focus({preventScroll:true});
  const outside=(event:PointerEvent)=>{if(!wrapper.current?.contains(event.target as Node))setOpen(false);};
  const scroll=(event:Event)=>{if(!panel.contains(event.target as Node))place();};
  const observer=new ResizeObserver(place);observer.observe(button);observer.observe(panel);
  document.addEventListener('pointerdown',outside,true);window.addEventListener('resize',place);window.addEventListener('scroll',scroll,true);
  window.visualViewport?.addEventListener('resize',place);window.visualViewport?.addEventListener('scroll',place);
  return()=>{observer.disconnect();document.removeEventListener('pointerdown',outside,true);window.removeEventListener('resize',place);window.removeEventListener('scroll',scroll,true);window.visualViewport?.removeEventListener('resize',place);window.visualViewport?.removeEventListener('scroll',place);if(panel.matches(':popover-open'))panel.hidePopover();};
 },[expanded]);
 useLayoutEffect(()=>{if(expanded&&keyboard)menu.current?.querySelector<HTMLElement>('[data-active="true"]')?.scrollIntoView({block:'nearest'});},[expanded,keyboard,highlighted,query]);
 return <div ref={wrapper} className={[styles.root,className].filter(Boolean).join(' ')} data-select-root onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))setOpen(false);}}>
  <button ref={trigger} id={id} type="button" role={searchable?undefined:"combobox"} aria-label={label} aria-labelledby={labelledBy} aria-describedby={description} aria-required={props.required} aria-invalid={props['aria-invalid']} aria-expanded={expanded} aria-controls={expanded?id+'-list':undefined} aria-haspopup="listbox" aria-activedescendant={searchable?undefined:activeId} disabled={disabled}
   className={styles.trigger} data-clearable={canClear||undefined} onClick={event=>expanded?setOpen(false):show(selected,'',event.detail===0)} onKeyDown={key}>
   <span className={styles.value} data-placeholder={selected<0||options[selected]?.value===''}>{options[selected]?.label??i18n.t("common:select")}</span><ChevronDown size={16} className={styles.arrow} aria-hidden="true"/>
  </button>
  {canClear&&<IconButton className={styles.clear} size="compact" inset disabled={disabled} aria-label={clearLabel!}
   onClick={event=>{event.preventDefault();choose(emptyOption);}}><X size={16} aria-hidden="true"/></IconButton>}
  <select {...props} ref={native} id={id+'-native'} value={value} disabled={disabled} aria-hidden="true" tabIndex={-1} hidden style={{display:'none'}}>{children}</select>
  {expanded&&<div ref={menu} popover="manual" className={styles.menu+' sr-flyout'} data-searchable={searchable||undefined} data-keyboard={keyboard}
   onPointerMove={event=>{if(event.pointerType!=='touch')setKeyboard(false);}}>
   {searchable&&<Input ref={input} role="combobox" aria-label={label} aria-labelledby={labelledBy} aria-autocomplete="list" aria-expanded={expanded} aria-controls={id+'-list'} aria-activedescendant={activeId}
    autoComplete="off" placeholder={i18n.t('common:searchNameOrId')} value={query} onChange={event=>{setKeyboard(true);setQuery(event.target.value);setActive(-1);}} onKeyDown={key}/>}
   <div id={id+'-list'} role="listbox" aria-label={label} aria-labelledby={labelledBy} className={styles.list} onPointerLeave={()=>{if(!keyboard)setActive(selected);}} onMouseDown={event=>event.preventDefault()} onClick={event=>{event.preventDefault();event.stopPropagation();}}>
    {visible.map(index=>{
     const option=options[index];
     return <div key={option.value} id={id+'-option-'+index} role="option" aria-selected={index===selected} aria-disabled={option.disabled||undefined} data-active={keyboard&&index===highlighted} className={styles.option}
      onPointerMove={event=>{if(event.pointerType!=='touch'&&!option.disabled)setActive(index);}} onClick={()=>choose(index)}>
       <span className={styles.optionLabel}>{option.label}</span>
       {index===selected&&<Check size={14} aria-hidden="true"/>}
       {option.swatches.length>0&&<span aria-hidden="true" className={styles.swatches}>
        {option.swatches.map((color,slot)=><span key={slot} className={styles.swatch} style={{backgroundColor:color}}/>)}
       </span>}
      </div>;
    })}
   </div>
   {!visible.length&&<div className={styles.empty} role="status">{i18n.t(filter.trim()?'common:noMatches':'common:noOptions')}</div>}
  </div>}
 </div>;
}
