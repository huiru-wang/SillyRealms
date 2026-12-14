import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import {themeTargets,themeClass,type ThemeTarget} from '@sillyrealms/sdk/theme-contract';
import {applyTheme} from '../../src/styles/theme-colors';
import {Badge,Field,Input,Panel,Textarea} from '../../src/components/ui/Field';
import {Button,IconButton,RowButton} from '../../src/components/ui/Button';
import {WorkspaceItem} from '../../src/components/ui/WorkspaceItem';
import {PageHeader} from '../../src/components/ui/PageHeader';
import {Select} from '../../src/components/ui/Select';
import {Switch} from '../../src/components/ui/Switch';
import {Range} from '../../src/components/ui/Range';
import {Modal} from '../../src/components/ui/Modal';
import {Menu} from '../../src/components/ui/Menu';
import {NotificationProvider,useNotify} from '../../src/components/ui/Notifications';
import '../../src/styles/tokens.css';
import '../../src/styles/components.css';

function Notice() {
  const notify=useNotify();
  return <Button onClick={()=>notify({error:'fixture'})}>Notice</Button>;
}
async function run() {
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  const root=createRoot(document.getElementById('root')!);
  const theme={id:'controls',version:1 as const,baseMode:'light' as const,name:'Controls'};
  // Scene targets are exercised through their actual routes and the command editor.
  const scenes:ThemeTarget[]=['world-card','world-content','session-row','session-toolbar','preset-section',
    'composer','composer-editor','composer-placeholder','composer-button','command-menu','command-option'];
  const controls=(Object.keys(themeTargets) as ThemeTarget[]).filter(name=>!scenes.includes(name));
  const sheet=controls.map(name=>'.'+themeClass(name)+'{box-shadow:1px 2px 3px #123456}').join('\n');
  await act(async()=>root.render(<MemoryRouter><NotificationProvider>
    <PageHeader title="Header" description="Description"/>
    <Panel><Badge>Status</Badge><Button loading>Load</Button><IconButton aria-label="Action">+</IconButton>
      <RowButton>Row</RowButton><WorkspaceItem to="/" selected>Current</WorkspaceItem></Panel>
    <Field label="Field" description="Hint"><Input/></Field><Textarea/>
    <Select value="a" aria-label="Select"><option value="a">A</option></Select>
    <Switch checked label="Switch" onChange={()=>{}}/><Range/>
    <Menu label="Menu" context="world" items={[{label:'Item'}]}/><Notice/>
  </NotificationProvider></MemoryRouter>));
  applyTheme(theme,document.documentElement,sheet);
  const seen=new Set<ThemeTarget>();
  function record() {
    for(const name of controls){
      const el=document.querySelector<HTMLElement>('.'+themeClass(name));
      if(el?.getClientRects().length && getComputedStyle(el).boxShadow==='rgb(18, 52, 86) 1px 2px 3px 0px')seen.add(name);
    }
  }
  async function click(el:HTMLElement | null | undefined){
    if(!el)throw Error('Missing control');
    await act(async()=>el.click());
    record();
  }
  record();
  // The select trigger transitions box-shadow before reaching the theme's target value.
  for (const effect of document.querySelector('.sr-select-trigger')!.getAnimations()) effect.finish();
  record();
  await click([...document.querySelectorAll('button')].find(b=>b.textContent==='Notice'));
  await click(document.querySelector('.sr-select-trigger'));
  await click(document.querySelector('.sr-select-option'));
  await click(document.querySelector('[aria-haspopup=menu]'));
  await act(async()=>root.render(<Modal title="Dialog" onClose={()=>{}} footer="Footer">Body</Modal>));
  record();
  const missing=controls.filter(name=>!seen.has(name));
  if(missing.length)throw Error('Unverified theme targets: '+missing.join(', '));
  await act(async()=>root.unmount());
}
run().then(()=>document.title='passed',error=>{
  document.title='failed';document.getElementById('result')!.textContent=String(error.stack??error);
});
