import {useEffect,useSyncExternalStore} from 'react';
import {refreshThemes} from '../styles/load-themes';
import {getThemeOptions,setTheme} from '../styles/theme';

function subscribe(notify:()=>void){
 document.addEventListener('sr:appearance-changed',notify);
 return ()=>document.removeEventListener('sr:appearance-changed',notify);
}
export function useTheme(){
 const themeOptions=useSyncExternalStore(subscribe,getThemeOptions);
 useEffect(()=>{void refreshThemes();},[]);
 const theme=useSyncExternalStore(subscribe,()=>document.documentElement.dataset.themeId);
 function chooseTheme(id:string){
  const definition=themeOptions.find(item=>item.definition.id===id)?.definition;
  if(definition)setTheme(definition);
 }
 return {theme,themeOptions,chooseTheme};
}
