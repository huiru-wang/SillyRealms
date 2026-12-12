import {act, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {NotificationProvider} from '../../src/components/ui/Notifications';
import {applyTheme} from '../../src/styles/theme-colors';
import {WorldTagBar} from '../../src/features/worlds/WorldTagBar';
import styles from '../../src/features/worlds/WorldLibraryPage.module.css';
import '../../src/styles/tokens.css';
import '../../src/styles/buttons.css';
import '../../../../data/initial/interface-themes/neutral-gray/theme.css';

const initial = ['古风日常','市井','美食','轻松'];
let names = [...initial];
const writes: object[] = [];
window.fetch = async (input, init) => {
  if (init?.method === 'POST') {
    const patch = JSON.parse(String(init.body));
    writes.push(patch);
    if (String(input).endsWith('/rename')) names = names.map(name=>name===patch.name?patch.newName:name);
    else names = names.filter(name => name !== patch.name);
    if (String(input).endsWith('/move')) names.splice(names.indexOf(patch.target)+Number(patch.after),0,patch.name);
  }
  const items = names.map(name => ({name,worldCount:1}));
  return Response.json({success:true,data:{items},errorCode:null,errorMessage:''});
};
function Library(){
  const [selected,setSelected] = useState<string[]>([]);
  return <div className={styles.page}><div className={styles.body}>
    <WorldTagBar selected={selected} onToggle={name=>setSelected([name])} onTagChanged={(name,newName)=>setSelected(current=>current.flatMap(tag=>tag===name?(newName?[newName]:[]):[tag]))} revision={0}/>
  </div></div>;
}
async function run(){
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  applyTheme({version:1,id:'fixture',name:'Fixture',baseMode:'dark'});
  document.body.classList.add('theme-dark');
  document.body.style.background='var(--canvas)';
  const root=createRoot(document.querySelector('#root')!);
  await act(async()=>root.render(<NotificationProvider><Library/></NotificationProvider>));
  const rows=()=>Array.from(document.querySelectorAll<HTMLElement>('[data-library-tag]'));
  const pause=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
  for(let i=0;i<50&&!rows().length;i++) await act(async()=>{await pause(10);});
  const [first, ,third]=rows();
  if(getComputedStyle(first).boxShadow==='none')throw Error('Tag elevation is missing');
  const handle=first.querySelector('button')!;
  await act(async()=>handle.click());
  if(handle.getAttribute('aria-pressed')!=='true')throw Error('Short click must filter');
  // Synthetic pointer events have no native capture target.
  handle.setPointerCapture=()=>{};
  function pointer(type:string,x:number,y:number){
    handle.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerId:1,isPrimary:true,button:0,clientX:x,clientY:y}));
  }
  async function saved() {
    for(let i=0;i<50 && handle.getAttribute('aria-disabled')==='true';i++)
      await act(async()=>{await pause(10);});
  }
  const start=handle.getBoundingClientRect(),x=start.x+8,y=start.y+8;
  await act(async()=>{pointer('pointerdown',x,y);await pause(475);});
  const remove=first.querySelectorAll('button')[1];
  if(!remove?.querySelector('svg') || remove.getBoundingClientRect().left<handle.getBoundingClientRect().right-1)throw Error('Missing inline delete button');
  const target=third.getBoundingClientRect(),toX=target.right-3,toY=target.bottom-3;
  await act(async()=>pointer('pointermove',toX,toY));
  if(!document.querySelector('[data-tag-ghost]') || !first.hasAttribute('data-lifted') || first.style.order!=='2' || writes.length)
    throw Error('Drag must preview a live insertion before saving');
  await act(async()=>pointer('pointerup',toX,toY));
  await saved();
  if(JSON.stringify(writes)!==JSON.stringify([{name:initial[0],target:initial[2],after:true}]) || rows()[2]!==first)
    throw Error('Drop did not persist the previewed order');
  await act(async()=>{pointer('pointerdown',toX,toY);pointer('pointermove',x,y);pointer('pointercancel',x,y);});
  if(writes.length!==1 || document.querySelector('[data-tag-ghost]') || rows()[2]!==first)throw Error('Cancellation changed the order');
  await act(async()=>handle.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true})));
  await saved();
  if(rows()[1]!==first)throw Error('Keyboard reorder failed');
  if(document.querySelector('nav > button'))throw Error('Unexpected Done control');
  await act(async()=>{
    pointer('pointerdown',x,y);pointer('pointerup',x,y);
    handle.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,detail:2}));
  });
  const editor=document.querySelector('nav input') as HTMLInputElement;
  if(!editor || document.activeElement!==editor || editor.value!==initial[0])throw Error('Rename did not focus the label');
  editor.value='  江湖  ';
  // A click on a non-focusable area must save before the editor unmounts.
  await act(async()=>document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true})));
  for(let i=0;i<50&&!rows().some(row=>row.dataset.libraryTag==='江湖');i++)await act(async()=>{await pause(10);});
  const renamed=rows()[1], renamedButton=renamed.querySelector('button')!;
  if(renamed.dataset.libraryTag!=='江湖' || renamedButton.getAttribute('aria-pressed')!=='true' ||
    document.querySelector('[data-editing]') || writes.filter(patch=>'newName' in patch).length!==1)
    throw Error('Outside click did not save and exit while preserving selection and position');
  await act(async()=>renamedButton.dispatchEvent(new KeyboardEvent('keydown',{key:'F2',bubbles:true})));
  await act(async()=>renamedButton.dispatchEvent(new MouseEvent('dblclick',{bubbles:true})));
  const unchanged=document.querySelector('nav input') as HTMLInputElement;
  await act(async()=>unchanged.blur());
  if(document.querySelector('nav input') || !document.querySelector('[data-editing]') || writes.length!==3)
    throw Error('Plain blur should close only the editor without a redundant write');
  await act(async()=>renamed.querySelectorAll('button')[1].click());
  for(let i=0;i<50&&rows().includes(renamed);i++)await act(async()=>{await pause(10);});
  if(rows().includes(renamed) || names.includes('江湖'))throw Error('Inline delete failed');
  await act(async()=>root.unmount());
}
run().then(()=>document.title='passed',error=>{
  document.title='failed';document.querySelector('#result')!.textContent=String(error.stack??error);
});
