import {it,expect} from 'vitest';
import {resolve} from 'node:path';
import {browser} from '../fixtures/browser.js';
import {installZip,pack} from '../fixtures/plugins/index.js';

it('replaces only the latest reply using literal text, keeps drafts and records one new formal trace',async()=>{
  const {page,frame,setup,enter,call,model,requests,errors}=await browser(['ok','unicode','hold'],true,resolve('distribution/dist'));
  const {sessionId,runs,session}=await setup();
  await page.addInitScript(()=>localStorage.setItem('sr:appearance',JSON.stringify({id:'warm-white'})));
  await enter(sessionId);
  const action=frame.getByRole('button',{name:'重新生成'});
  await frame.locator('html[data-theme="light"]').waitFor();
  expect(await action.count()).toBe(0);
  const draft=frame.getByLabel('输入消息');
  await draft.fill('第一轮');
  await draft.press('Control+Enter');
  await action.waitFor();
  expect(await action.textContent()).toBe('');
  expect(await action.locator('svg').isVisible()).toBe(true);
  expect(await action.getAttribute('title')).toBe('重新生成');
  await action.hover();
  const tip=frame.getByRole('tooltip');
  await tip.waitFor();
  expect(await tip.innerText()).toBe('重新生成');
  expect(await action.getAttribute('title')).toBe('');
  await draft.hover();
  await tip.waitFor({state:'hidden'});
  expect(await action.getAttribute('title')).toBe('重新生成');
  const panel=page.getByRole('button',{name:'会话面板',exact:true});
  await panel.click();
  await page.getByRole('tab',{name:'观测'}).click();
  await page.getByRole('switch',{name:'观测模式'}).click();
  await panel.click();
  const text='/照常发送\n  保留空格';
  await draft.fill('/'+text);
  await draft.press('Control+Enter');
  await frame.getByText('去🏠吃饭').waitFor();
  await expect.poll(()=>action.count()).toBe(1);
  const before=await call(runs);
  await draft.fill('下一轮的草稿');
  if(process.env.SR_REGEN_SHOTS){
    await page.waitForTimeout(400);
    await page.screenshot({path:process.env.SR_REGEN_SHOTS+'/desktop.png'});
  }
  await action.click();
  await frame.getByLabel('停止生成').waitFor();
  expect(await action.count()).toBe(0);
  await expect.poll(()=>model.requests.length).toBe(3);
  model.release();
  await action.waitFor();
  const after=await call(runs);
  expect(after.items).toHaveLength(3);
  expect(after.items.slice(1)).toEqual(before.items.slice(1));
  expect(after.items[0].messages[0].content).toBe(text);
  expect(after.items[0].id).not.toBe(before.items[0].id);
  expect(after.items[0].messages[0].id).not.toBe(before.items[0].messages[0].id);
  expect(model.requests[2]!.payload.messages).toEqual(model.requests[1]!.payload.messages);
  expect(model.requests[2]!.payload.messages.filter(m=>m.role==='user'&&m.content===text)).toHaveLength(1);
  expect(await frame.getByText('去🏠吃饭').count()).toBe(0);
  expect(await draft.textContent()).toBe('下一轮的草稿');
  expect(requests.filter(r=>r.path===runs+'/tail'&&r.method==='DELETE')).toHaveLength(1);
  await expect.poll(async()=>(await call(session+'/traces')).items.map((v:{executionId:string})=>v.executionId))
    .toEqual([after.items[0].id,before.items[0].id]);
  expect(await page.evaluate(id=>sessionStorage.getItem('sr:recovery:'+id),sessionId)).toBeNull();
  expect(errors).toEqual([]);
},35000);

it('regenerates after cancel with no text, provider failure and interrupted output on a narrow stage',async()=>{
  const {page,frame,setup,enter,call,model}=await browser(['delay','failed','partial','ok'],true,resolve('distribution/dist'));
  const {sessionId,runs}=await setup();
  await page.setViewportSize({width:390,height:760});
  await page.addInitScript(()=>localStorage.setItem('sr:appearance',JSON.stringify({id:'neutral-gray'})));
  await enter(sessionId);
  await frame.locator('html[data-theme="dark"]').waitFor();
  const draft=frame.getByLabel('输入消息');
  await draft.fill('继续');await draft.press('Control+Enter');
  await expect.poll(()=>model.requests.length).toBe(1);
  await frame.getByLabel('停止生成').click();
  const action=frame.getByRole('button',{name:'重新生成'});
  await action.waitFor();
  expect(await frame.getByLabel('复制本轮正文').last().isDisabled()).toBe(true);
  if(process.env.SR_REGEN_SHOTS)await page.screenshot({path:process.env.SR_REGEN_SHOTS+'/mobile.png'});
  for(let i=2;i<=4;i++){
    const first=(await call(runs)).items[0].id;
    await action.click();
    await expect.poll(()=>model.requests.length).toBe(i);
    await action.waitFor();
    const history=await call(runs);
    expect(history.items).toHaveLength(2);
    expect(history.items[0].id).not.toBe(first);
    expect(await draft.locator('.cm-line').innerText()).not.toContain('继续');
  }
  expect((await call(runs)).items[0].status).toBe('completed');
},35000);

