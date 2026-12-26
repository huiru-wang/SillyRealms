import {it,expect} from 'vitest';
import {browser} from '../fixtures/browser.js';
import {installZip,pack,manifest,script} from '../fixtures/plugins/index.js';

it('keeps a single frame and live channel through 50 changes, then closes it on navigation',async()=>{
  const {setup,page,frame,call,requests,enter,errors}=await browser([],false);
  await page.addInitScript(`(()=>{
    const created=new Set();
    const create=URL.createObjectURL,revoke=URL.revokeObjectURL;
    URL.createObjectURL=function(b){const url=create.call(URL,b);created.add(url);return url};
    URL.revokeObjectURL=function(url){created.delete(url);return revoke.call(URL,url)};
    globalThis.counts={ports:0,live:0,urls:()=>created.size}
    const MC=MessageChannel;
    globalThis.MessageChannel=class extends MC{constructor(){super();globalThis.counts.ports++}}
  })()`);
  const {session,sessionId}=await setup();
  await installZip(call,await pack(manifest,script,{'components/Widget.tsx':`
    import {useLayoutEffect} from 'react';
    import {useSRSession} from '@sillyrealms/sdk';
    export default function Root(){
      const {events}=useSRSession();
      useLayoutEffect(()=>{globalThis.counts.live++;const off=events.subscribe(['run.completed'],()=>{});
        return ()=>{off();globalThis.counts.live--}},[events])
      return <p>mounted</p>;
    }`}));
  await enter(sessionId);
  const doc=page.frames().find(f=>f.url().includes('frame.html'))!;
  const counts=()=>doc.evaluate('({urls:counts.urls(),live:counts.live,ports:counts.ports})') as Promise<{urls:number;live:number;ports:number}>;
  const select=page.getByRole('switch',{name:'Demo'});
  await frame.getByText('mounted').waitFor();
  await page.getByRole('button',{name:'会话面板',exact:true}).click();
  const baseline=await counts();
  for(let i=0;i<50;i++){
    await select.click();
    await expect.poll(()=>frame.getByText('mounted').count()).toBe(i%2);
    if(i===0)expect((await counts()).live).toBe(0);
  }
  const after=await counts();
  expect(after.live).toBe(1);
  expect(after.urls).toBeLessThanOrEqual(baseline.urls+1);
  expect(after.ports).toBeLessThanOrEqual(baseline.ports+1);
  expect(requests.filter(r=>r.path===session+'/ui/prepare')).toHaveLength(1);
  expect(requests.filter(r=>r.path===session+'/events')).toHaveLength(1);
  expect(requests.filter(r=>r.path.endsWith('/components'))).toHaveLength(26);
  console.info('50 switches',baseline,after);
  expect(await doc.evaluate('typeof SRDesktopSpeech+typeof SRSpeech')).toBe('undefinedundefined');
  await doc.evaluate("parent.postMessage({type:'sr-frame-ready',version:1,nonce:'wrong'},'*')");
  await doc.evaluate('location.replace("about:blank")');
  await page.getByText('重新进入').waitFor();
  await page.getByText('重新进入').click();
  await frame.locator('.sr-story').waitFor();
  expect(errors).toEqual([]);
},90000);

it('isolates a thrown slot and retries only the failed instance',async()=>{
  const {setup,call,page,enter,frame,requests}=await browser();
  const {session,sessionId}=await setup();
  const ui={components:[{id:'Broken',path:'components/Scene.tsx'},{id:'Widget',path:'components/Widget.tsx'}],
    slots:['Broken','Widget'].map(component=>({id:component,name:component,slot:'header',component}))};
  await installZip(call,await pack({specVersion:"0.1",name:'Atlas',id:manifest.id,version:manifest.version,ui},'',{
    'components/Scene.tsx':"export default function Bad(){throw Error('Slot');}",
    'components/Widget.tsx':"export default ()=> <b>Healthy</b>"}));
  await enter(sessionId);
  const input=frame.getByLabel('输入消息');await input.fill('keep');
  await frame.getByText('Healthy').waitFor();
  await page.getByRole('button',{name:'会话面板',exact:true}).click();
  await page.getByRole('button',{name:/重试/}).first().click();
  const loads=(name:string)=>requests.filter(r=>r.path.endsWith('/components')&&r.body?.includes(name)).length;
  await expect.poll(()=>loads('Broken')).toBe(2);
  expect(loads('Widget')).toBe(1);
  expect((await call(session)).runtimeConfig.ui.components.every((r:{enabled:boolean})=>r.enabled)).toBe(true);
  await frame.locator('.sr-story').waitFor();
  expect(await input.textContent()).toBe('keep');
},30000);

