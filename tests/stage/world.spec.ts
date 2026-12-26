import {narrative} from '../fixtures/world-provider/narrative.js';
import {it,expect} from 'vitest';
import {browser,bundle} from '../fixtures/browser.js';
import {textConfig} from '../fixtures/model-credentials.js';
import {installZip,pack,manifest,script} from '../fixtures/plugins/index.js';
import {choice,runCard} from '../fixtures/world.js';
import {createThreads,openDatabase} from '@sillyrealms/server/testing';

it('loads both driving lessons with their bundled scene and restores saved selection',async()=>{
  const {page,frame,enter,call,requests,errors}=await browser([]);
  await call('/api-model-configs','POST',textConfig);
  const {id:worldId}=await call('/worlds/import','POST',await bundle('driving'));
  for(const openingId of ['harbor','s-course']){
    const {sessionId}=await call('/world-sessions','POST',{worldId,openingId,userCharacterId:'brother'});
    await enter(sessionId);
    await frame.locator('.drive-scene canvas').waitFor();
    await frame.locator('.drive-tag').filter({hasText:openingId==='harbor'?'泊入':'S'}).waitFor();
    await page.reload();
    await frame.locator('.drive-scene canvas').waitFor();
    expect(requests.some(r=>r.path==='/sessions/'+sessionId+'/world/state/query')).toBe(true);
  }
  expect(errors).toEqual([]);
},60000);

it('unmounts the driving overlay without stopping the accepted turn, draft or platform dictation',async()=>{
  const {page,frame,enter,call,requests,model,errors}=await browser(['hold']);
  await page.addInitScript(`window.SpeechRecognition=class{
    start(){window.finish=()=>this.onresult?.({results:[[{transcript:'慢一点'}]]})}
    abort(){window.finish=null}
  }`);
  const path='/agent-definitions/items/narrative',standard=await call(path);
  await call(path,'PUT',{definition:narrative,expectedRevision:standard.revision});
  await call('/api-model-configs','POST',textConfig);
  const {id:worldId}=await call('/worlds/import','POST',await bundle('driving'));
  const {sessionId}=await call('/world-sessions','POST',{worldId,openingId:'harbor',userCharacterId:'brother'});
  await enter(sessionId);
  const session='/sessions/'+sessionId,draft=frame.getByLabel('输入消息');
  const toggle=page.getByRole('switch',{name:'练车界面'});
  const scene=frame.locator('.drive-scene canvas');
  await scene.waitFor();
  await frame.getByRole('dialog',{name:'这次练车的小禾'}).waitFor();
  await draft.click();
  await draft.fill('提醒小禾');await draft.press('Control+Enter');
  try{
    await expect.poll(()=>model.requests.length).toBe(1);
    const before=await call(session);
    expect(before.main.activeRun).toBeTruthy();
    await draft.fill('下一句');
    await draft.evaluate(el=>el.setAttribute('data-original','true'));
    await page.getByRole('button',{name:'会话面板',exact:true}).click();
    await toggle.click();
    await scene.waitFor({state:'detached'});
    expect((await call(session)).main.activeRun).toEqual(before.main.activeRun);
    expect(await draft.getAttribute('data-original')).toBe('true');
    expect(await draft.textContent()).toContain('下一句');
  }finally{model.release();}
  await expect.poll(async()=>(await call(session)).main.activeRun).toBeNull();
  const queries=()=>requests.filter(r=>r.path===session+'/world/state/query').length;
  const previous=queries();
  await toggle.click();
  await scene.waitFor();
  await expect.poll(queries).toBeGreaterThan(previous);
  const panel=page.getByRole('button',{name:'会话面板',exact:true});
  await panel.click();
  await frame.getByLabel('开始语音输入').click();
  await page.waitForFunction('typeof window.finish==="function"');
  await panel.click();
  await toggle.click();
  await scene.waitFor({state:'detached'});
  await page.evaluate('window.finish()');
  await expect.poll(()=>draft.textContent()).toContain('慢一点');
  expect(model.requests).toHaveLength(1);
  expect(requests.filter(r=>r.path.endsWith('/stop'))).toHaveLength(0);
  expect(errors).toEqual([]);
},45000);


