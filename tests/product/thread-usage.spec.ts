import {resolve} from 'node:path';
import {expect,it} from 'vitest';
import {browser} from '../fixtures/browser.js';
import {card,choice} from '../fixtures/world.js';
import {installZip,manifest,pack,script} from '../fixtures/plugins/index.js';

it.each(['warm-white','neutral-gray'])('charts the latest request, last run and cumulative usage for the main thread in %s',async theme=>{
  const {page,frame,call,setup,enter,requests,model,errors}=await browser(['ok','note','cached','ok','cached','missing','note','missing'],true,resolve('distribution/dist'));
  await page.addInitScript(id=>localStorage.setItem('sr:appearance',JSON.stringify({id})),theme);
  const {session,sessionId,runs}=await setup();
  await call(runs,'POST',{input:'first'});
  await installZip(call,await pack({...manifest,runtime:{...manifest.runtime,hooks:[]}},`({provider:${script}.provider})`));
  await call(runs,'POST',{agentId:'plugin:demo/test#story',input:'second'});
  await page.setViewportSize({width:1360,height:850});
  await enter(sessionId);
  const panel=frame.getByRole('dialog',{name:'用量'});
  const status=frame.getByRole('dialog',{name:'会话状态'});
  const command=frame.getByLabel('命令',{exact:true});
  const open=async(id:'usage'|'status')=>{
    await command.click();
    await frame.getByRole('option',{name:id==='usage'?/^用量/:/^会话状态/}).click();
    await frame.locator('[data-session-info] [aria-busy=false]').waitFor();
    expect(await frame.locator('[data-session-info] button:focus').count()).toBe(0);
  };
  const request=panel.getByRole('region',{name:'最近一次请求'});
  const run=panel.getByRole('region',{name:'最近一轮'});
  const lifetime=panel.getByRole('region',{name:'主会话累计'});
  const latest=(rate:string)=>run.getByText('（缓存命中：'+rate+'）',{exact:true}).waitFor();
  const total=(rate:string)=>lifetime.getByText('（缓存命中：'+rate+'）',{exact:true}).waitFor();
  const shot=async(name:string)=>{
    const current=frame.locator('[data-session-info]');
    await expect.poll(()=>current.evaluate(el=>{
      const style=el.ownerDocument.defaultView!.getComputedStyle(el),input=el.parentElement!.querySelector('.sr-composer')!;
      const panel=el.getBoundingClientRect(),box=input.getBoundingClientRect();
      const oneLine=[...el.querySelectorAll('section>div:first-child,ul')].every(row=>{
        return row.getBoundingClientRect().height<26&&row.scrollWidth<=row.clientWidth;
      });
      return oneLine&&panel.top>=0&&Math.abs(panel.bottom-box.top)<0.6&&panel.width<box.width&&panel.width>=box.width-26
        &&el.scrollWidth<=el.clientWidth&&el.scrollHeight<=el.clientHeight
        &&['background','backdropFilter','boxShadow','borderColor'].every(key=>Reflect.get(style,key)===Reflect.get(el.ownerDocument.defaultView!.getComputedStyle(input),key));
    })).toBe(true);
    if(process.env.SR_USAGE_SHOTS){
      await page.waitForTimeout(400);
      await page.screenshot({path:process.env.SR_USAGE_SHOTS+'/'+theme+'-composer-'+name+'.png'});
    }
  };
  expect(requests.some(r=>r.path.endsWith('/usage'))).toBe(false);
  expect(await page.getByRole('button',{name:/主线用量|线程用量/}).count()).toBe(0);
  const calls=model.requests.length;
  await open('usage');
  await request.getByText('（缓存命中：60%）',{exact:true}).waitFor();
  expect(await request.innerText()).toContain('12 Tokens');
  expect(requests.filter(r=>r.path.endsWith('/usage'))).toHaveLength(1);
  expect(model.requests).toHaveLength(calls);
  await latest('30%');
  await total('20%');
  expect(await page.locator('html').getAttribute('data-theme-id')).toBe(theme);
  expect(await panel.getByRole('combobox').count()).toBe(0);
  expect(await panel.getByRole('listitem').allTextContents()).toEqual(['输入','缓存读取','输出']);
  const colors=await panel.locator('li i').evaluateAll(items=>items.map(el=>el.ownerDocument.defaultView!.getComputedStyle(el).backgroundColor));
  expect(new Set(colors).size).toBe(3);
  expect(await request.getByRole('img').locator('span').evaluateAll(items=>items.map(el=>el.ownerDocument.defaultView!.getComputedStyle(el).backgroundColor))).toEqual(colors);
  expect((await panel.getByRole('region').allInnerTexts()).join('')).not.toMatch(/输入|缓存读取|输出/);
  expect(await panel.getByRole('region').getByRole('img').count()).toBe(3);
  expect(await run.innerText()).toContain('24 Tokens');
  expect(await lifetime.innerText()).toContain('36 Tokens');
  expect(await run.getByRole('img').getAttribute('aria-label')).toContain('最近一轮，输入共 20，输出 4，缓存读取 6，缓存写入 0');
  for(const [row,counts] of [[request,[4,6,2]],[run,[14,6,4]],[lifetime,[24,6,6]]] as const){
    const segments=row.getByRole('img').locator('span');
    expect(await segments.evaluateAll(items=>items.map(el=>el.title))).toEqual(['','','']);
    const total=counts.reduce((a:number,b)=>a+b,0);
    expect(await segments.evaluateAll(items=>items.map(el=>parseFloat(el.style.width)/100)))
      .toEqual(counts.map(value=>expect.closeTo(value/total,4)));
  }
  await shot('main');

  const id='private/a',side=session+'/threads/'+encodeURIComponent(id);
  await call(session+'/threads','POST',{id});
  const count=requests.filter(r=>r.path.endsWith('/usage')).length;
  await call(side+'/runs','POST',{input:'private'});
  await call(side+'/runs','POST',{input:'cached'});
  await call(side+'/runs/tail','DELETE');
  await call(side,'DELETE');
  expect(await panel.getByRole('combobox').count()).toBe(0);
  expect(requests.filter(r=>r.path.endsWith('/usage'))).toHaveLength(count);
  await latest('30%');
  await total('20%');
  await page.setViewportSize({width:390,height:844});
  await shot('narrow');
  await page.keyboard.press('Escape');
  await panel.waitFor({state:'hidden'});
  await open('status');
  await status.getByText(sessionId).waitFor();
  await status.locator('dd').filter({hasText:'main'}).waitFor();
  expect(await status.getByRole('progressbar').getAttribute('aria-valuetext')).toMatch(/^10 \/ /);
  await shot('status');
  await status.getByRole('button',{name:'关闭弹窗'}).click();
  await open('usage');
  await call(runs,'POST',{input:'no report'});
  await latest('—');
  await run.getByText('—',{exact:true}).waitFor();
  await lifetime.getByText('部分用量').waitFor();
  await call(runs+'/tail','DELETE');
  await latest('30%');
  await total('20%');
  await call(runs,'POST',{agentId:'plugin:demo/test#story',input:'partial usage'});
  await latest('—');
  await run.getByText('部分用量').waitFor();
  expect(await run.innerText()).toContain('12 Tokens');
  expect(await run.getByRole('img').count()).toBe(1);
  expect(requests.some(r=>r.path.startsWith(side)||r.path.split('?')[0]===session+'/threads')).toBe(false);
  expect(requests.filter(r=>r.path.endsWith('/usage')).every(r=>r.path===session+'/threads/main/usage')).toBe(true);
  expect(errors).toEqual([]);
},30000);

