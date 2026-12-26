import {createContext,useContext} from 'react';
import type {Locale} from '@sillyrealms/contracts/frame';
export {installTooltips} from './components/ui/tooltips.js';
export const LocaleContext=createContext<Locale>('zh-CN');
export function useText(){
  const locale=useContext(LocaleContext);
  return (zh:string,en:string,ja:string)=>locale==='en'?en:locale==='ja'?ja:zh;
}
