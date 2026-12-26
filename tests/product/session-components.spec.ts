import {installZip,pack} from '../fixtures/plugins/index.js';
import {resolve} from 'node:path';
import {it,expect} from 'vitest';
import {browser,shippedGithub} from '../fixtures/browser.js';
import {author} from '../fixtures/extensions/index.js';

const pkg=(id:string,slot:string,source:string)=>author('demo/'+id,undefined,'',{'components/View.tsx':source},undefined,{
  components:[{id:'View',path:'components/View.tsx'}],
  slots:[{id,name:id,slot,component:'View'}],
  messageRules:[{id:'shared',name:id,description:id,roles:['assistant'],pattern:'Hello',replacement:{type:'html',text:'<b>'+id+'</b>'}}]
});
it.each(['warm-white','neutral-gray'])('groups components by slot and labels each source in %s',async theme=>{
  const {call,enter,frame,page,errors}=await browser([],true,resolve('distribution/dist'));
  await page.addInitScript(id=>localStorage.setItem('sr:appearance',JSON.stringify({id})),theme);
  await installZip(call,await pack({specVersion:'0.1',id:'demo/illustrations',name:'剧情插画',version:'1.0.0',
    ui:{components:[{id:'View',path:'components/Scene.tsx'}],
      slots:[{id:'illustrate',name:'剧情插画与生图命令',slot:'story.after',component:'View'}]}}));
  const {sessionId}=await call('/world-sessions','POST',{
    worldId:'sr-world-xiaofanguan',openingId:'morning-service',userCharacterId:'keeper'
  });
  await page.setViewportSize({width:1360,height:860});
  await enter(sessionId);
  await frame.getByRole('region',{name:'饭馆账本'}).waitFor();
  const tabs=frame.getByRole('tablist',{name:'叙事附属区'});
  await tabs.getByRole('tab',{name:'行动建议',exact:true}).waitFor();
  const illustration=tabs.getByRole('tab',{name:'剧情插画与生图命令',exact:true});
  await illustration.click();
  await expect.poll(()=>illustration.getAttribute('aria-selected')).toBe('true');
  await expect.poll(()=>page.evaluate(()=>localStorage.getItem('sr.session.storyAfter'))).toContain('demo/illustrations');
  expect(await frame.locator('.stage-after').count()).toBe(1);
  expect(await frame.getByRole('button',{name:'收起叙事附属区'}).count()).toBe(1);
  await enter(sessionId);
  await tabs.getByRole('tab',{name:'剧情插画与生图命令',selected:true}).waitFor();
  await frame.getByRole('region',{name:'饭馆账本'}).waitFor();
  if(process.env.SR_COMPONENT_SHOTS)await page.screenshot({
    path:resolve(process.env.SR_COMPONENT_SHOTS,theme+'-story-after.png'),animations:'disabled'
  });
  await page.getByRole('button',{name:'会话面板',exact:true}).click();
  await page.mouse.move(0,0);
  const list=page.locator('#panel-components');
  const group=(name:string)=>list.getByRole('region',{name,exact:true});
  await group('会话顶部').getByRole('switch',{name:'饭馆招牌'}).waitFor();
  await group('右侧栏').getByRole('switch',{name:'饭馆账本'}).waitFor();
  expect(await group('左侧栏').count()).toBe(0);
  const after=group('叙事附属区');
  expect(await after.count()).toBe(1);
  await after.getByRole('switch',{name:'行动建议'}).waitFor();
  await after.getByRole('switch',{name:'剧情插画与生图命令'}).waitFor();
  for(const [width,height] of [[1360,860],[390,844],[320,680]] as const){
    await page.setViewportSize({width,height});
    await expect.poll(()=>page.locator('#session-panel').getAttribute('data-overlay')).toBe(String(width<=760));
    expect(await list.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
    const sources=await list.getByRole('switch').evaluateAll(buttons=>buttons.map(button=>{
      const id=button.getAttribute('aria-describedby')!;
      return button.ownerDocument.getElementById(id)?.textContent;
    }));
    expect(sources).toEqual(expect.arrayContaining(['世界卡 · 小饭馆','插件 · 行动建议','插件 · 剧情插画']));
    if(process.env.SR_COMPONENT_SHOTS){
      const path=resolve(process.env.SR_COMPONENT_SHOTS,theme+'-'+width);
      await page.screenshot({path:path+'.png',animations:'disabled',caret:'hide'});
      if(width===1360)await page.locator('#session-panel').screenshot({path:path+'-panel.png',animations:'disabled'});
    }
    if(width===1360){
      await group('右侧栏').getByRole('button',{name:/^饭馆账本/}).hover();
      await frame.locator('.stage-locator').getByText('饭馆账本').waitFor();
      if(process.env.SR_COMPONENT_SHOTS)await page.screenshot({
        path:resolve(process.env.SR_COMPONENT_SHOTS,theme+'-located.png'),animations:'disabled'
      });
      await page.mouse.move(0,0);
    }else{
      const floating=group('悬浮层').getByRole('switch',{name:'输入预测'});
      await floating.scrollIntoViewIfNeeded();
      expect(await floating.evaluate(el=>el.getBoundingClientRect().bottom<=el.ownerDocument.documentElement.clientHeight)).toBe(true);
      await list.evaluate(el=>el.scrollTop=0);
    }
  }
  expect(errors).toEqual([]);
},30000);

it('previews rule order while dragging, cancels with Escape and supports touch on the grip',async()=>{
  const {setup,enter,page,call,requests,errors}=await browser([],true,resolve('distribution/dist'));
  const {sessionId,session}=await setup();
  for(const id of ['first','second','third'])await installZip(call,await pkg(id,'header','export default ()=>null'));
  await enter(sessionId);
  await page.getByRole('button',{name:'会话面板',exact:true}).click();
  await page.locator('#tab-rules').click();
  const rows=page.locator('#panel-rules [data-rule]');
  const ghost=page.locator('[data-sort-ghost]');
  const changes=()=>requests.filter(r=>r.path===session&&r.method==='PATCH');
  const first=rows.first().locator('[data-rule-grip]');
  await first.hover();
  expect(await rows.getByRole('button').count()).toBe(0);
  const last=(await rows.last().boundingBox())!;
  const grip=(await first.boundingBox())!;
  const start=async()=>{
    await page.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2);
    await page.mouse.down();
    await page.mouse.move(grip.x+grip.width/2,last.y+last.height-6,{steps:8});
    await ghost.waitFor();
    expect(await rows.first().evaluate(el=>el.style.order)).toBe('2');
    expect(changes()).toHaveLength(0);
  };
  await start();
  if(process.env.SR_COMPONENT_SHOTS)await page.screenshot({path:resolve(process.env.SR_COMPONENT_SHOTS,'rule-drag.png')});
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await ghost.waitFor({state:'detached'});
  expect(await rows.first().evaluate(el=>el.style.order)).toBe('');
  await start();
  await page.mouse.up();
  await ghost.waitFor({state:'detached'});
  const saved=async()=>(await call(session)).runtimeConfig.ui.messageRules.map((r:{providerId:string})=>r.providerId);
  await expect.poll(saved).toEqual(['demo/second','demo/third','demo/first']);
  expect(changes()).toHaveLength(1);
  expect(await page.locator('[data-rule]:focus').count()).toBe(0);
  await page.setViewportSize({width:390,height:844});
  await expect.poll(()=>page.locator('#session-panel').getAttribute('data-overlay')).toBe('true');
  const handle=rows.last().locator('[data-rule-grip]');
  await handle.hover();
  if(process.env.SR_COMPONENT_SHOTS)await page.screenshot({path:resolve(process.env.SR_COMPONENT_SHOTS,'rule-mobile.png')});
  const source=(await handle.boundingBox())!,destination=(await first.boundingBox())!;
  const client=await page.context().newCDPSession(page);
  const touch=(type:'touchStart'|'touchMove'|'touchEnd',y=0)=>client.send('Input.dispatchTouchEvent',{
    type,touchPoints:type==='touchEnd'?[]:[{x:source.x+source.width/2,y}]
  });
  await touch('touchStart',source.y+source.height/2);
  await touch('touchMove',destination.y);
  await ghost.waitFor();
  await touch('touchEnd');
  await ghost.waitFor({state:'detached'});
  await expect.poll(saved).toEqual(['demo/first','demo/second','demo/third']);
  expect(changes()).toHaveLength(2);
  await page.locator('#tab-components').click();
  await page.locator('#panel-components').waitFor();
  expect(errors).toEqual([]);
},25000);

