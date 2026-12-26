import {it,expect} from 'vitest';
import {resolve} from 'node:path';
import {browser} from '../fixtures/browser.js';

async function openSession(width:number,height:number,theme?:string){
  const env=await browser([],true,resolve('distribution/dist'));
  const {call,page,enter}=env;
  await page.setViewportSize({width,height});
  if(theme)await page.addInitScript(id=>localStorage.setItem('sr:appearance',JSON.stringify({id})),theme);

  const {sessionId}=await call('/world-sessions','POST',{
    worldId:'sr-world-xiaofanguan',openingId:'morning-service',userCharacterId:'keeper',title:'早市'
  });
  await enter(sessionId);
  const toggle=page.getByRole('button',{name:'会话面板',exact:true});
  const stageWidth=()=>page.locator('iframe').evaluate(el=>el.clientWidth);
  return {...env,toggle,stageWidth};
}

it('animates the stage edge, composer and right panel without moving the reading column under a drawer',async()=>{
  const {page,frame,toggle,errors}=await openSession(1360,844,'neutral-gray');
  await page.emulateMedia({reducedMotion:'no-preference'});
  const edge=frame.locator('.world-edge[data-side=right]');
  const reading=frame.locator('.world-reading');
  const composer=frame.locator('.frame-composer');
  const width=()=>reading.evaluate(el=>el.clientWidth);
  const sidebar=frame.locator('aside[data-sr-sidebar=right]');
  await sidebar.waitFor();
  const initial=await width();
  // Seek to the middle instead of relying on a fast machine to catch a frame.
  const midpoint=async (trigger:typeof edge,target:string)=>trigger.evaluate(async (button,selector)=>{
    const node=button.ownerDocument.querySelector(selector);
    button.click();
    await Promise.resolve();
    for(const motion of node.getAnimations()){
      const duration=Number(motion.effect.getTiming().duration);
      if(duration<50)continue;
      motion.pause();
      motion.currentTime=duration/2;
      return;
    }
    throw new Error('Expected a layout transition on '+selector);
  },target);
  const finish=async()=>frame.locator('body').evaluate(el=>{
    for(const a of el.ownerDocument.getAnimations())if(a.playState==='paused')a.finish();
  });
  await midpoint(edge,'.world-rail:last-child');
  const middle=await width();
  expect(middle).toBeGreaterThan(initial);
  expect(middle).toBeLessThan(1360);
  await expect.poll(async()=>{
    const box=(await composer.boundingBox())!;
    return Math.round(box.x+box.width/2);
  }).toBe(Math.round(middle/2));
  await finish();
  await expect.poll(width).toBe(1360);
  const height=()=>composer.evaluate(el=>el.offsetHeight);
  const expanded=await height();
  await midpoint(frame.getByRole('button',{name:'收起输入框'}),'.frame-composer');
  const folding=await height();
  expect(folding).toBeLessThan(expanded);
  await finish();
  await expect.poll(height).toBeLessThan(folding);
  await page.setViewportSize({width:390,height:844});
  await frame.locator('aside[data-narrow=true]').waitFor({state:'attached'});
  await midpoint(edge,'aside[data-sr-sidebar=right]');
  const drawer=(await sidebar.boundingBox())!;
  expect(drawer.x).toBeLessThan(390);
  expect(drawer.x+drawer.width).toBeGreaterThan(390);
  expect(await width()).toBe(390);
  await finish();
  await sidebar.locator('.world-close').press('Escape');
  await sidebar.waitFor({state:'hidden'});
  await midpoint(toggle,'#session-panel');
  const sheet=page.locator('#session-panel');
  const box=(await sheet.boundingBox())!;
  expect(box.y).toBe(0);
  expect(box.height).toBe(844);
  expect(box.x).toBeGreaterThan(48);
  expect(box.x).toBeLessThan(390);
  await sheet.evaluate(el=>{for(const a of el.getAnimations())a.finish();});
  for(const tab of ['rules','settings','observations','components']){
    await sheet.locator('#tab-'+tab).click();
    expect(await sheet.boundingBox()).toMatchObject({x:48,y:0,height:844});
  }
  await page.emulateMedia({reducedMotion:'reduce'});
  await sheet.locator('#tab-components').press('Escape');
  await sheet.waitFor({state:'hidden'});
  await edge.click();
  expect(await sidebar.evaluate(el=>el.getAnimations().length)).toBe(0);
  expect(errors).toEqual([]);
},20000);