it('discards a late component response when disabling and re-enabling during load',async()=>{
  const {setup,call,enter,frame,page,requests,errors}=await browser([],false);

  const {sessionId,session}=await setup();
  await installZip(call,await pack(manifest,script,{
    'components/Widget.tsx':"globalThis.loaded=(globalThis.loaded||0)+1;export default ()=> <b>active {globalThis.loaded}</b>"}));
  let release!:()=>void;
  const blocked=new Promise<void>(resolve=>{release=resolve;});
  const url='**'+session+'/providers/components';
  let held=false;
  await page.route(url,async route=>{
    const response=await route.fetch();
    held=true;await blocked;
    await route.fulfill({response});
  },{times:1});
  try{
    await enter(sessionId);
    await expect.poll(()=>held).toBe(true);
    await page.getByRole('button',{name:'会话面板',exact:true}).click();
    const toggle=page.getByRole('switch',{name:'Demo'});
    await toggle.click();
    await expect.poll(()=>toggle.getAttribute('aria-checked')).toBe('false');
    await toggle.click();
    await frame.getByText('active 1').waitFor();
  }finally{release();}
  await page.unrouteAll({behavior:'wait'});
  expect(await frame.getByText('active 1').count()).toBe(1);
  const changes=requests.filter(r=>r.path===session&&r.method==='PATCH').map(r=>JSON.parse(r.body!));
  expect(changes).toEqual([false,true].map(enabled=>({ui:{op:'component.enabled',target:{providerId:manifest.id,id:'demo'},enabled}})));
  expect(errors).toEqual([]);
},30000);

it('retains the editor and one formal task while disabling a contribution',async()=>{
  const {setup,call,enter,frame,page,requests,model,errors}=await browser(['hold']);
  const {sessionId,runs,session}=await setup();
  await installZip(call,await pack());
  await enter(sessionId);
  const draft=frame.getByLabel('输入消息');
  await draft.fill('第一条');await draft.press('Control+Enter');
  try{
    await expect.poll(()=>model.requests.length).toBe(1);
    const before=await call(session);
    await draft.fill('下一条');await draft.evaluate(e=>e.setAttribute('data-before','true'));
    await page.getByRole('button',{name:'会话面板',exact:true}).click();
    const toggle=page.getByRole('switch',{name:'Demo'});
    await toggle.click();
    await expect.poll(()=>toggle.getAttribute('aria-checked')).toBe('false');
    const after=await call(session);
    expect(after.main.activeRun).toEqual(before.main.activeRun);
    expect(after.runtimeConfig).toEqual({...before.runtimeConfig,ui:{components:[
      {providerId:'sillyrealms/world',id:'world-engine.state-notice',enabled:true},
      {providerId:manifest.id,id:'demo',enabled:false},
    ],messageRules:[]}});
    await draft.press('End');await draft.press('!');
    expect(await draft.getAttribute('data-before')).toBe('true');
  }finally{model.release();}
  await frame.getByText('Okay').waitFor();
  expect(await draft.textContent()).toBe('下一条!');
  expect((await call(runs)).items).toHaveLength(2);
  expect(requests.filter(r=>r.path===runs&&r.method==='POST')).toHaveLength(1);
  expect(requests.filter(r=>r.path===session+'/events')).toHaveLength(1);
  expect(model.requests).toHaveLength(1);
  expect(errors).toEqual([]);
},30000);

it.each(['story.after','story.run.aside'])('rejects stale, malformed and wrong-position tab choices for %s',async slot=>{
  const {page,call,setup,enter,frame}=await browser();
  const {sessionId}=await setup();
  const ui={...manifest.ui,slots:['One','Two','Header'].map(id=>({id,name:id,component:'Demo',
    slot:id==='Header'?'header':slot}))};
  await installZip(call,await pack({...manifest,ui}));
  await page.addInitScript(`(()=>{
    const send=MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage=function(msg,...rest){
      if(msg?.type==='ui.storyAfter.selected'||msg?.type==='ui.storyRunAside.selected'){
        send.call(this,msg);
        const target={...msg.target,id:'One'};
        send.call(this,{...msg,target,sessionId:'other'});
        send.call(this,{...msg,target:{...target,version:'stale'}});
        send.call(this,{...msg,target:{...target,id:'Header'}});
        return;
      }
      return send.call(this,msg,...rest);
    }
  })()`);
  await enter(sessionId);
  if(slot==='story.run.aside')await frame.locator('[data-story-aside-toggle]').click();
  const two=frame.getByRole('tab',{name:'Two'});
  await two.click();
  const storage=slot==='story.after'?'sr.session.storyAfter':'sr.session.storyRunAside';
  await expect.poll(()=>page.evaluate(k=>localStorage.getItem(k),storage)).toContain('Two');
  await enter(sessionId);
  expect(await two.getAttribute('aria-selected')).toBe('true');
},30000);