it('opens system commands from the keyboard without consuming drafts or submitting a turn',async()=>{
  const {page,frame,enter,requests,model,call,errors}=await browser([],false);
  await call('/worlds/import','POST',card());
  const {sessionId}=await call('/world-sessions','POST',choice);
  const runs='/sessions/'+sessionId+'/threads/main/runs';
  const initial=(await call(runs)).items;
  await page.setViewportSize({width:390,height:510});
  await enter(sessionId);
  const draft=frame.getByLabel('输入消息');
  const command=frame.getByLabel('命令',{exact:true});
  const status=frame.getByRole('dialog',{name:'会话状态'});
  const usage=frame.getByRole('dialog',{name:'用量'});
  const calls=()=>requests.filter(r=>r.path.endsWith('/usage'));
  await draft.fill('保留文字');
  await draft.press('End');await draft.press('Shift+ArrowLeft');
  await command.click();
  const menu=frame.getByRole('listbox');
  expect(await menu.getByRole('group').count()).toBe(1);
  expect(await menu.getByRole('option').allTextContents()).toEqual(['用量查看 Token 消耗和缓存命中率','会话状态查看会话标识和上下文占用']);
  await draft.press('ArrowDown');
  expect(calls()).toHaveLength(0);
  await draft.press('Tab');
  await status.getByText('暂无请求快照').waitFor();
  expect(await status.getByRole('progressbar').count()).toBe(0);
  expect(await frame.getByRole('listbox').count()).toBe(0);
  expect(await draft.textContent()).toBe('保留文字');
  expect(await draft.evaluate(el=>el.matches(':focus'))).toBe(true);
  expect(calls()).toHaveLength(1);
  await page.keyboard.press('Escape');
  await status.waitFor({state:'hidden'});
  await page.keyboard.insertText('稿');
  await expect.poll(()=>draft.textContent()).toBe('保留文稿');
  await draft.fill('/用量');
  await draft.dispatchEvent('compositionstart');await draft.press('Control+Enter');await draft.dispatchEvent('compositionend');
  expect(calls()).toHaveLength(1);
  await frame.getByRole('option',{name:/用量/}).waitFor();
  await draft.press('Enter');
  await expect.poll(()=>calls().length).toBe(2);
  await usage.getByText('0 Tokens').waitFor();
  expect(await usage.getByText('暂无用量').count()).toBe(2);
  const colors=await usage.locator('li i').evaluateAll(items=>items.map(el=>el.ownerDocument.defaultView!.getComputedStyle(el).backgroundColor));
  expect(new Set(colors).size).toBe(3);
  expect(calls()).toHaveLength(2);
  await draft.click();
  await usage.waitFor({state:'hidden'});
  await draft.fill('/status extra');await draft.press('Control+Enter');
  await frame.getByText('此命令不接受参数').waitFor();
  expect(await draft.textContent()).toBe('/status extra');
  expect(calls()).toHaveLength(2);
  await draft.fill('/status');await draft.press('Control+Enter');
  await status.getByText('暂无请求快照').waitFor();
  expect(calls()).toHaveLength(3);
  await frame.getByLabel('收起输入框').click();
  await status.waitFor({state:'hidden'});
  expect(requests.some(r=>r.path===runs&&r.method==='POST')).toBe(false);
  expect((await call(runs)).items).toEqual(initial);
  expect(model.requests).toHaveLength(0);
  expect(errors).toEqual([]);
},30000);