it.each([1360,390])('keeps sidebar navigation and toggle aligned across routes at %i px',async width=>{
  const {page,errors}=await openSession(width,840,width===390?'warm-white':'neutral-gray');
  const sidebar=page.locator('#sr-sidebar');
  const toggle=page.locator('main [data-sidebar-toggle]');
  const positions=()=>sidebar.locator('header strong,nav a,h2,a[href="#/settings"]').evaluateAll(nodes=>
    nodes.map(node=>[node.getBoundingClientRect().x,node.getBoundingClientRect().y]));
  const closed=await toggle.boundingBox();
  await toggle.click();
  const active=sidebar.getByRole('link',{name:'早市'});
  await active.waitFor();
  await expect.poll(async()=>(await sidebar.boundingBox())?.x).toBe(0);
  const before=await positions();
  await sidebar.getByRole('link',{name:'世界库'}).click();
  await page.getByRole('heading',{name:'世界库',exact:true}).waitFor();
  if(width===390)await toggle.click();
  await expect.poll(async()=>(await sidebar.boundingBox())?.x).toBe(0);
  const after=await positions();
  const brand=(await sidebar.locator('header strong').boundingBox())!;
  const nav=(await sidebar.locator('nav').boundingBox())!;
  const title=(await page.locator('main [data-page-header] h1').boundingBox())!;
  const header=(await page.locator('main [data-page-header]').boundingBox())!;
  expect(brand.y).toBe(width===390?12:16);
  expect(nav.y-brand.y-brand.height).toBe(brand.y);
  expect(title.y+title.height/2).toBe(brand.y+brand.height/2);
  expect(header.y).toBe(brand.y);
  expect(await page.locator('main [data-page-header]').evaluate(el=>parseFloat(el.ownerDocument.defaultView!.getComputedStyle(el).marginBottom))).toBe(header.y);
  if(width===390)await sidebar.getByRole('button',{name:'收起侧边栏'}).click();
  else await toggle.click();
  await expect.poll(async()=>(await toggle.boundingBox())?.x).toBe(closed!.x);
  const library=await toggle.boundingBox();
  expect({sidebar:after,toggle:library}).toEqual({sidebar:before,toggle:closed});
  await toggle.click();
  await sidebar.getByRole('link',{name:'插件',exact:true}).click();
  const plugins=page.getByRole('heading',{name:'插件',exact:true,level:1});
  const pluginTitle=(await plugins.boundingBox())!;
  expect(pluginTitle.y+pluginTitle.height/2).toBe(brand.y+brand.height/2);
  if(process.env.SR_HEADER_SHOTS){
    await page.locator('[data-plugin-list]').waitFor();
    await page.screenshot({path:process.env.SR_HEADER_SHOTS+'/'+width+'.png',animations:'disabled',
      clip:{x:0,y:0,width:Math.min(width,730),height:200}});
  }
  expect(errors).toEqual([]);
},20000);

it('resizes the live stage, keeps drafts across tabs and respects nested Escape handling',async()=>{
  const {page,frame,errors,toggle,stageWidth}=await openSession(1180,800);
  const panel=page.getByRole('complementary',{name:'会话面板'});
  const input=frame.getByLabel('输入消息');
  await input.fill('未发送的消息');
  expect(await toggle.getAttribute('aria-expanded')).toBe('false');
  expect(await stageWidth()).toBe(1180);
  const center=async()=>{
    // Both rectangles must describe the same animation frame.
    const {width,available,offset}=await frame.locator('.frame-composer').evaluate(el=>{
      const box=el.getBoundingClientRect();
      const reading=el.ownerDocument.querySelector('.world-reading')!.getBoundingClientRect();
      return {width:box.width,available:reading.width,offset:box.x+box.width/2-reading.x-reading.width/2};
    });
    expect(width).toBeLessThanOrEqual(available);
    return Math.round(Math.abs(offset));
  };
  await frame.locator('aside[data-sr-sidebar]').waitFor();
  expect(await center()).toBe(0);
  const ledger=frame.getByRole('separator',{name:'右侧栏'});
  await ledger.press('ArrowLeft');
  await expect.poll(center).toBe(0);
  await frame.getByRole('button',{name:'收起右侧栏'}).click();
  await expect.poll(center).toBe(0);
  await frame.getByRole('button',{name:'展开右侧栏'}).click();
  await expect.poll(center).toBe(0);
  const frameUrl=await page.locator('iframe').getAttribute('src');
  await toggle.click();
  await expect.poll(stageWidth).toBe(800);
  await expect.poll(center).toBe(0);
  expect((await panel.boundingBox())?.width).toBe(380);
  expect(await frame.getByRole('dialog',{name:'右侧栏'}).count()).toBe(0);
  const handle=panel.getByRole('separator');
  await handle.press('Home');
  await expect.poll(stageWidth).toBe(880);
  await handle.press('End');
  await expect.poll(stageWidth).toBe(380);
  await handle.press('Home');
  await expect.poll(stageWidth).toBe(880);
  const box=(await handle.boundingBox())!;
  await page.mouse.move(box.x+2,box.y+150);
  await page.mouse.down();
  await page.mouse.move(box.x-158,box.y+150,{steps:8});
  await page.mouse.up();
  await expect.poll(stageWidth).toBe(720);
  await handle.press('ArrowRight');
  await expect.poll(stageWidth).toBe(728);
  await panel.getByRole('tab',{name:'设置'}).click();
  await panel.getByLabel('会话标题').fill('未保存');
  await panel.getByRole('tab',{name:'观测'}).click();
  expect(await panel.getByRole('switch',{name:'观测模式'}).getAttribute('aria-checked')).toBe('false');
  await page.keyboard.press('ArrowLeft');
  expect(await panel.getByLabel('会话标题').inputValue()).toBe('未保存');
  expect(await panel.getByRole('combobox').count()).toBe(0);
  expect(await panel.isVisible()).toBe(true);
  await toggle.click();
  await expect.poll(stageWidth).toBe(1180);
  await toggle.click();
  expect(await panel.getByLabel('会话标题').inputValue()).toBe('早市');
  await expect.poll(stageWidth).toBe(728);
  await input.press('Escape');
  await expect.poll(stageWidth).toBe(1180);
  await frame.locator('aside[data-sr-sidebar]').waitFor();
  expect(await center()).toBe(0);
  expect(await page.locator('iframe').getAttribute('src')).toBe(frameUrl);
  expect(await input.evaluate(el=>el.textContent)).toContain('未发送的消息');
  await page.getByLabel('打开导航').first().click();
  const left=page.locator('#sr-sidebar');
  await expect.poll(async()=>(await left.boundingBox())?.width).toBeGreaterThan(200);
  await toggle.click();
  await expect.poll(async()=>{
    const sidebar=await left.boundingBox(),settings=await panel.boundingBox();
    return Math.round(sidebar!.width+await stageWidth()+settings!.width);
  }).toBe(1180);
  await panel.getByRole('button',{name:'关闭会话面板'}).click();
  await panel.waitFor({state:'hidden'});
  expect(await left.getAttribute('inert')).toBeNull();
  expect(errors).toEqual([]);
},25000);

