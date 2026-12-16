import {act,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter,Route,Routes,useParams} from 'react-router-dom';
import {AppShell} from '../../src/app/AppShell';
import {ManagementProvider} from '../../src/app/ManagementData';
import {NotificationProvider} from '../../src/components/ui/Notifications';
import {SidebarToggle} from '../../src/components/ui/SidebarToggle';
import {PresetProvider} from '../../src/features/presets/PresetStore';
import {CreateSessionDialog} from '../../src/features/sessions/CreateSessionDialog';
import type {WorldDetail} from '../../src/features/worlds/api/worlds';

const world={id:'world',defaultPresetId:'preset',openings:[{id:'start'}],
  characters:[{id:'player',name:'Player',user_selectable:true}]} as WorldDetail;
function Opening(){
  const [open,setOpen]=useState(false);
  return <><button id="create" onClick={()=>setOpen(true)}>Create</button>
    {open&&<CreateSessionDialog world={world} onClose={()=>setOpen(false)}
      worldContext={{characterId:'player',openingId:'start',openingName:'Start'}}/>}</>;
}
function Session(){
  return <div data-session-detail={useParams().sessionId}><SidebarToggle/></div>;
}

async function run(){
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  localStorage.setItem('sr.v34.sidebar','expanded');
  let fail=true;
  window.fetch=async input=>{
    const path=String(input);
    if(path==='/api/v1/sessions'&&fail)
      return Response.json({success:false,errorCode:'INVALID_INPUT',errorMessage:'Rejected',data:null},{status:400});
    const page=(item:unknown)=>({items:[item],hasMore:false,nextCursor:null});
    const data=path==='/api/v1/app-settings'?{item:{locale:'zh-CN'}}:
      path.startsWith('/api/v1/presets?')?page({id:'preset',name:'Preset'}):
      path.startsWith('/api/v1/sessions/groups/')?page({worldId:'world',worldName:'World',sessionCount:1,
        sessions:[{id:'existing',title:'Existing',updatedAt:1}]}):{item:{id:'created'}};
    return Response.json({success:true,errorCode:null,errorMessage:'',data});
  };
  const root=createRoot(document.querySelector('#root')!);
  await act(async()=>root.render(<MemoryRouter initialEntries={['/worlds/world']}>
    <NotificationProvider><ManagementProvider><PresetProvider><Routes>
      <Route element={<AppShell/>}>
        <Route path="/worlds/:worldId" element={<Opening/>}/>
        <Route path="/sessions/:sessionId" element={<Session/>}/>
      </Route>
    </Routes></PresetProvider></ManagementProvider></NotificationProvider>
  </MemoryRouter>));
  async function click(selector:string){
    const button=document.querySelector<HTMLElement>(selector);
    if(!button||button.matches(':disabled'))throw Error('Unavailable control: '+selector);
    await act(async()=>button.click());
  }
  async function waitFor(selector:string){
    for(let i=0;i<50;i++){
      if(document.querySelector(selector))return;
      await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});
    }
    throw Error('Missing '+selector);
  }
  function check(id:string|null,open:boolean){
    const session=document.querySelector('[data-session-detail]')?.getAttribute('data-session-detail')??null;
    if(session!==id||document.querySelector('#sr-sidebar')?.hasAttribute('inert')!==!open)
      throw Error('Unexpected route or sidebar state for '+id+', expected open='+open);
    if(localStorage.getItem('sr.v34.sidebar')!=='expanded')throw Error('Saved preference changed');
  }
  const submit='[role=dialog] footer [data-variant=primary]';
  await waitFor('#sr-sidebar section button[aria-controls]');
  await click('#create');
  await click('[role=dialog] footer [data-variant=secondary]');
  check(null,true);
  await click('#create');
  await waitFor(submit+':enabled');
  await click(submit);
  await waitFor(submit+':enabled');
  check(null,true);
  fail=false;
  await click(submit);
  await waitFor('[data-session-detail]');
  check('created',false);
  await click('[data-sidebar-toggle]');
  check('created',true);
  await click('#sr-sidebar section button[aria-controls]');
  await click('a[href="/sessions/existing"]');
  check('existing',false);
  await click('[data-sidebar-toggle]');
  check('existing',true);
  await click('a[href="/sessions/existing"]');
  check('existing',false);
  await act(async()=>root.unmount());
}
run().then(()=>document.title='passed',error=>{
  document.title='failed';
  document.querySelector('#result')!.textContent=String(error.stack??error);
});