const ledger=`
import {useState} from 'react'
import {useSRState,useSRSession,useSRStateAPI} from '@sillyrealms/sdk'
function Balance(){
  const money=useSRState('money',{scope:'run'}),state=useSRStateAPI()
  const [edit,begin]=useState(null),[result,setResult]=useState('')
  const {runId,version,exists,loading,error,value}=money
  const save=async()=>{try{
    await state.update({scope:'run',runId:edit.runId,expectedVersion:edit.version},[{path:'money',value:Number(edit.text)},{path:'bag.items[0].count',value:10}])
    setResult('saved')
  }catch{setResult('conflict')}}
  return <div>
    <output data-money={JSON.stringify([value,runId,version,exists,loading,!!error])}/>
    <button onClick={()=>begin({runId,version,text:'400'})}>edit money</button>
    {edit&&<><input aria-label="money draft" value={edit.text} onChange={e=>begin({...edit,text:e.target.value})}/>
    <button onClick={save}>save batch</button></>}
    <button onClick={()=>money.set(1).then(()=>setResult('changed'),()=>setResult('blocked'))}>single edit</button>
    <span data-edit={result}/>
  </div>
}
function Bag(){
  const count=useSRState('bag.items[0].count',{scope:'run'})
  const closed=useSRState('marketClosed',{scope:'run'})
  const id=useSRState('stallId',{scope:'run'})
  return <output data-bag={JSON.stringify([count.value,closed.value,id.value])}/>
}
export default function Panel(){
  const session=useSRSession()
  const money=useSRState('money',{scope:'run',runId:session.latestRunId})
  const bag=useSRState('bag',{scope:'run'})
  const unsupported=useSRState('money',{scope:'run',threadId:'side'})
  return <><Balance/><Bag/><output data-latest={JSON.stringify([money.value,money.runId,money.exists,money.loading])}
    data-side={JSON.stringify([!!unsupported.error,unsupported.exists,unsupported.runId])}
    data-null={JSON.stringify([bag.value===null,bag.exists])}/></>
}`;
it('batches run fields, keeps a stale draft and distinguishes latest state from latest run across tabs',async()=>{
  const {page,frame,call,enter,model,requests,errors,options}=await browser(['ok','ok']);
  await call('/api-model-configs','POST',textConfig);
  await call('/worlds/import','POST',runCard());
  await installZip(call,await pack(manifest,script,{'components/Widget.tsx':ledger}));
  const {sessionId}=await call('/world-sessions','POST',choice);
  const s='/sessions/'+sessionId,runs=s+'/threads/main/runs',state=s+'/world/state/';
  const path='/agent-definitions/items/narrative',preset=await call(path);
  const copy=await call(path+'/copy','POST',{definition:{...preset.definition,plugins:{'sillyrealms/world':{enabled:false}}}});
  await call(s,'PATCH',{agentId:copy.definition.id,expectedAgentId:'narrative'});
  const opening=(await call(runs)).items[0].id;
  const queries=()=>requests.filter(r=>r.path===state+'query');
  const money=async()=>JSON.parse((await frame.locator('[data-money]').getAttribute('data-money'))!);
  const bag=async()=>JSON.parse((await frame.locator('[data-bag]').getAttribute('data-bag'))!);
  await enter(sessionId);
  await expect.poll(money).toEqual([500,opening,1,true,false,false]);
  await expect.poll(bag).toEqual([0,true,'001']);
  await expect.poll(()=>frame.locator('[data-side]').getAttribute('data-side')).toBe('[true,false,null]');
  expect(queries()).toHaveLength(2);
  const other=await page.context().newPage();
  await other.goto(page.url());
  const mirror=other.frameLocator('iframe').locator('[data-money]');
  await expect.poll(()=>mirror.getAttribute('data-money')).toBe(JSON.stringify(await money()));
  await frame.getByText('edit money',{exact:true}).click();
  await frame.getByText('save batch').click();
  await expect.poll(money).toEqual([400,opening,2,true,false,false]);
  await expect.poll(bag).toEqual([10,true,'001']);
  await expect.poll(()=>mirror.getAttribute('data-money')).toBe(JSON.stringify(await money()));
  await other.close();
  expect(queries()).toHaveLength(4);
  expect(requests.filter(r=>r.path.startsWith(runs+'/'))).toEqual([]);
  await frame.getByLabel('money draft').fill('377');
  let stale=true;
  await page.route('**/world/state/query',async route=>{
    if(!stale||route.request().method()!=='POST'||route.request().postDataJSON().target.runId)return route.continue();
    stale=false;
    const response=await route.fetch(),body=await response.json();
    for(const field of body.data){
      field.version=2;
      if(field.path==='marketClosed')field.value=true;
    }
    await route.fulfill({response,json:body});
  });
  await call(state+'update','POST',{target:{scope:'run',runId:opening,expectedVersion:2},updates:[{path:'marketClosed',value:false},{path:'stallId',value:''}]});
  await expect.poll(bag).toEqual([10,false,'']);
  expect(stale).toBe(false);
  expect(queries()).toHaveLength(7);
  await frame.getByText('save batch').click();
  await frame.locator('[data-edit="conflict"]').waitFor({state:'attached'});
  expect(await frame.getByLabel('money draft').inputValue()).toBe('377');
  expect(model.requests).toHaveLength(0);
  const b=await call(runs,'POST',{input:'no world'});
  await expect.poll(()=>frame.locator('[data-latest]').getAttribute('data-latest')).toBe('[null,null,false,false]');
  await expect.poll(money).toEqual([400,opening,3,true,false,false]);
  await frame.getByText('single edit').click();
  await frame.locator('[data-edit="blocked"]').waitFor({state:'attached'});
  const c=await call(runs,'POST',{input:'another'});
  const db=openDatabase({root:options.dataRoot,file:'application.sqlite'});
  try{
    createThreads(db).runData({sessionId,threadId:'main'},c.runId,'world').set('state',{values:{bag:null}});
  }finally{db.close();}
  await page.reload();
  await expect.poll(money).toEqual([null,c.runId,1,false,false,false]);
  await expect.poll(()=>frame.locator('[data-null]').getAttribute('data-null')).toBe('[true,true]');
  await call(runs+'/tail','DELETE');
  await expect.poll(money).toEqual([400,opening,3,true,false,false]);
  expect((await call(runs)).items[0].id).toBe(b.runId);
  const next=await call('/world-sessions','POST',choice);
  await enter(next.sessionId);
  await expect.poll(async()=>(await money())[0]).toBe(500);
  expect(model.requests).toHaveLength(2);
  expect(errors).toEqual([]);
},40000);

