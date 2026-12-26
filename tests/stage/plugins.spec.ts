import {it,expect} from 'vitest';
import {browser} from '../fixtures/browser.js';
import {response} from '../fixtures/model-server.js';
import {installZip,storyPack,storyId,pack,manifest,script} from '../fixtures/plugins/index.js';
import {choice} from '../fixtures/world.js';
import {imageConfig} from '../fixtures/model-credentials.js';

const component=`
import {useEffect,useState} from 'react'
import {useSRSession,useSRStateAPI,useSRAgent,useSRCommand,useSRPlugin,useSRAssets,useSRAssetUrl,useSRModels,useSRCapabilities} from '@sillyrealms/sdk'
export default function Panel(){
 const session=useSRSession(),agent=useSRAgent(),state=useSRStateAPI(),assets=useSRAssets()
 const {pluginData}=useSRPlugin(),models=useSRModels(),caps=useSRCapabilities()
 const [result,set]=useState(''),[uri,update]=useState(null)
 const url=useSRAssetUrl(uri)
 const [media,recordMedia]=useState([])
 useEffect(()=>session.events.subscribe({provider:'demo/test',events:['tts.completed','image.completed']},e=>{
   if(e.data.ownerId==='demo/test'&&e.data.result)recordMedia(prev=>[...prev,e.event])
 }),[session.events])
 const check=v=>{if(!v)throw Error('assertion failed')}
 const key={scope:'test',scopeId:'',key:'v'}
 async function inspect(){
   const {threads,runs,runData}=session,threadId='private/a'
   await threads.create({id:threadId})
   check((await threads.get(threadId)).id===threadId&&(await threads.list()).items.length===2)
   const row=await agent.run({threadId,input:'secret'})
   check((await runs.get(row.runId,{threadId})).messages.length===2)
   check((await runs.query({threadId})).items.length===1)
   check((await session.usage({threadId})).totalTokens>0)
   const field={threadId,runId:row.runId,key:'v'}
   await runData.set({...field,value:33,version:0})
   check((await runData.get(field)).value===33)
   check((await runData.delete(field)).deleted)
   for(const target of [{},{threadId,runId:row.runId}]){
     let refused=false
     try{await runs.delete(target)}catch{refused=true}
     check(refused)
   }
   const deleted=await runs.delete({threadId})
   check(deleted.deletedRunId===row.runId&&deleted.latestRunId===null&&deleted.tipEntryId===null)
   check((await runs.query({threadId})).items.length===0)
   await threads.delete({id:threadId}.id)
   let failed=false
   try{await agent.run({threadId,input:'bad'})}catch{failed=true}
   check(failed)
   const local={scope:'session'}
   await state.update(local,[{path:'hp',value:6}])
   check((await state.query(local,['hp']))[0].value===6)
   const record=await pluginData.set({...key,value:'abc'})
   check((await pluginData.list({scope:key.scope,scopeId:''})).items.length===1)
   check((await pluginData.get(key)).id===record.id)
   await pluginData.delete(key)
   const removed=await models.list({task:'text-to-speech'}).then(()=>false,()=>true)
   check(removed)
   const list=(await models.list()).items
   check(list.length===3&&list.every(m=>!('apiKey' in m)&&!('credentialStatus' in m)))
   const voice=list.find(m=>m.providerId==='minimax-cn').id
   check((await models.describe({operation:'tts',modelConfigId:voice})).requestSchema)
   check((await caps.tts({modelConfigId:voice,text:'hello',voiceId:'sample'})).result.audio)
   const image=await caps.generateImages({modelConfigId:list.find(m=>m.providerId==='mosi').id,prompt:'hi'})
   check(image.result.images.length===1)
   const png=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII='),s=>s.charCodeAt(0))
   update(await assets.write('assets/demo.png',new Blob([png])))
   check((await agent.complete({messages:[{role:'user',content:'direct'}]})).text==='Okay')
   check((await agent.execute({input:'temp',agentId:'narrative',providers:[]})).text==='Okay')
   await agent.run({input:'main'})
   set('done')
 }
 useSRCommand({id:'echo',title:'echo',async execute({session,agent,rawArgs}){
   const t=await agent.run({threadId:'main',input:rawArgs})
   await session.setDraft('命令完成 '+t.text)
 }})
 return <div><button onClick={()=>inspect().catch(e=>{console.error(e);set(e.message)})}>inspect</button>
 <output>{result}</output><span>{media.join('/')}</span>{url&&<img src={url} alt="result"/>}</div>
}`;
it('binds component, command, attachments and services to the original session and provider',async()=>{
  const mock:typeof fetch=async url=>{
    if(String(url).includes('/images/generations'))return Response.json({data:[{url:'https://cdn.mosi.cn/download'}]});
    if(String(url).includes('cdn.mosi.cn'))return new Response(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=','base64'));
    if(String(url).includes('minimax.cn'))return Response.json({base_resp:{status_code:0},data:{audio:'fffb9000'+'00'.repeat(413)}});
    throw Error('unexpected');
  };
  const {setup,call,enter,frame,requests,errors,model}=await browser(['ok','ok','ok','ok','ok','ok'],true,undefined,mock);
  const {sessionId,runs,session}=await setup();
  await call('/api-model-configs','POST',imageConfig);
  await call('/api-model-configs','POST',{...imageConfig,providerId:'minimax-cn',modelId:'speech-2.8-hd'});
  await installZip(call,await pack(manifest,script,{'components/Widget.tsx':component}));
  await enter(sessionId);
  const draft=frame.getByLabel('输入消息');
  await draft.fill('留给玩家');
  await frame.getByText('inspect').click();
  await frame.getByText('done',{exact:true}).waitFor();
  await frame.getByText('tts.completed/image.completed',{exact:true}).waitFor();
  expect(await draft.textContent()).toBe('留给玩家');
  await expect.poll(()=>frame.getByAltText('result').evaluate(el=>(el as {naturalWidth?:number}).naturalWidth)).toBe(1);
  await draft.fill('/echo main');await draft.press('Control+Enter');
  await expect.poll(()=>draft.textContent()).toBe('命令完成 Okay');
  await draft.fill('main');await draft.press('Control+Enter');
  // The last run can be accepted between two reads. Check its state and count together.
  await expect.poll(async()=>{
    const {items}=await call(runs);
    return [items.length,items[0].status];
  }).toEqual([4,'completed']);
  expect(model.requests).toHaveLength(5+1);
  expect(requests.some(r=>r.path.includes('task='))).toBe(false);
  expect(requests.filter(r=>r.path===runs&&r.method==='POST').map(r=>JSON.parse(r.body!))).toEqual(Array(3).fill({input:'main'}));
  expect(requests.some(r=>r.path===session+'/world/state/update')).toBe(true);
  expect(requests.some(r=>r.path==='/assets/plugins/demo/test/assets/demo.png'&&r.method==='POST')).toBe(true);
  expect(errors).toEqual([]);
},35000);
it('delivers both compaction identifiers to real component and command calls',async()=>{
  const {setup,call,enter,frame}=await browser(Array(16).fill('ok'));
  const {runs,sessionId}=await setup();
  const path='/agent-definitions/items/narrative',preset=await call(path);
  const copy=await call(path+'/copy','POST',{definition:{...preset.definition,plugins:{'sillyrealms/world':{enabled:false},[manifest.id]:{enabled:false}}}});
  await call('/sessions/'+sessionId,'PATCH',{agentId:copy.definition.id,expectedAgentId:'narrative'});
  await installZip(call,await pack(manifest,script,{'components/Widget.tsx':`
    import {useSRAgent,useSRCommand} from '@sillyrealms/sdk';
    import {useState} from 'react';
    export default function Root(){
      const agent=useSRAgent(),[out,set]=useState('');
      function onEvent(e){if(e.event==='run.summarized')set(v=>v+(e.data.entryId===null?'temporary':'saved'))}
      useSRCommand({id:'test',title:'test',async execute({agent}){await agent.run({input:'b'.repeat(1700)},{onEvent});}});
      return <div><button onClick={()=>agent.execute({threadId:'main',agentId:'${copy.definition.id}',input:'b'.repeat(1700)},{onEvent})}>temp</button>
        <output>{out}</output></div>
    }`}));
  await call(runs,'POST',{input:'a'.repeat(1700)});
  await enter(sessionId);
  await frame.getByText('temp',{exact:true}).click();
  await frame.locator('output').filter({hasText:'temporary'}).waitFor();
  await frame.getByLabel('输入消息').fill('/test');
  await frame.getByLabel('发送').click();
  await frame.locator('output').filter({hasText:'saved'}).waitFor();
  expect((await call(runs)).items.length).toBe(3);
  const draft=frame.getByLabel('输入消息');
  await draft.fill('保留这条草稿');
  const component=frame.getByText('temp',{exact:true});
  const selections=(await call('/sessions/'+sessionId)).runtimeConfig.ui;
  const toggle='/plugins/'+manifest.id+'/enabled';
  await call(toggle,'PATCH',{enabled:false});
  await component.waitFor({state:'hidden'});
  expect(await draft.textContent()).toBe('保留这条草稿');
  expect((await call('/sessions/'+sessionId)).runtimeConfig.ui).toEqual(selections);
  await call(toggle,'PATCH',{enabled:true});
  await component.waitFor();
  expect(await draft.textContent()).toBe('保留这条草稿');
  const {installationRevision}=(await call('/plugins')).items.find((p:{id:string})=>p.id===manifest.id);
  await call('/plugins/'+manifest.id+'/uninstall','POST',{installationRevision,deleteData:false});
  await component.waitFor({state:'hidden'});
  await expect.poll(async()=>(await call('/sessions/'+sessionId)).runtimeConfig.ui.components
    .some((item:{providerId:string})=>item.providerId===manifest.id)).toBe(false);
  expect(await draft.textContent()).toBe('保留这条草稿');
},30000);

it('isolates provider notifications from chat, controls, other sessions and re-entry',async()=>{
  const {setup,call,enter,frame,requests,errors,model}=await browser(['hold','ok','ok']);
  const {runs,session,sessionId}=await setup();
  const other=(await call('/world-sessions','POST',choice)).sessionId;
  const panel=`
    import {useEffect,useState} from 'react'
    import {useSRSession} from '@sillyrealms/sdk'
    export default function Panel(){
      const {events,status,sessionId}=useSRSession()
      const [log,set]=useState({})
      useEffect(()=>{
        const count=key=>e=>set(prev=>({...prev,[key]:(prev[key]||0)+1}))
        const all=e=>{
          count('all')(e)
          if(e.data.sessionId&&e.data.sessionId!==sessionId)count('wrong')(e)
          if(e.provider!=='platform')count('custom')(e)
        }
        const off=events.subscribe({provider:'demo/quest'},count('removed'))
        off()
        for(const filter of [[],{events:[]},{provider:null},{provider:''},{events:['a/b']},{events:['bad..name']}]){
          try{events.subscribe(filter,count('invalid'));count('invalid')()}catch{}
        }
        const release=[
          events.subscribe(all),events.subscribe({},count('empty')),
          events.subscribe({provider:'platform'},count('platform')),
          events.subscribe(['state.changed'],count('nativeState')),
          events.subscribe(['run.completed'],count('completed')),
          events.subscribe({events:['state.changed']},count('changes')),
          events.subscribe({provider:'demo/quest'},count('quest')),
          events.subscribe({provider:'demo/quest',events:['state.changed','state.changed']},count('one')),
          events.subscribe({provider:'demo/peer',events:['state.changed']},count('peer')),
          events.subscribe({events:['trace.changed','session.deleted','image.completed']},count('collision'))
        ]
        set(prev=>({...prev,ready:true}))
        return ()=>release.forEach(fn=>fn())
      },[events,sessionId])
      return <output data-log={JSON.stringify(log)}>{status}</output>
    }`;
  await installZip(call,await pack(manifest,script,{'components/Widget.tsx':panel}));
  for(const id of ['demo/quest','demo/peer']){
    const names=id==='demo/quest'?['run.completed','run.deleted','session.deleted','trace.changed','image.completed',
      'session.configuration.updated','run.summarizing','state.changed']:['state.changed'];
    await installZip(call,await pack({specVersion:"0.1",id,name:id,version:'1.0.0',
      runtime:{entry:'quickjs',path:'runtime/main.js',hooks:['RunAccepted']}},
    `({hooks:{async RunAccepted(input,ctx){
      for(const event of ${JSON.stringify(names)})await ctx.events.emit({event,data:{version:1}})
    }}})`));
  }
  const panelOutput=frame.locator('output[data-log]');
  const log=async()=>JSON.parse((await panelOutput.getAttribute('data-log'))!);
  async function open(id:string){
    await enter(id);
    await expect.poll(log).toEqual({ready:true});
  }
  await open(sessionId);
  const reads=()=>requests.filter(r=>r.method==='GET'&&(r.path===session||r.path.startsWith(runs+'/')||r.path.startsWith(session+'/traces'))).length;
  const initial=reads();
  const job=call(runs,'POST',{input:'first'});
  try{
    await expect.poll(log).toMatchObject({one:1,peer:1,quest:8,changes:2,collision:3,custom:9});
    const held=await log();
    expect(held.all).toBe(held.empty);
    expect(held.all).toBe(held.platform+9);
    for(const key of ['completed','nativeState','wrong','removed','invalid'])expect(held[key]).toBeUndefined();
    expect(await panelOutput.textContent()).toBe('generating');
    expect(reads()).toBe(initial);
  }finally{model.release();}
  await job;
  await expect.poll(log).toMatchObject({completed:1});
  await call('/sessions/'+other+'/threads/main/runs','POST',{input:'other'});
  await call(session+'/world/state/update','POST',{target:{scope:'session'},updates:[{path:'hp',value:4}]});
  await expect.poll(log).toMatchObject({nativeState:1,changes:3,custom:9,completed:1});
  expect((await log()).wrong).toBeUndefined();
  await open(other);
  await open(sessionId);
  await call(runs,'POST',{input:'after reconnect'});
  await expect.poll(log).toMatchObject({completed:1,one:1,peer:1,custom:9});
  expect(errors).toEqual([]);
},30000);

it('reopens a session and starts the next turn during a background analysis',async()=>{
  const gate=response('analysis only');
  const {setup,call,enter,frame,model,errors}=await browser(['ok',gate,'ok']);
  const {sessionId,session,runs}=await setup();
  await installZip(call,await storyPack("if(input.userText==='first')await ctx.agent.complete({instruction:'inspect'})"));
  await call(session,'PATCH',{agentId:storyId,expectedAgentId:'narrative'});
  await enter(sessionId);
  const draft=frame.getByLabel('输入消息');
  await draft.fill('first');await draft.press('Control+Enter');
  await gate.received;
  await enter(sessionId);
  await draft.fill('second');await draft.press('Control+Enter');
  await expect.poll(()=>model.requests.length).toBe(3);
  await expect.poll(async()=>(await call(runs)).activeRunId).toBeNull();
  gate.release();
  expect(await frame.getByText('analysis only').count()).toBe(0);
  expect(errors).toEqual([]);
},25000);

it('isolates plugin state.changed and private data from World run fields',async()=>{
  const {call,enter,requests,frame,errors}=await browser(['ok']);
  const {runCard}=await import('../fixtures/world.js');
  const {textConfig}=await import('../fixtures/model-credentials.js');
  await call('/api-model-configs','POST',textConfig);
  await call('/worlds/import','POST',runCard());
  const {sessionId}=await call('/world-sessions','POST',choice);
  const view="import {useSRState,useSRSession} from '@sillyrealms/sdk';export default function Widget(){const s=useSRSession(),f=useSRState('money',{scope:'run'});return <button onClick={()=>s.runData.set({runId:f.runId,key:'state',value:{values:{money:0}}})}>cash {f.value}</button>}";
  const code=script.replace('Stop(input,ctx){','async Stop(input,ctx){await ctx.events.emit({event:"state.changed",data:{scope:"run",version:20}});');
  await installZip(call,await pack(manifest,code,{'components/Widget.tsx':view}));
  await enter(sessionId);
  await frame.getByText('cash 500').click();
  await expect.poll(()=>requests.some(r=>r.path.endsWith('/data/set'))).toBe(true);
  await call('/sessions/'+sessionId+'/threads/main/runs','POST',{input:'hello'});
  await frame.getByText('Okay',{exact:false}).first().waitFor();
  await expect.poll(()=>requests.filter(r=>r.path.endsWith('/world/state/query')).length).toBe(2);
  expect(await frame.getByText('cash 500').count()).toBe(1);
  expect(await frame.getByText('世界状态已更新',{exact:true}).count()).toBe(0);
  expect(errors).toEqual([]);
},25000);