it('highlights from the list without intercepting stage clicks and preserves an unavailable rule position',async()=>{
  const {setup,enter,frame,page,requests,call,errors}=await browser([],true,resolve('distribution/dist'));
  const {sessionId,session}=await setup();
  const toggle=page.getByRole('button',{name:'会话面板',exact:true});
  const panel=page.locator('#session-panel');
  for(const id of ['first','missing','last']){
    const source=id==='first'?`import {useState} from 'react'
      export default function View(){const [n,set]=useState(0);return <><button onClick={()=>set(n+1)}>Press {n}</button><span>Tail</span></>}`:'export default ()=>null';
    await installZip(call,await pkg(id,'header',source));
  }
  const prepared=await call(session+'/ui/prepare','POST',{});
  const ui=new Set((await call('/plugins')).items.filter((p:{manifest?:{ui?:unknown}})=>p.manifest?.ui).map((p:{id:string})=>p.id));
  const shipped=(await shippedGithub()).map(p=>p.id).filter(id=>ui.has(id));
  expect(Object.keys(prepared.ui)).toEqual(['sillyrealms/world',...shipped,'demo/first','demo/last','demo/missing']);
  const custom=['first','missing','last'].map(id=>({providerId:'demo/'+id,id:'shared'}));
  await call(session,'PATCH',{ui:{op:'rules.order',order:custom}});
  await call('/plugins/demo/missing/enabled','PATCH',{enabled:false});
  await enter(sessionId);
  await frame.getByText('Press 0').waitFor();
  await toggle.click();
  expect(await page.locator('#tab-components').getAttribute('aria-selected')).toBe('true');
  expect(await panel.getByRole('button',{name:'在画面中选择'}).count()).toBe(0);
  const last=panel.getByRole('button',{name:/^last/});
  const first=panel.getByRole('button',{name:/^first/});
  const marker=frame.locator('.stage-locator');
  for(const action of ['hover','focus'] as const){
    await first[action]();
    await marker.waitFor();
    await last[action]();
    await marker.waitFor({state:'hidden'});
    await panel.evaluate(el=>new Promise<void>(resolve=>{
      const win=el.ownerDocument.defaultView!;
      win.requestAnimationFrame(()=>win.requestAnimationFrame(()=>resolve()));
    }));
    expect(await panel.locator('[data-active=true]').innerText()).toBe('last\n插件 · last');
    expect(await panel.getByRole('status').count()).toBe(0);
  }
  await first.hover();
  await marker.waitFor();
  expect(await marker.innerText()).toBe('first');
  expect(await panel.locator('[data-active=true]').innerText()).toBe('first\n插件 · first');
  if(process.env.SR_COMPONENT_SHOTS)await page.screenshot({path:process.env.SR_COMPONENT_SHOTS+'/hover.png',animations:'disabled'});
  await panel.getByRole('tab',{name:'组件'}).hover();
  await marker.waitFor({state:'hidden'});
  await first.click();
  await panel.getByRole('tab',{name:'组件'}).hover();
  await marker.waitFor();
  await page.keyboard.press('Escape');
  await marker.waitFor({state:'hidden'});
  await frame.getByText('Press 0').click();
  await frame.getByText('Press 1').waitFor();
  expect(await marker.isVisible()).toBe(false);
  await panel.getByRole('switch',{name:'first'}).click();
  await frame.getByText('Press 1').waitFor({state:'detached'});
  await panel.getByRole('button',{name:/^first/}).focus();
  await panel.getByText(/组件已关闭/).waitFor();
  await page.locator('#tab-rules').click();
  await panel.getByRole('switch',{name:'first'}).click();
  await frame.getByText('last',{exact:true}).waitFor();
  await page.locator('[data-rule]').last().press('Alt+ArrowUp');
  await expect.poll(async()=>(await call(session)).runtimeConfig.ui.messageRules[0].providerId).toBe('demo/last');
  const order=['last','missing','first'].map(id=>({providerId:'demo/'+id,id:'shared'}));
  expect((await call(session)).runtimeConfig.ui.messageRules).toEqual(order.map((row,i)=>({...row,enabled:i!==2})));
  expect(requests.filter(r=>r.path.endsWith('/prepare'))).toHaveLength(1);
  expect(requests.filter(r=>r.path===session&&r.method==='GET')).toHaveLength(0);
  expect(JSON.parse(requests.filter(r=>r.method==='PATCH').at(-1)!.body!)).toEqual({ui:{op:'rules.order',order}});
  expect(errors).toEqual([]);
},35000);
it('keeps Composer above fixed overlays, restores the same editor and uses a right drawer at 760px',async()=>{
  const {setup,enter,frame,page,call,errors}=await browser([],true,resolve('distribution/dist'));
  await page.addInitScript(()=>localStorage.setItem('sr:appearance',JSON.stringify({id:'warm-white'})));
  const {sessionId}=await setup();
  await installZip(call,await pkg('screen','floating',`export default ()=> <section id="cover" style={{position:'fixed',inset:0,zIndex:2147483647,background:'#fafafa'}}>Screen</section>`));
  await installZip(call,await pkg('tools','composer.button',`import {useState} from 'react'
    export default function Tools(){const [n,count]=useState(0);return <button style={{width:850}} onClick={()=>count(n+1)}>Tools {n}</button>}`));
  await enter(sessionId);
  await frame.locator('#cover').waitFor();
  const input=frame.getByLabel('输入消息'),toggle=page.getByRole('button',{name:'会话面板',exact:true});
  await input.click();
  await input.fill('keep\nthis');
  await input.evaluate(el=>el.setAttribute('data-saved','yes'));
  const inset=()=>frame.locator('.frame-composer').evaluate(el=>parseFloat(el.ownerDocument.defaultView!.getComputedStyle(el).getPropertyValue('--sr-composer-inset'))===el.offsetHeight);
  await expect.poll(inset).toBe(true);
  await frame.locator('[data-tools-toggle]').click();
  await frame.getByText('Tools 0').click();
  await frame.getByLabel('收起输入框').click();
  await expect.poll(inset).toBe(true);
  await frame.getByLabel('展开输入框').click();
  await frame.locator('[data-tools-toggle]').click();
  await frame.getByText('Tools 1').waitFor();
  await page.setViewportSize({width:761,height:844});
  await toggle.click();
  const panel=page.locator('#session-panel');
  await expect.poll(()=>panel.getAttribute('data-overlay')).toBe('false');
  await page.setViewportSize({width:760,height:844});
  await expect.poll(()=>panel.getAttribute('data-overlay')).toBe('true');
  await expect.poll(async()=>{
    const {x,y,width,height}=(await panel.boundingBox())!;
    return [Math.round(x+width),y,height];
  }).toEqual([760,0,844]);
  expect(await panel.getByRole('button',{name:'在画面中选择'}).count()).toBe(0);
  await panel.getByRole('button',{name:/^screen/}).hover();
  await frame.locator('.stage-locator').waitFor();
  expect(await frame.locator('.stage-locator').innerText()).toBe('screen');
  if(process.env.SR_COMPONENT_SHOTS)await page.screenshot({path:process.env.SR_COMPONENT_SHOTS+'/narrow.png',animations:'disabled'});
  await panel.getByRole('switch',{name:'screen'}).click();
  await frame.locator('#cover').waitFor({state:'detached'});
  await frame.locator('.stage-locator').waitFor({state:'hidden'});
  await panel.getByRole('button',{name:'关闭会话面板'}).click();
  expect(await input.getAttribute('data-saved')).toBe('yes');
  expect(await input.textContent()).toContain('keep');
  expect(errors).toEqual([]);
},35000);

