import {useEffect,useLayoutEffect,useRef,useState,type CSSProperties} from 'react';
import {NavLink,Outlet,useLocation,useMatch,useNavigationType} from 'react-router-dom';
import {useTranslation} from 'react-i18next';
import {BookOpen,Box,Layers3,Puzzle,PanelLeft,Settings} from 'lucide-react';
import {trapTab} from '../../ui/components/ui/focus-navigation.js';
import {IconButton} from '../../ui/components/ui/Button.js';
import type {SidebarControls} from '../../ui/components/ui/SidebarToggle.js';
import {SidebarSessions} from './SidebarSessions.js';
import {useDrawerGesture} from './useDrawerGesture.js';
import styles from './AppShell.module.css';

const minWidth=208;
// Both macOS architectures and Windows use the same staged Web bundle.
const desktopPlatform=import.meta.env.VITE_SR_DESKTOP==='true'
 ? (navigator.userAgent.includes('Macintosh')?'mac':'windows') : undefined;
const navItems=[{path:'/worlds',label:'worlds',Icon:BookOpen},{path:'/models',label:'models',Icon:Box},{path:'/presets',label:'presets:title',Icon:Layers3},{path:'/plugins',label:'plugins',Icon:Puzzle}];
function read(key:string){try{return localStorage.getItem(key);}catch{return null;}}
function save(key:string,value:string){try{localStorage.setItem(key,value);}catch{/* In-memory preferences still work. */}}
function initialCollapse(){
 const option=new URLSearchParams(location.search).get('sidebar');
 return option==='collapsed'||option!=='expanded'&&read('sr.next.sidebar')==='collapsed';
}
export function AppShell(){
 const {t}=useTranslation('common');
 const [viewport,setViewport]=useState(window.innerWidth);
 const narrow=viewport<=760;
 const [collapsed,setCollapsed]=useState(()=>location.hash.startsWith('#/sessions/')||initialCollapse()),[drawer,setDrawer]=useState(false);
 const [preferred,setPreferred]=useState(()=>Number(read('sr.next.sidebar-width'))||0);
 const [dragging,setDragging]=useState(false);
 const maxWidth=Math.max(minWidth,Math.min(360,narrow?viewport-48:Math.floor(viewport*.4)));
 const bounded=(n:number)=>Math.min(maxWidth,Math.max(minWidth,Math.round(n)));
 const width=bounded(preferred||(narrow?280:Math.max(225,Math.min(280,viewport*.218))));
 const shown=narrow?drawer:!collapsed;
 const sidebar=useRef<HTMLElement>(null);
 const {pathname,key}=useLocation();
 const navigationType=useNavigationType();
 const sessionDetail=useMatch('/sessions/:sessionId');
 const sessionEntry=sessionDetail&&navigationType!=='POP'?key:null;
 const shell=useRef<HTMLDivElement>(null);
 useDrawerGesture(shell,narrow&&!sessionDetail,drawer,width,pathname,setDrawer);
 const separateWindowBar=desktopPlatform&&!sessionDetail;
 useEffect(()=>{const resize=()=>setViewport(window.innerWidth);window.addEventListener('resize',resize);return()=>window.removeEventListener('resize',resize);},[]);
 useEffect(()=>{setDrawer(false);},[pathname,narrow]);
 // Each in-app entry, including a repeat click on the current session, closes once.
 useLayoutEffect(()=>{
  if(!sessionEntry)return;
  setCollapsed(true);
 },[sessionEntry]);
 useEffect(()=>{
  if(!drawer||!narrow)return;
  const panel=sidebar.current!;
  function key(event:KeyboardEvent){
   if(event.defaultPrevented||event.isComposing||panel.closest('[inert]'))return;
   if(event.key==='Escape'){event.preventDefault();setDrawer(false);return;}
   trapTab(event,panel);
  }
  window.addEventListener('keydown',key);
  return ()=>window.removeEventListener('keydown',key);
 },[drawer,narrow]);
 function toggle(){
  if(narrow)setDrawer(!drawer);
  else{
   setCollapsed(!collapsed);save('sr.next.sidebar',collapsed?'expanded':'collapsed');
  }
 }
 return <div ref={shell} className={styles.layout} data-desktop={desktopPlatform} data-open={shown} data-dragging={dragging} style={{'--sidebar-width':width+'px'} as CSSProperties}>
  <a className={styles.skipLink} href="#main-content">{t('skipToContent')}</a>
  {narrow&&<button className={styles.shade} inert={!drawer} tabIndex={-1} aria-label={t('closeNavigationShade')} onClick={()=>setDrawer(false)}/>}
  <aside ref={sidebar} id="sr-sidebar" className={styles.sidebar} inert={!shown} aria-label={t('navigation')} role={narrow&&drawer?'dialog':undefined} aria-modal={narrow&&drawer||undefined}
   onClick={e=>{if(narrow&&(e.target as Element).closest('a[href]'))setDrawer(false);}}>
   <header><strong>SillyRealms</strong>{narrow&&<IconButton aria-controls="sr-sidebar" aria-expanded={true} aria-label={t('collapseSidebar')} onClick={toggle}><PanelLeft aria-hidden="true" strokeWidth={1.6} size={19}/></IconButton>}</header>
   <nav>{navItems.map(({path,label,Icon})=><NavLink key={path} to={path} onClick={()=>setDrawer(false)}><Icon size={17}/>{t(label)}</NavLink>)}</nav>
   {shown&&<SidebarSessions/>}
   <NavLink className={styles.settings!} to="/settings" onClick={()=>setDrawer(false)}><Settings size={17}/>{t('settings')}</NavLink>
   <div role="separator" aria-controls="sr-sidebar" aria-orientation="vertical" aria-label={t('sidebarWidth')} aria-valuenow={width} aria-valuemin={minWidth} aria-valuemax={maxWidth} tabIndex={0} className={styles.handle}
    onPointerDown={e=>{if(e.button!==0)return;e.currentTarget.setPointerCapture(e.pointerId);setDragging(true);}}
    onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))setPreferred(bounded(e.clientX));}}
    onLostPointerCapture={()=>{setDragging(false);save('sr.next.sidebar-width',String(width));}}
    onKeyDown={e=>{const steps:Record<string,number>={Home:minWidth,End:maxWidth,ArrowLeft:width-8,ArrowRight:width+8};if(e.key in steps){e.preventDefault();const next=bounded(steps[e.key]!);setPreferred(next);save('sr.next.sidebar-width',String(next));}}}/>
  </aside>
  <div className={styles.canvas} inert={narrow&&drawer}>
   {separateWindowBar&&<div className={styles.windowBar}>
    <IconButton data-sidebar-toggle aria-label={t(shown?'collapseSidebar':'openNavigation')} aria-controls="sr-sidebar" aria-expanded={shown}
     onClick={toggle}><PanelLeft aria-hidden="true" strokeWidth={1.6} size={19}/></IconButton>
   </div>}
   <main id="main-content" className={styles.main} tabIndex={-1}><Outlet context={separateWindowBar?null:{shown,toggle} satisfies SidebarControls}/></main>
  </div>
 </div>;
}