it('shows the story first and refreshes the original transaction only after settlement',async()=>{
  const {response}=await import('../fixtures/model-server.js');
  const reply=response('{"updates":[{"path":"money","value":400},{"path":"bag.items[0].count","value":10}]}');
  const {frame,page,call,enter,model,requests,errors}=await browser(['ok',reply]);
  const path='/agent-definitions/items/narrative';
  await call(path,'PUT',{definition:narrative,expectedRevision:(await call(path)).revision});
  await call('/api-model-configs','POST',textConfig);
  await call('/worlds/import','POST',runCard());
  await installZip(call,await pack(manifest,script,{'components/Widget.tsx':ledger}));
  const {sessionId}=await call('/world-sessions','POST',choice);
  await enter(sessionId);
  const read=async()=>JSON.parse((await frame.locator('[data-money]').getAttribute('data-money'))!);
  await expect.poll(async()=>(await read())[0]).toBe(500);
  const draft=frame.getByLabel('输入消息');
  await draft.fill('buy');await draft.press('Control+Enter');
  await reply.received;
  await frame.getByText('Okay',{exact:false}).first().waitFor();
  await draft.fill('next');
  expect((await read())[0]).toBe(500);
  const notice=frame.getByText('世界状态已更新',{exact:true});
  expect(await notice.count()).toBe(0);
  const before=requests.filter(r=>r.path.includes('/runs/')).length;
  reply.release();
  await notice.waitFor();
  expect(await notice.count()).toBe(1);
  await expect.poll(async()=>(await read())[0]).toBe(400);
  await expect.poll(()=>frame.locator('[data-bag]').getAttribute('data-bag')).toBe('[10,true,"001"]');
  expect(await draft.textContent()).toContain('next');
  expect(requests.filter(r=>r.path.includes('/runs/'))).toHaveLength(before);
  await page.reload();
  await expect.poll(async()=>(await read())[0]).toBe(400);
  expect(model.requests).toHaveLength(2);
  expect(errors).toEqual([]);
},30000);

