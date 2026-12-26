import {expect,it} from 'vitest';
import type {Locator} from 'playwright';
import {browser,shippedCommandCount} from '../fixtures/browser.js';
import {textConfig} from '../fixtures/model-credentials.js';
import {choice} from '../fixtures/world.js';
import {resolve} from 'node:path';
import {commandPack} from '../fixtures/plugins/command.js';
import {installZip,storyPack,storyId,pack} from '../fixtures/plugins/index.js';

it.each([
  ['zh-CN','会话面板','观测','世界引擎'],
  ['en','Session panel','Observations','World Engine'],
  ['ja','セッションパネル','観測','ワールドエンジン'],
])('identifies the built-in world handler by its localized name and stable ID in %s',async(locale,panelName,tab,name)=>{
  const {page,setup,call,webOrigin,errors}=await browser(['ok']);
  const {sessionId,runs}=await setup();
  await call('/app-settings','PATCH',{locale});
  await call(runs,'POST',{input:'开门'},{'X-SR-Trace':'1'});
  await page.goto(webOrigin+'/?sessionId='+sessionId);
  await page.getByRole('button',{name:panelName,exact:true}).click();
  await page.getByRole('tab',{name:tab,exact:true}).click();
  await page.locator('#session-observe').click();
  const record=page.locator('#session-panel article').first();
  await record.getByRole('button').first().click();
  await record.getByRole('button',{name:/run\.completed/}).click();
  await record.getByText(name+'(sillyrealms/world)',{exact:true}).waitFor();
  expect(errors).toEqual([]);
},20000);

