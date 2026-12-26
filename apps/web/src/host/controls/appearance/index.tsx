import {createContext,useContext,useEffect,useLayoutEffect,useMemo,useState,type ReactNode} from 'react';
import {useTranslation} from 'react-i18next';
import type {Deployment} from '@sillyrealms/contracts/deployment';
import type {Theme} from '@sillyrealms/contracts/frame';
import {client} from '../../client/request.js';
import {styles,type Palette} from '../../client/appearance.js';
import {selection,subscribeSelection,updateSelection} from './reading-style.js';
import {currentLocale} from '../../../ui/i18n/instance.js';
import {ErrorNotice} from '../../../ui/app/ui.js';
import {LocaleContext} from '../../../ui/index.js';

const catalog=styles(client);
export function builtinTheme(mode:string){
  return mode==='light'?{id:'warm-white',name:'暖白'}:{id:'neutral-gray',name:'中性灰'};
}
export async function importInterfaceTheme(file:File){
  const result=await catalog.install('themes',file) as {id:string;readingStyle?:{id:string}};
  updateSelection({id:result.id,...result.readingStyle&&{style:result.readingStyle.id}});
  return !!result.readingStyle;
}
export async function deleteInterfaceTheme(id:string,fallback:string){
  await catalog.remove('themes',id);
  updateSelection(selection.id===id?{id:fallback}:{});
}
type State={deployment:Deployment;items:Palette[];theme:Theme};
const Context=createContext<State|null>(null);
export function AppearanceProvider({children}:{children:ReactNode}){
  const [data,set]=useState<State>(),[error,fail]=useState<unknown>();
  useTranslation();
  useEffect(()=>{
    let revision=0;
    const deployment=client.call<Deployment>('/deployment');
    function refresh(){
      const generation=++revision;
      const {id,style}=selection;
      Promise.all([deployment,catalog.themes(),style?client.call<{css:string}>('/markdown-styles/'+encodeURIComponent(style)):undefined])
        .then(([deployment,{items},reading])=>{
          if(generation!==revision)return;
          const preferred=builtinTheme('dark');
          const theme=items.find(v=>v.id===id)??items.find(v=>v.id===preferred.id)??items[0]??{id:'',mode:'dark',host:'',frame:'',colors:{}};
          set({deployment,items,theme:reading?{...theme,reading:reading.css}:theme});fail(null);
        }).catch(e=>{if(generation===revision){if(style)updateSelection({style:''});else fail(e);}});
    }
    const off=subscribeSelection(refresh);refresh();
    return ()=>{revision++;off();};
  },[]);
  useLayoutEffect(()=>{
    if(!data)return;
    const {theme}=data,el=document.documentElement,style=document.createElement('style');
    style.textContent=theme.host+(theme.reading??'');document.head.append(style);
    el.style.colorScheme=theme.mode;el.classList.toggle("theme-light",theme.mode==="light");el.classList.toggle("theme-dark",theme.mode==="dark");el.dataset.themeId=theme.id;el.dataset.theme=theme.mode;
    for(const [k,v] of Object.entries(theme.colors))el.style.setProperty('--'+k,v);
    return ()=>{style.remove();for(const k of Object.keys(theme.colors))el.style.removeProperty('--'+k);};
  },[data]);
  return <Context.Provider value={data??null}><LocaleContext.Provider value={currentLocale()}>
    {!!error&&<ErrorNotice message={error} onRetry={()=>location.reload()}/>}{data&&children}
  </LocaleContext.Provider></Context.Provider>;
}
export function useTheme(){
  const {theme,items}=useContext(Context)!;
  return {theme:theme.id,mode:theme.mode,chooseTheme:(id:string)=>updateSelection({id}),
    themeOptions:items.map(definition=>({definition,names:{'zh-CN':definition.name,en:definition.name,ja:definition.name,...definition.names}}))};
}
export function useSurface(){
  useTranslation();
  const {theme,deployment}=useContext(Context)!,locale=currentLocale();
  const surface=useMemo(()=>({api:client.api,locale,theme}),[theme,locale]);
  return {surface,client,deployment};
}