it.each([
  ['zh-CN','用量','会话状态'],['ja','使用量','セッション状態'],['en','Usage','Session status'],
] as const)('fits localized panels above a multiline draft with reduced motion in %s',async(locale,usage,status)=>{
  const {page,frame,webOrigin,setup,call,errors}=await browser([],false,resolve('distribution/dist'));
  const {sessionId}=await setup();
  await call('/app-settings','PATCH',{locale});
  await page.setViewportSize({width:360,height:480});
  await page.emulateMedia({reducedMotion:'reduce'});
  const sample={inputTokens:35000,cacheReadTokens:28000,cacheWriteTokens:2000,outputTokens:1000,totalTokens:36000,complete:true};
  await page.route('**/threads/main/usage',async route=>{
    const response=await route.fetch();
    await route.fulfill({response,json:{success:true,data:{
      ...sample,inputTokens:12345000,cacheReadTokens:9876000,totalTokens:12346000,
      latestRunUsage:sample,latestContext:{...sample,maxContextTokens:65535,maxOutputTokens:4096},
    }}});
  });
  await page.goto(webOrigin+'/?sessionId='+sessionId);
  const draft=frame.locator('.cm-content');
  await draft.fill('line one');await draft.press('End');await draft.press('Enter');await page.keyboard.insertText('line two');
  for(const [id,title] of [['usage',usage],['status',status]] as const){
    await frame.locator('[data-command-count]').click();
    const option=frame.getByRole('option',{name:new RegExp('^'+title)});
    expect(await option.locator('small').textContent()).toMatch(locale==='ja'?/率/:locale==='en'?/usage/:/^查看/);
    expect(await option.evaluate(el=>el.querySelector('small')!.getBoundingClientRect().height)).toBeLessThan(26);
    expect(await option.textContent()).not.toContain('/');
    await option.click();
    const panel=frame.getByRole('dialog',{name:title});
    await panel.locator('[aria-busy=false]').waitFor();
    expect(await panel.evaluate(el=>{
      const input=el.parentElement!.querySelector('.sr-composer')!.getBoundingClientRect(),box=el.getBoundingClientRect();
      return el.getAnimations().length===0&&box.top>=0&&Math.abs(input.top-box.bottom)<1
        &&box.width<input.width&&box.width>input.width-26&&el.scrollHeight<=el.clientHeight&&el.scrollWidth<=el.clientWidth;
    })).toBe(true);
    if(id==='usage'){
      expect(await panel.getByRole('listitem').count()).toBe(4);
      expect(await panel.innerText()).toContain('12,346,000 Tokens');
      expect(await panel.locator('section>div:first-child,ul').evaluateAll(rows=>rows.every(row=>
        row.getBoundingClientRect().height<26&&row.scrollWidth<=row.clientWidth))).toBe(true);
    }else expect(await panel.getByRole('progressbar').getAttribute('aria-valuetext')).toBe('35,000 / 65,535 (53.4%)');
    expect(await draft.locator('.cm-line').allTextContents()).toEqual(['line one','line two']);
    if(process.env.SR_USAGE_SHOTS)await page.screenshot({path:process.env.SR_USAGE_SHOTS+'/'+locale+'-'+id+'.png'});
    await page.keyboard.press('Escape');
    await panel.waitFor({state:'detached'});
  }
  expect(errors).toEqual([]);
},30000);
