import {it,expect} from 'vitest';
import {resolve} from 'node:path';
import {browser} from '../fixtures/browser.js';
import {choice,runCard} from '../fixtures/world.js';
import {textConfig} from '../fixtures/model-credentials.js';

it('shows one nonblocking world notice for saved changes and releases it with the slot',async()=>{
  const {page,frame,enter,call,requests,errors}=await browser([]);
  await call('/api-model-configs','POST',textConfig);
  await call('/worlds/import','POST',runCard());
  const {sessionId}=await call('/world-sessions','POST',choice);
  const state='/sessions/'+sessionId+'/world/state/';
  const update=(target:object,path:string,value:unknown)=>call(state+'update','POST',{target,updates:[{path,value}]});
  const [{runId,version}]=await call(state+'query','POST',{target:{scope:'run'},paths:['money']});
  await enter(sessionId);
  const status=frame.locator('.stage-floating [role="status"]');
  const notice=frame.getByText('世界状态已更新',{exact:true});
  await status.waitFor({state:'attached'});
  const draft=frame.getByLabel('输入消息');
  await draft.fill('正在输入');
  await update({scope:'session'},'hp',9);
  await update({scope:'session'},'hp',-1);
  expect(await notice.count()).toBe(0);
  await update({scope:'run',runId,expectedVersion:version},'money',450);
  await notice.waitFor();
  expect(await draft.evaluate(el=>el===el.ownerDocument.activeElement)).toBe(true);
  expect(await notice.evaluate(el=>el.ownerDocument.defaultView!.getComputedStyle(el).pointerEvents)).toBe('none');
  const fits=()=>notice.evaluate(el=>{
    const doc=el.ownerDocument,box=el.getBoundingClientRect(),composer=doc.querySelector('.frame-composer')!.getBoundingClientRect();
    return box.left>=0 && Math.abs(doc.defaultView!.innerWidth-box.right-16)<1 && box.bottom<=composer.top-7;
  });
  await expect.poll(fits).toBe(true);
  await notice.waitFor({state:'detached'});
  await page.setViewportSize({width:390,height:760});
  await update({scope:'global'},'night',true);
  await notice.waitFor();
  await expect.poll(fits).toBe(true);
  await update({scope:'session'},'hp',8);
  expect(await notice.count()).toBe(1);
  await page.getByRole('button',{name:'会话面板',exact:true}).click();
  const toggle=page.getByRole('switch',{name:'状态更新提示'});
  await toggle.click();
  await status.waitFor({state:'detached'});
  await update({scope:'session'},'hp',7);
  await toggle.click();
  await status.waitFor({state:'attached'});
  expect(await notice.count()).toBe(0);
  await update({scope:'session'},'hp',6);
  await notice.waitFor();
  expect(await draft.textContent()).toContain('正在输入');
  expect(requests.filter(r=>r.path.startsWith(state))).toEqual([]);
  expect(errors).toEqual([]);
},30000);

it.each([
  {locale:'en',theme:'warm-white',width:1180,label:'World state updated'},
  {locale:'ja',theme:'neutral-gray',width:360,label:'世界の状態を更新しました'},
])('renders a localized notice in $theme at $width px',async({locale,theme,width,label})=>{
  const {page,frame,setup,call,webOrigin,errors}=await browser([],true,resolve('distribution/dist'));
  const {session,sessionId}=await setup();
  await call('/app-settings','PATCH',{locale});
  await page.addInitScript(id=>localStorage.setItem('sr:appearance',JSON.stringify({id})),theme);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.setViewportSize({width,height:780});
  await page.goto(webOrigin+'/?sessionId='+sessionId);
  await frame.locator('.stage-floating [role="status"]').waitFor({state:'attached'});
  await call(session+'/world/state/update','POST',{target:{scope:'session'},updates:[{path:'hp',value:5}]});
  const notice=frame.getByText(label,{exact:true});
  await notice.waitFor();
  expect(await notice.evaluate(el=>el.getAnimations().length)).toBe(0);
  const box=(await notice.boundingBox())!;
  expect(box.x).toBeGreaterThan(0);
  expect(box.x+box.width).toBeLessThan(width);
  if(process.env.SR_NOTICE_SHOTS)await page.screenshot({path:resolve(process.env.SR_NOTICE_SHOTS,locale+'.png')});
  expect(errors).toEqual([]);
},30000);