it('shares state only within a source and reads back a lost UI acknowledgement without replaying',async()=>{
  const {setup,enter,frame,page,requests,call,errors}=await browser([]);
  const {sessionId,session}=await setup();
  const source=(name:string)=>`import {useSRUIState} from '@sillyrealms/sdk'
    export default function View(){const [n,set]=useSRUIState('count',0);return <button onClick={()=>set(n+1)}>${name} {n}</button>}`;
  const slots=['header','story.after'].map((slot,index)=>({slot,id:'slot'+index,name:'Slot '+index,component:'View'}));
  await installZip(call,await author('demo/shared',undefined,'',{'components/View.tsx':source('Shared')},undefined,{
    components:[{id:'View',path:'components/View.tsx'}],slots
  }));
  await installZip(call,await pkg('other','header',source('Other')));
  await enter(sessionId);
  const buttons=(n:number)=>frame.getByText('Shared '+n,{exact:true});
  await expect.poll(()=>buttons(0).count()).toBe(2);
  await buttons(0).first().click();
  await expect.poll(()=>buttons(1).count()).toBe(2);
  await frame.getByText('Other 0').waitFor();
  await page.getByRole('button',{name:'会话面板',exact:true}).click();
  await page.route('**'+session,async route=>{
    if(route.request().method()!=='PATCH')return route.continue();
    const result=await route.fetch();
    expect(result.ok()).toBe(true);
    await route.abort();
  },{times:1});
  const toggle=page.getByRole('switch',{name:'Slot 0'});
  await toggle.click();
  await expect.poll(()=>buttons(1).count()).toBe(1);
  expect(requests.filter(r=>r.path===session).map(r=>r.method)).toEqual(['PATCH','GET']);
  await toggle.click();
  await expect.poll(()=>buttons(1).count()).toBe(2);
  await frame.getByText('Other 0').waitFor();
  expect(requests.filter(r=>r.path.endsWith('/prepare'))).toHaveLength(1);
  expect(errors).toEqual([]);
},35000);