it('settles the inn bill and stock together, then restores the opening ledger on tail deletion',async()=>{
  const {response}=await import('../fixtures/model-server.js');
  const story=response('鸟儿端上两碗米饭和一盘炒青菜。熟客吃罢，付了三十文，夸今日的菜好。');
  story.release();
  const reply=response(JSON.stringify({updates:[
    {path:'money',value:530},{path:'orders',value:[]},{path:'inventory[0].count',value:10},
    {path:'inventory[1].count',value:5},{path:'reputation',value:61},
  ]}));
  const {frame,page,call,enter,model,errors}=await browser([story,reply]);
  const path='/agent-definitions/items/narrative';
  await call(path,'PUT',{definition:narrative,expectedRevision:(await call(path)).revision});
  await call('/api-model-configs','POST',textConfig);
  const {id:worldId}=await call('/worlds/import','POST',await bundle('inn'));
  const {sessionId}=await call('/world-sessions','POST',{worldId,openingId:'morning-service',userCharacterId:'keeper'});
  const runs='/sessions/'+sessionId+'/threads/main/runs';
  const ledger=frame.getByRole('region',{name:'饭馆账本'});
  await enter(sessionId);
  await ledger.waitFor();
  await ledger.getByText('米饭两碗、炒青菜一盘').waitFor();
  await ledger.getByText('麻婆豆腐一盘').waitFor();
  await ledger.getByText('500',{exact:true}).waitFor();
  expect(await ledger.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  expect(model.requests).toHaveLength(0);
  const draft=frame.getByLabel('输入消息');
  await draft.fill('把饭菜上齐，收三十文。');await draft.press('Control+Enter');
  await reply.received;
  await frame.getByText(story.text,{exact:false}).first().waitFor();
  await ledger.getByText('500',{exact:true}).waitFor();
  reply.release();
  await ledger.getByText('530',{exact:true}).waitFor();
  await ledger.getByText('61',{exact:true}).waitFor();
  await ledger.getByText('眼下没有未结的单子。').waitFor();
  await ledger.getByRole('button',{name:'粮柜'}).click();
  await ledger.getByText('10 碗').waitFor();
  await ledger.getByText('5 份').waitFor();
  await page.setViewportSize({width:390,height:844});
  await enter(sessionId);
  await frame.getByRole('button',{name:'展开右侧栏'}).click();
  await ledger.waitFor();
  await ledger.getByRole('button',{name:'粮柜'}).click();
  await ledger.getByText('10 碗').waitFor();
  expect(await ledger.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  await call(runs+'/tail','DELETE');
  await ledger.getByText('500',{exact:true}).waitFor();
  await ledger.getByText('12 碗').waitFor();
  await ledger.getByRole('button',{name:'堂口'}).click();
  await ledger.getByText('熟客桌').waitFor();
  expect(model.requests).toHaveLength(2);
  expect(errors).toEqual([]);
},35000);