it('confirms regeneration for a turn with tools, uses the selected preset and keeps plugin state',async()=>{
  const {frame,setup,enter,call,model}=await browser(['note','ok','unicode']);
  const {sessionId,runs}=await setup();
  await installZip(call,await pack());
  await call(runs,'POST',{input:'go',agentId:'plugin:demo/test#story'});
  await enter(sessionId);
  const action=frame.locator('.sr-turn-actions').getByRole('button',{name:'重新生成'});
  await action.click();
  const dialog=frame.getByRole('dialog');
  await dialog.getByText('将重新生成本轮叙事和叙事状态。',{exact:true}).waitFor();
  expect(await dialog.locator('button:focus').count()).toBe(0);
  await dialog.getByRole('button',{name:'取消'}).click();
  await dialog.waitFor({state:'hidden'});
  expect(await action.evaluate(el=>el.matches(':focus'))).toBe(false);
  expect((await call(runs)).items[0].tools).toHaveLength(1);
  await action.click();await dialog.getByRole('button',{name:'重新生成'}).click();
  await frame.getByText('去🏠吃饭').waitFor();
  const latest=(await call(runs)).items[0];
  expect(latest.agentId).toBe('narrative');
  expect(latest.tools).toHaveLength(0);
  expect(model.requests[2]!.payload.messages.some(m=>m.role==='tool')).toBe(false);
  expect((await call('/plugins/demo/test/data/get','POST',{key:'k',scope:'notes',scopeId:sessionId})).version).toBe(1);
},30000);

it('protects an existing draft after admission failure and restores slash input literally across reload',async()=>{
  const {page,frame,setup,enter,call,model}=await browser(['ok'],false);
  const {sessionId,runs}=await setup();
  await call(runs,'POST',{input:'/not-a-command'});
  await enter(sessionId);
  const draft=frame.getByLabel('输入消息');
  await draft.fill('仍在编辑');
  await page.route('**'+runs,route=>route.fulfill({status:409,headers:{'Access-Control-Allow-Origin':'*'},
    json:{success:false,errorCode:'THREAD_BUSY'}}),{times:1});
  await frame.getByRole('button',{name:'重新生成'}).click();
  const retrieve=frame.getByRole('button',{name:'取回上一条输入'});
  await retrieve.waitFor();
  await frame.getByText(/已有正在执行的任务/).waitFor();
  expect((await call(runs)).items).toHaveLength(1);
  expect(await draft.textContent()).toBe('仍在编辑');
  await retrieve.click();
  const dialog=frame.getByRole('dialog');
  expect(await dialog.locator('textarea').inputValue()).toBe('/not-a-command');
  await dialog.getByRole('button',{name:'关闭'}).click();
  await page.reload();await retrieve.waitFor();
  expect(await draft.textContent()).toBe('仍在编辑');
  await draft.fill('');await retrieve.click();
  await expect.poll(()=>draft.textContent()).toBe('//not-a-command');
  await retrieve.waitFor({state:'hidden'});
  expect(model.requests).toHaveLength(1);
},25000);

it('keeps recovery pending when the response is lost, without automatically sending again',async()=>{
  const {page,frame,setup,enter,call,model}=await browser(['ok','unicode'],false);
  const {sessionId,runs}=await setup();
  await call(runs,'POST',{input:'不能丢失的输入'});
  await enter(sessionId);
  await page.route('**'+runs,async route=>{
    await route.fetch();
    await route.abort();
  },{times:1});
  await frame.getByRole('button',{name:'重新生成'}).click();
  await frame.getByText(/请先核对历史/).waitFor();
  await frame.getByText('去🏠吃饭').waitFor();
  expect(await frame.getByLabel('输入消息').textContent()).not.toContain('不能丢失的输入');
  await page.reload();await frame.getByText(/请先核对历史/).waitFor();
  await frame.getByRole('button',{name:'丢弃恢复备份'}).click();
  await frame.getByText(/请先核对历史/).waitFor({state:'hidden'});
  expect(model.requests).toHaveLength(2);
},25000);

it('does not delete without a saved copy, handles a busy thread and refills an empty composer on rejection',async()=>{
  const {page,frame,setup,enter,call,model,requests}=await browser(['ok'],false);
  const {sessionId,runs}=await setup();
  const {runId}=await call(runs,'POST',{input:'/原文'});
  await page.addInitScript(()=>{
    const original=Storage.prototype.setItem;
    let once=true;
    Storage.prototype.setItem=function(key,value){
      if(once&&key.startsWith('sr:recovery:')){
        once=false;
        throw new DOMException('quota','QuotaExceededError');
      }
      original.call(this,key,value);
    };
  });
  await enter(sessionId);
  const action=frame.getByRole('button',{name:'重新生成'});
  await action.click();
  await frame.getByText(/无法备份原文/).waitFor();
  expect(requests.some(r=>r.method==='DELETE')).toBe(false);
  const refused={status:409,headers:{'Access-Control-Allow-Origin':'*'},json:{success:false,errorCode:'THREAD_BUSY'}};
  await page.route('**'+runs+'/tail',route=>route.fulfill(refused),{times:1});
  await action.click();
  await frame.getByText(/删除失败/).waitFor();
  expect((await call(runs)).items[0].id).toBe(runId);
  expect(requests.filter(r=>r.method==='POST'&&r.path===runs)).toHaveLength(0);
  await page.route('**'+runs,route=>route.fulfill(refused),{times:1});
  await action.click();
  const draft=frame.getByLabel('输入消息');
  await expect.poll(()=>draft.textContent()).toBe('//原文');
  expect((await call(runs)).items).toHaveLength(1);
  await page.reload();await draft.waitFor();
  expect(await draft.textContent()).toBe('//原文');
  expect(await frame.getByRole('button',{name:'取回上一条输入'}).count()).toBe(0);
  expect(model.requests).toHaveLength(1);
},25000);