it('locates and enables story-after contributions individually without switching tabs or discarding choices',async()=>{
  const {page,frame,setup,enter,call,errors}=await browser();
  const {sessionId}=await setup();
  for(const name of ['first','second']){
    await installZip(call,await pkg(name,'story.after','export default ()=> <input aria-label="'+name+'"/>'));
  }
  await enter(sessionId);
  const first=frame.getByRole('tab',{name:'first'}),second=frame.getByRole('tab',{name:'second'});
  const toggle=frame.locator('[data-story-after-toggle]');
  const panel=page.getByRole('button',{name:'会话面板',exact:true});
  const group=page.getByRole('region',{name:'叙事附属区'});
  const change=async(name:string)=>group.getByRole('switch',{name}).click();
  const marker=frame.locator('.stage-locator');
  await first.click();
  await frame.getByRole('textbox',{name:'first'}).fill('保留');
  await second.click();
  await panel.click();
  await group.getByRole('button',{name:/^first/}).hover();
  await marker.getByText('first',{exact:true}).waitFor();
  expect(await second.getAttribute('aria-selected')).toBe('true');
  expect(await marker.boundingBox()).toEqual(await first.boundingBox());
  await change('second');
  await frame.getByRole('textbox',{name:'first'}).waitFor();
  expect(await first.count()).toBe(0);
  expect(await frame.getByRole('textbox',{name:'first'}).inputValue()).toBe('保留');
  expect(await frame.locator('.stage-after input').count()).toBe(1);
  await change('second');
  await second.waitFor();
  expect(await second.getAttribute('aria-selected')).toBe('true');
  await toggle.click();
  await group.getByRole('button',{name:/^second/}).hover();
  await marker.getByText('second',{exact:true}).waitFor();
  expect(await marker.boundingBox()).toEqual(await toggle.boundingBox());
  expect(await toggle.getAttribute('aria-expanded')).toBe('false');
  await change('first');
  await expect.poll(()=>frame.locator('.stage-after input').count()).toBe(1);
  await change('second');
  await toggle.waitFor({state:'detached'});
  expect(await frame.locator('.stage-after').count()).toBe(0);
  expect(await group.getByRole('switch').count()).toBe(2);
  await change('first');
  await toggle.waitFor();
  expect(await toggle.getAttribute('aria-expanded')).toBe('false');
  expect(errors).toEqual([]);
},40000);