it('keeps JSON roots expanded while nested values can be folded',async()=>{
  const {page,setup,call,enter,errors}=await browser(['ok']);
  const {sessionId,runs}=await setup();
  await call(runs,'POST',{input:'查看正文'},{'X-SR-Trace':'1'});
  await enter(sessionId);
  await page.getByRole('button',{name:'会话面板',exact:true}).click();
  await page.getByRole('tab',{name:'观测'}).click();
  await page.getByRole('switch',{name:'观测模式'}).click();
  const panel=page.locator('#session-panel');
  await panel.locator('article').getByRole('button').first().click();
  await panel.getByRole('button',{name:/模型请求 #1/}).click();
  const dialog=page.getByRole('dialog');
  const payload=dialog.locator('pre');
  await dialog.getByRole('button',{name:'原始请求'}).click();
  await expect.poll(()=>payload.innerText()).toContain('查看正文');
  expect(await payload.locator(':scope > button').count()).toBe(0);
  const messages=payload.getByRole('button',{name:/messages/});
  await messages.click();
  expect(await payload.innerText()).not.toContain('查看正文');
  await messages.click();
  expect(await payload.innerText()).toContain('查看正文');
  await dialog.getByRole('button',{name:'原始响应'}).click();
  await expect.poll(()=>payload.innerText()).toMatch(/^\[/);
  expect(await payload.locator(':scope > button').count()).toBe(0);
  expect(errors).toEqual([]);
},25000);

it('shows partial failure and loads the failed plugin exception only on demand',async()=>{
  const {page,webOrigin,enter,call,requests,errors}=await browser(['ok','unchanged'],true,resolve('distribution/dist'));
  await call('/api-model-configs','POST',textConfig);
  const {sessionId}=await call('/world-sessions','POST',{worldId:'sr-world-xiaofanguan',openingId:'morning-service',userCharacterId:'keeper'});
  const runs='/sessions/'+sessionId+'/threads/main/runs';
  for(const [name,body] of [['Broken',"throw Error('目标不存在 token=private-hook-value')"],['Peer','return {deny:true}']] as const){
    const meta={specVersion:"0.1",id:'test/'+name.toLowerCase(),name,version:'1.0.0',
      runtime:{entry:'quickjs',path:'runtime/main.js',hooks:['Stop']}};
    await installZip(call,await pack(meta,'({hooks:{async Stop(){'+body+'}}})'));
  }
  expect((await call(runs,'POST',{input:'test'},{'X-SR-Trace':'1'})).status).toBe('completed');
  await page.goto(webOrigin);
  const reads=()=>requests.filter(r=>r.path.includes('part=error')).length;
  for(const [id,width] of [['warm-white',1360],['neutral-gray',390]] as const){
    await page.setViewportSize({width,height:840});
    await page.evaluate(id=>localStorage.setItem('sr:appearance',JSON.stringify({id})),id);
    const before=reads();
    await enter(sessionId);
    expect(await page.locator('html').getAttribute('data-theme-id')).toBe(id);
    await page.getByRole('button',{name:'会话面板',exact:true}).click();
    await page.getByRole('tab',{name:'观测'}).click();
    const info=page.getByRole('button',{name:'观测模式说明'});
    const tip=page.getByRole('tooltip');
    if(width===390)await info.click();else await info.hover();
    await tip.waitFor();
    expect(await tip.innerText()).toBe('开启后记录执行链路。服务重启后保留本会话的开关状态，清空观测记录。');
    const bounds=(await tip.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(8);
    expect(bounds.x+bounds.width).toBeLessThanOrEqual(width-8);
    await page.keyboard.press('Escape');
    await tip.waitFor({state:'hidden'});
    if(width===1360){
      await page.getByRole('switch',{name:'观测模式'}).focus();
      await page.keyboard.press('Shift+Tab');
      await tip.waitFor();
      await page.keyboard.press('Tab');
      await tip.waitFor({state:'hidden'});
    }
    const gate=page.getByRole('switch',{name:'观测模式'});
    expect(await gate.getAttribute('aria-checked')).toBe(width===1360?'false':'true');
    if(width===1360)await gate.click();
    const panel=page.locator('#session-panel');
    await panel.locator('article').getByRole('button').first().click();
    await panel.getByRole('button',{name:/Stop.*部分失败/}).click();
    await panel.locator('summary').filter({hasText:/Peer.*完成/}).waitFor();
    const handler=panel.locator('summary').filter({hasText:/Broken.*失败/});
    await handler.click();
    expect(await handler.textContent()).toContain('Broken(test/broken)');
    expect(await handler.evaluate(el=>{
      const label=el.querySelector('span')!.getBoundingClientRect(),status=el.querySelector('small')!.getBoundingClientRect();
      return label.right<=status.left && Math.abs(label.y-status.y)<2;
    })).toBe(true);
    expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
    expect(reads()).toBe(before);
    await panel.getByRole('button',{name:'异常',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'Broken'});
    await expect.poll(()=>dialog.locator('pre').innerText()).toContain('目标不存在 token=***');
    expect(await dialog.innerText()).not.toContain('private-hook-value');
    expect(reads()).toBe(before+1);
    expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
  }
  expect(errors).toEqual([]);
},30000);

async function checkSummary(header:Locator){
  const layout=await header.evaluate(el=>{
    const first=[...el.querySelectorAll('time,[data-tag],[data-status]')].map(node=>node.getBoundingClientRect());
    const usage=el.querySelector('small')!,id=el.lastElementChild!;
    const second=usage.getBoundingClientRect(),third=id.getBoundingClientRect();
    const singleLine=(node:typeof el)=>{
      const text=el.ownerDocument.createRange();
      text.selectNodeContents(node);
      const rects=[...text.getClientRects()];
      return rects.length>0&&rects.every(r=>r.top===rects[0]!.top);
    };
    return {
      aligned:first.length===5&&first.every((box,i)=>box.width>0&&(!i||box.left>=first[i-1]!.right)
        &&Math.abs(box.top+box.height/2-first[0]!.top-first[0]!.height/2)<1&&box.bottom<second.top),
      usage:singleLine(usage)&&second.left===third.left&&second.bottom<third.top,
      id:singleLine(id)&&/^[0-9a-f-]{36}$/.test(id.textContent??''),
      fits:el.scrollWidth<=el.clientWidth
    };
  });
  expect(layout).toEqual({aligned:true,usage:true,id:true,fits:true});
}

it('observes platform and plugin calls, restores the switch and resets page-local details',async()=>{
  const {page,frame,enter,call,requests,errors}=await browser(['ok','unicode','unchanged','ok','unchanged','ok','unchanged'],true,resolve('distribution/dist'));
  await page.setViewportSize({width:1360,height:860});
  await installZip(call,await commandPack());

  await call('/api-model-configs','POST',textConfig);
  const {sessionId}=await call('/world-sessions','POST',{worldId:'sr-world-xiaofanguan',openingId:'morning-service',userCharacterId:'keeper'});
  if(process.env.SR_TRACE_THEME)await page.addInitScript(id=>localStorage.setItem('sr:appearance',JSON.stringify({id})),process.env.SR_TRACE_THEME);
  await enter(sessionId);
  const toggle=page.getByRole('button',{name:'会话面板',exact:true});
  const tab=page.getByRole('tab',{name:'观测'});
  const gate=page.getByRole('switch',{name:'观测模式'});
  const rows=page.locator('#session-panel article');
  const panel=page.locator('#session-panel');
  const categories=panel.getByRole('navigation',{name:'发起方'}).getByRole('button');
  const reads=()=>requests.filter(r=>r.path.includes('/traces'));
  const bodies=()=>reads().filter(r=>r.path.includes('/payload'));
  const draft=frame.getByLabel('输入消息');
  await toggle.click();await tab.click();
  expect(await gate.getAttribute('aria-checked')).toBe('false');
  expect(reads()).toHaveLength(0);
  await gate.click();
  await panel.getByText('暂无执行记录').waitFor();
  await toggle.click();await panel.waitFor({state:'hidden'});
  const initial=reads().length;
  await expect.poll(()=>frame.getByLabel('命令',{exact:true}).getAttribute('data-command-count')).toBe(String(shippedCommandCount+1));
  await draft.fill('/probe');await draft.press('Control+Enter');
  await frame.getByRole('tab',{name:'临时指令',exact:true}).click();
  await frame.getByText('结果 Okay',{exact:false}).first().waitFor();
  await expect.poll(async()=>(await call('/sessions/'+sessionId+'/traces')).items.length).toBe(1);
  expect(reads()).toHaveLength(initial);
  await toggle.click();
  await expect.poll(()=>rows.count()).toBe(1);
  const header=rows.first().getByRole('button').first();
  const mode=header.locator('[data-tag=mode]');
  expect(await mode.innerText()).toBe('execute');
  expect(await header.innerText()).not.toContain('临时指令');
  await draft.fill('准备营业');await draft.press('Control+Enter');
  await expect.poll(()=>categories.allTextContents()).toEqual(['平台输入 1','临时指令 1','世界组件 1']);
  await expect.poll(()=>mode.innerText()).toBe('run');
  expect(await rows.count()).toBe(1);
  await draft.fill('继续营业');await draft.press('Control+Enter');
  await expect.poll(()=>rows.count()).toBe(2);
  await expect.poll(()=>rows.first().innerText()).toContain('完成');
  await expect.poll(()=>categories.allTextContents()).toEqual(['平台输入 2','临时指令 1','世界组件 2']);
  expect(await categories.first().getAttribute('aria-pressed')).toBe('true');
  expect(reads().filter(r=>r.path.includes('/traces?')).every(r=>r.path.includes('source='))).toBe(true);
  const tags=rows.first().locator('[data-tag]');
  expect(await tags.evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().height))).toEqual([22,22,22]);
  const backgrounds=await tags.evaluateAll(nodes=>nodes.map(n=>n.ownerDocument.defaultView!.getComputedStyle(n).backgroundColor));
  expect(new Set(backgrounds).size).toBe(3);
  expect(await header.innerText()).not.toContain('平台输入');
  await checkSummary(header);
  await page.setViewportSize({width:348,height:800});
  await expect.poll(async()=>(await panel.boundingBox())?.width).toBe(300);
  await checkSummary(header);
  if(process.env.SR_TRACE_SHOTS)await panel.screenshot({path:process.env.SR_TRACE_SHOTS+'/narrow.png',animations:'disabled'});
  await page.setViewportSize({width:1360,height:860});
  await page.getByRole('complementary',{name:'会话面板'}).waitFor();
  expect(bodies()).toHaveLength(0);
  await rows.first().getByRole('button').first().click();
  await panel.getByText('上下文组装').waitFor();
  expect(await panel.getByText(/支持的 Hook/).count()).toBe(0);
  await panel.getByRole('button',{name:/PreModelRequest/}).click();
  await panel.getByText('查看 Hook 输入').waitFor();
  expect(bodies()).toHaveLength(0);
  if(process.env.SR_TRACE_SHOTS)await page.waitForTimeout(400);
  if(process.env.SR_TRACE_SHOTS)await page.screenshot({path:process.env.SR_TRACE_SHOTS+'/desktop.png'});
  await panel.getByRole('button',{name:/模型请求 #1/}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByRole('button',{name:'原始请求'}).click();
  await expect.poll(()=>dialog.locator('pre').innerText()).toContain('准备营业');
  const fold=dialog.locator('pre').getByRole('button',{name:/messages/});
  await fold.click();
  expect(await fold.getAttribute('aria-expanded')).toBe('false');
  expect(await dialog.locator('pre').innerText()).not.toContain('继续营业');
  await fold.click();
  expect(await dialog.locator('pre').innerText()).toContain('继续营业');
  await dialog.getByRole('button',{name:'原始文本'}).click();
  expect(await fold.count()).toBe(0);
  expect(JSON.parse(await dialog.locator('pre').innerText()).messages.at(-1).content).toContain('继续营业');
  await dialog.getByRole('button',{name:'格式化 JSON'}).click();
  expect(bodies().some(r=>r.path.includes('part=response'))).toBe(false);
  if(process.env.SR_TRACE_SHOTS)await page.waitForTimeout(400);
  if(process.env.SR_TRACE_SHOTS)await page.screenshot({path:process.env.SR_TRACE_SHOTS+'/request.png'});
  await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
  await panel.getByText('上下文组装').click();
  await dialog.getByRole('button',{name:'最终上下文'}).click();
  await expect.poll(()=>dialog.locator('pre').innerText()).toContain('准备营业');
  await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
  await rows.last().getByRole('button').first().click();
  await expect.poll(()=>panel.locator('article[data-expanded=true]').count()).toBe(1);
  await rows.first().getByRole('button').first().click();
  await panel.getByText('上下文组装').waitFor();
  expect(await panel.getByText('查看 Hook 输入').count()).toBe(0);
  await page.setViewportSize({width:390,height:800});
  await page.getByRole('dialog',{name:'会话面板'}).waitFor();
  expect(await panel.evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
  if(process.env.SR_TRACE_SHOTS)await page.waitForTimeout(400);
  if(process.env.SR_TRACE_SHOTS)await page.screenshot({path:process.env.SR_TRACE_SHOTS+'/mobile.png'});
  await gate.click();
  await expect.poll(()=>rows.count()).toBe(0);
  await gate.click();
  await expect.poll(()=>rows.count()).toBe(2);
  expect(await panel.locator('article[data-expanded=true]').count()).toBe(0);
  await page.reload();
  await frame.getByLabel('输入消息').waitFor();
  await toggle.click();await tab.click();
  expect(await gate.getAttribute('aria-checked')).toBe('true');
  await expect.poll(()=>rows.count()).toBe(2);
  expect(await panel.locator('article[data-expanded=true]').count()).toBe(0);
  await gate.click();
  await expect.poll(()=>gate.getAttribute('aria-checked')).toBe('false');
  await page.reload();
  await draft.waitFor();
  await toggle.click();await tab.click();
  expect(await gate.getAttribute('aria-checked')).toBe('false');
  const response=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/threads/main/runs'));
  await draft.fill('继续');await draft.press('Control+Enter');
  const unobserved=await response;
  expect(unobserved.request().headers()['x-sr-trace']).toBeUndefined();
  await unobserved.finished();
  await gate.click();
  await expect.poll(()=>rows.count()).toBe(2);
  await categories.filter({hasText:/^临时指令 1/}).click();
  await expect.poll(()=>rows.count()).toBe(1);
  expect(await mode.innerText()).toBe('execute');
  expect(await header.innerText()).not.toContain('临时指令');
  await checkSummary(header);
  await categories.filter({hasText:/^世界组件 2/}).click();
  await expect.poll(()=>rows.count()).toBe(2);
  expect(await header.innerText()).not.toContain('世界组件');
  await checkSummary(header);
  for(const locale of ['en','ja']){
    await call('/app-settings','PATCH',{locale});
    await page.reload();
    await page.getByRole('button',{name:locale==='en'?'Session panel':'セッションパネル',exact:true}).click();
    await page.locator('#tab-observations').click();
    expect(await panel.getByRole('switch').getAttribute('aria-checked')).toBe('true');
    await expect.poll(()=>rows.count()).toBe(2);
    expect(await tags.evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().height))).toEqual([22,22,22]);
    await checkSummary(header);
    if(process.env.SR_TRACE_SHOTS)await page.screenshot({path:process.env.SR_TRACE_SHOTS+'/'+locale+'.png'});
  }
  expect(errors).toEqual([]);
},40000);

it('restores observation before the first request after restart and never restores old traces',async()=>{
  const {page,frame,enter,setup,call,restart,requests,errors}=await browser(['ok','ok'],true,resolve('distribution/dist'));
  const {sessionId,session,runs}=await setup();
  const other=await call('/world-sessions','POST',choice);
  const gate=page.getByRole('switch',{name:'观测模式'});
  async function openPanel(){
    await page.getByRole('button',{name:'会话面板',exact:true}).click();
    await page.getByRole('tab',{name:'观测'}).click();
  }
  await enter(sessionId);
  await openPanel();
  await page.route('**'+session,route=>route.fulfill({status:500,json:{success:false,errorCode:'SAVE_FAILED'}}),{times:1});
  await gate.click();
  await page.getByText('操作未确认，请核对后重试').waitFor();
  expect(await gate.getAttribute('aria-checked')).toBe('false');
  await gate.click();
  await expect.poll(()=>gate.getAttribute('aria-checked')).toBe('true');
  await call(runs,'POST',{input:'重启前'},{'X-SR-Trace':'1'});
  await expect.poll(async()=>(await call(session+'/traces')).items.length).toBe(1);
  await enter(other.sessionId);
  await openPanel();
  expect(await gate.getAttribute('aria-checked')).toBe('false');
  await page.goto('about:blank');
  const fresh=await restart();
  requests.length=0;
  await enter(sessionId);
  expect((await fresh.call(session+'/traces')).items).toEqual([]);
  const sent=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith(runs));
  const draft=frame.getByLabel('输入消息');
  await draft.fill('重启后');await draft.press('Control+Enter');
  const response=await sent;
  expect(response.request().headers()['x-sr-trace']).toBe('1');
  await response.finished();
  expect(requests.some(r=>r.path.includes('/traces'))).toBe(false);
  await openPanel();
  expect(await gate.getAttribute('aria-checked')).toBe('true');
  await expect.poll(()=>page.locator('#session-panel article').count()).toBe(1);
  expect(errors).toEqual([]);
},30000);

async function observePlugin(answers:Parameters<typeof browser>[0]){
  const {setup,call,enter,page,requests,errors}=await browser(answers,true,resolve('distribution/dist'));
  const {sessionId,runs}=await setup();
  await installZip(call,await storyPack("await ctx.agent.complete({instruction:'inspect quest'})"));
  const {runId}=await call(runs,'POST',{agentId:storyId,input:'go'},{'X-SR-Trace':'1'});
  await page.addInitScript(id=>localStorage.setItem('sr:appearance',JSON.stringify({id})),process.env.SR_TRACE_THEME??'warm-white');
  await enter(sessionId);
  await page.getByRole('button',{name:'会话面板',exact:true}).click();
  await page.getByRole('tab',{name:'观测'}).click();
  await page.getByRole('switch',{name:'观测模式'}).click();
  const panel=page.locator('#session-panel');
  return {page,panel,runId,requests,errors};
}

it('keeps run.completed handlers read-only and shows the model request in the plugin tab',async()=>{
  const {page,panel,runId,requests,errors}=await observePlugin(['ok','cached']);
  const record=panel.locator('article');
  const header=record.getByRole('button').first();
  await header.click();
  expect(await header.innerText()).toContain('12 tokens · 缓存命中率 0%');
  const hook=record.getByRole('button',{name:/run\.completed/});
  await hook.click();
  const handler=record.getByText('Quest(demo/quest)',{exact:true});
  await handler.waitFor();
  await expect.poll(()=>handler.locator('..').innerText()).toMatch(/完成 · \d/);
  expect(await record.locator('details,summary,a').count()).toBe(0);
  expect(await record.getByRole('button',{name:/查看 Hook 输入|查看分析请求|Quest\(/}).count()).toBe(0);
  await handler.click();
  expect(await hook.getAttribute('aria-expanded')).toBe('true');
  expect(requests.filter(r=>r.path.includes('/traces/')&&!r.path.includes('/traces/sources')&&!r.path.includes('/traces/'+runId))).toHaveLength(0);
  expect(requests.filter(r=>r.path.includes('/payload'))).toHaveLength(0);
  if(process.env.SR_TRACE_SHOTS)await panel.screenshot({path:process.env.SR_TRACE_SHOTS+'/completed.png'});
  await panel.getByRole('button',{name:'Quest 1'}).click();
  await header.click();
  await record.getByText('原轮 · '+runId).waitFor();
  expect(await header.innerText()).toContain('完成');
  expect(await header.innerText()).toContain('complete');
  expect(await header.innerText()).toContain('12 tokens · 缓存命中率 60%');
  expect(await header.innerText()).not.toContain('Quest');
  expect(await record.innerText()).not.toContain('结束原因 · stop');
  await page.setViewportSize({width:390,height:800});
  await page.getByRole('dialog',{name:'会话面板'}).waitFor();
  expect(await record.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  await checkSummary(header);
  if(process.env.SR_TRACE_SHOTS)await panel.screenshot({path:process.env.SR_TRACE_SHOTS+'/plugin.png',animations:'disabled'});
  await record.getByRole('button',{name:/模型请求 #1/}).click();
  const dialog=page.getByRole('dialog',{name:/模型请求 #1/});
  await dialog.getByRole('button',{name:'原始请求'}).click();
  await expect.poll(()=>dialog.locator('pre').innerText()).toContain('inspect quest');
  expect(errors).toEqual([]);
},25000);

it('keeps plugin failure reasons and distinguishes unavailable cache usage from zero hits',async()=>{
  const {panel,errors}=await observePlugin(['missing','empty']);
  await panel.getByText('≥ 0 tokens · 缓存命中率 —').waitFor();
  await panel.getByRole('button',{name:'Quest 1'}).click();
  await panel.locator('article').getByRole('button',{name:/complete.*失败/}).click();
  await panel.getByText('结束原因 · MODEL_OUTPUT_INVALID').waitFor();
  expect(errors).toEqual([]);
},25000);