it.each(['neutral-gray','warm-white'])('keeps the active underline inside the visible session panel after resizing (%s)',async theme=>{
  const {page,toggle,errors}=await openSession(1180,800,theme);
  const panel=page.locator('#session-panel');
  const visibleTabs=()=>panel.locator('.sr-tab-indicator').evaluateAll(items=>items
    .filter(item=>item.ownerDocument.defaultView!.getComputedStyle(item).visibility==='visible')
    .map(item=>item.closest('[role=tab]')?.id));
  await page.setViewportSize({width:530,height:1012});
  await expect.poll(()=>panel.getAttribute('data-overlay')).toBe('true');
  expect(await visibleTabs()).toEqual([]);
  await toggle.click();
  await expect.poll(visibleTabs).toEqual(['tab-components']);
  await panel.getByRole('tab',{name:'设置'}).click();
  await expect.poll(visibleTabs).toEqual(['tab-settings']);
  await panel.locator('#tab-components').click();
  await panel.getByRole('button',{name:'关闭会话面板'}).click();
  await panel.waitFor({state:'hidden'});
  expect(await visibleTabs()).toEqual([]);
  expect(errors).toEqual([]);
},20000);

it('overlays narrow stages, keeps the header fixed and does not move focus on open or dismissal',async()=>{
  const {page,errors,toggle,stageWidth}=await openSession(390,320);
  const dialog=page.getByRole('dialog',{name:'会话面板'});
  await toggle.click();
  await dialog.waitFor();
  expect(await dialog.locator(':focus').count()).toBe(0);
  await page.keyboard.press('Tab');
  expect(await dialog.getByRole('tab',{selected:true}).evaluate(el=>el.matches(':focus-visible'))).toBe(true);
  await page.getByRole('tab',{name:'设置'}).click();
  await expect.poll(async()=>(await dialog.boundingBox())?.x).toBe(48);
  expect(await stageWidth()).toBe(390);
  const tab=dialog.getByRole('tab',{name:'设置'});
  const top=(await tab.boundingBox())!.y;
  await dialog.getByRole('slider').scrollIntoViewIfNeeded();
  expect((await tab.boundingBox())!.y).toBe(top);
  await page.mouse.click(18,166);
  await dialog.waitFor({state:'hidden'});
  expect(await toggle.evaluate(el=>el.matches(':focus'))).toBe(false);
  await toggle.click();
  await dialog.getByRole('button',{name:'关闭会话面板'}).click();
  await dialog.waitFor({state:'hidden'});
  await toggle.click();
  await dialog.getByLabel('会话标题').press('Escape');
  await dialog.waitFor({state:'hidden'});
  expect(errors).toEqual([]);
},25000);