it('locates one visible companion tab or its toggle without changing the shared selection',async()=>{
  const {page,frame,setup,enter,call,errors}=await browser();
  await page.setViewportSize({width:1640,height:900});
  const {sessionId}=await setup();
  for(const name of ['first','second']){
    await installZip(call,await pkg(name,'story.run.aside','export default ()=> <input aria-label="'+name+'"/>'));
  }
  await enter(sessionId);
  const first=frame.getByRole('tab',{name:'first'}),second=frame.getByRole('tab',{name:'second'});
  const toggle=frame.locator('[data-story-aside-toggle]');
  await toggle.click();
  await second.click();
  await page.getByRole('button',{name:'会话面板',exact:true}).click();
  const group=page.getByRole('region',{name:'叙事伴随栏'});
  const marker=frame.locator('.stage-locator');
  await group.getByRole('button',{name:/^first/}).hover();
  await marker.getByText('first',{exact:true}).waitFor();
  expect(await second.getAttribute('aria-selected')).toBe('true');
  await expect.poll(()=>marker.boundingBox()).toEqual(await first.boundingBox());
  await toggle.click();
  await group.getByRole('button',{name:/^second/}).hover();
  await marker.getByText('second',{exact:true}).waitFor();
  await expect.poll(()=>marker.boundingBox()).toEqual(await toggle.boundingBox());
  expect(await toggle.getAttribute('aria-expanded')).toBe('false');
  await page.setViewportSize({width:890,height:800});
  await group.getByRole('button',{name:/^first/}).hover();
  await group.getByText('当前宽度不足，无法显示叙事伴随栏').waitFor();
  expect(await marker.isVisible()).toBe(false);
  expect(errors).toEqual([]);
},40000);
