import {resolve} from 'node:path';
import {expect,it,vi} from 'vitest';
import {browser} from '../fixtures/browser.js';
import {textConfig} from '../fixtures/model-credentials.js';
import {choice} from '../fixtures/world.js';

const dist=resolve('distribution/dist');

it.each([
  {locale:'zh-CN',width:1280,theme:'warm-white',remove:'删除模型配置',confirm:'删除并清除引用',defaultLabel:'应用设置 · 默认文本模型'},
  {locale:'en',width:390,theme:'neutral-gray',remove:'Delete model configuration',confirm:'Delete and unlink',defaultLabel:'App settings · Default text model'},
  {locale:'ja',width:340,theme:'warm-white',remove:'モデル設定を削除',confirm:'参照を解除して削除',defaultLabel:'アプリ設定 · 既定のテキストモデル'},
])('shows the default and session titles on the first click, deletes on the second in $locale',async({locale,width,theme,remove,confirm,defaultLabel})=>{
  const {page,call,setup,requests,errors,webOrigin}=await browser([],true,dist);
  await call('/app-settings','PATCH',{locale});
  const {session,modelConfigId}=await setup();
  await call('/world-sessions','POST',{...choice,title:'A second session'});
  await page.setViewportSize({width,height:844});
  await page.addInitScript(id=>localStorage.setItem('sr:appearance',JSON.stringify({id})),theme);
  await page.goto(webOrigin+'/#/models/'+modelConfigId);
  await page.getByRole('button',{name:remove,exact:true}).click();
  const dialog=page.getByRole('dialog');
  const action=dialog.getByRole('button',{name:confirm,exact:true});
  await action.waitFor();
  expect(await dialog.innerText()).toContain(defaultLabel);
  expect(await dialog.locator('li').allInnerTexts()).toEqual(expect.arrayContaining(['demo · Start','demo · A second session']));
  expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  expect(await action.isEnabled()).toBe(true);
  expect(requests.some(r=>r.method==='DELETE')).toBe(false);
  if(process.env.SR_MODEL_SHOTS)await page.screenshot({path:process.env.SR_MODEL_SHOTS+'/delete-'+locale+'.png',animations:'disabled'});
  await action.click();
  await dialog.waitFor({state:'hidden'});
  expect(requests.filter(r=>r.method==='DELETE')).toHaveLength(1);
  expect((await call('/app-settings')).defaultApiModelConfigId).toBeNull();
  expect((await call(session)).runtimeConfig.apiModelConfigId).toBeNull();
  expect((await call('/api-model-configs')).items).toEqual([]);
  expect(errors).toEqual([]);
},25000);

it('refreshes a stale preview and lets the user expand the full list or cancel',async()=>{
  const {page,call,setup,webOrigin,errors}=await browser([],true,dist);
  const {modelConfigId}=await setup();
  for(let i=1;i<=5;i++)await call('/world-sessions','POST',{...choice,title:'会话 '+i});
  await page.goto(webOrigin+'/#/models/'+modelConfigId);
  await page.getByLabel('删除模型配置').click();
  const dialog=page.getByRole('dialog');
  await dialog.getByText('查看全部 6 个会话').click();
  expect(await dialog.locator('li').count()).toBe(6);
  await dialog.getByText('收起',{exact:true}).click();
  expect(await dialog.locator('li').count()).toBe(5);
  await call('/world-sessions','POST',{...choice,title:'新增会话'});
  await dialog.getByText('删除并清除引用').click();
  await dialog.getByText('查看全部 7 个会话').click();
  expect(await dialog.getByRole('alert').innerText()).toContain('模型配置或引用已变化');
  expect(await dialog.innerText()).toContain('新增会话');
  await dialog.getByText('取消',{exact:true}).click();
  expect((await call('/app-settings')).defaultApiModelConfigId).toBe(modelConfigId);
  expect((await call('/api-model-configs/'+modelConfigId+'/references')).sessions).toHaveLength(7);
  expect(errors).toEqual([]);
},25000);

it('prevents deletion when the preview fails, retries and offers a simple confirmation without references',async()=>{
  const {page,call,setup,webOrigin,errors}=await browser([],true,dist);
  await setup();
  const {id}=await call('/api-model-configs','POST',{...textConfig,name:'Extra'});
  const path='/api-model-configs/'+id;
  await page.route('**'+path+'/references',route=>route.fulfill({status:503,json:{success:false,errorCode:'SHUTDOWN'}}),{times:1});
  await page.goto(webOrigin+'/#/models/'+id);
  await page.getByLabel('删除模型配置').click();
  const dialog=page.getByRole('dialog');
  await dialog.getByRole('alert').waitFor();
  const action=dialog.getByText('确认删除',{exact:true});
  expect(await action.isDisabled()).toBe(true);
  await dialog.getByText('重新读取',{exact:true}).click();
  await dialog.getByText(/删除“Extra”/).waitFor();
  expect(await dialog.locator('li').count()).toBe(0);
  if(process.env.SR_MODEL_SHOTS)await page.screenshot({path:process.env.SR_MODEL_SHOTS+'/unreferenced.png',animations:'disabled'});
  await action.click();
  await dialog.waitFor({state:'hidden'});
  expect((await call('/api-model-configs')).items.map((item:{name:string})=>item.name)).toEqual(['Text']);
  expect(errors).toEqual([]);
},25000);

it('clears the live model picker and keeps the draft, applying the new default only on re-entry',async()=>{
  const {page,setup,enter,frame,webOrigin,requests,errors,call}=await browser([],true,dist);
  const {sessionId,session,modelConfigId}=await setup();
  const other=await call('/api-model-configs','POST',{...textConfig,name:'Next'});
  await call('/app-settings','PATCH',{defaultApiModelConfigId:other.id});
  await enter(sessionId);
  const picker=page.locator('[data-connection]');
  await expect.poll(()=>picker.getAttribute('title')).toBe('Text');
  const input=frame.getByLabel('输入消息');
  await input.fill('未发送的内容');
  const management=await page.context().newPage();
  await management.goto(webOrigin+'/#/models/'+modelConfigId);
  await management.getByLabel('删除模型配置').click();
  const dialog=management.getByRole('dialog');
  await dialog.getByText(/重新打开时将使用应用默认模型/).waitFor();
  await dialog.getByText('删除并清除引用').click();
  await dialog.waitFor({state:'hidden'});
  await expect.poll(()=>picker.getAttribute('data-connection')).toBe('');
  await picker.click();
  const options=page.locator('[role=dialog][popover]');
  await options.locator('[title="Next"]').waitFor();
  expect(await options.locator('[title="Text"]').count()).toBe(0);
  expect(await input.textContent()).toBe('未发送的内容');
  await page.reload();
  await expect.poll(()=>picker.getAttribute('data-connection')).toBe(other.id);
  expect(await input.textContent()).toBe('未发送的内容');
  expect(requests.filter(r=>r.path===session&&r.method==='PATCH')).toHaveLength(0);
  expect(requests.filter(r=>r.path===session+'/ui/prepare')).toHaveLength(2);
  expect(errors).toEqual([]);
},25000);

it('shows a default-only reference and distinguishes failed credential cleanup from a failed deletion',async()=>{
  const {page,call,webOrigin,options}=await browser([],true,dist);
  const {id}=await call('/api-model-configs','POST',textConfig);
  await page.goto(webOrigin+'/#/models/'+id);
  await page.getByLabel('删除模型配置').click();
  const dialog=page.getByRole('dialog');
  await dialog.getByText('应用设置 · 默认文本模型').waitFor();
  expect(await dialog.locator('li').count()).toBe(0);
  const deletion=vi.spyOn(options.credentials,'delete').mockRejectedValueOnce(Error('fixture vault error'));
  await dialog.getByText('删除并清除引用').click();
  await dialog.waitFor({state:'hidden'});
  await page.getByText(/模型配置已删除，相关引用已清除，但凭据清理失败/).waitFor();
  expect(deletion).toHaveBeenCalledTimes(1);
  expect((await call('/app-settings')).defaultApiModelConfigId).toBeNull();
  await page.getByText('还没有模型配置').waitFor();
},20000);
