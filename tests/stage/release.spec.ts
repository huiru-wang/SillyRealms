import {installZip} from '../fixtures/plugins/index.js';
import {expect,it} from 'vitest';
import {browser} from '../fixtures/browser.js';
import {author,status} from '../fixtures/extensions/index.js';
import {standard} from '../fixtures/model-credentials.js';

function root(id:string,source:string,preset=false){
  return author('test/'+id,undefined,'',{'components/Scene.tsx':source},preset?{...standard,id:'story',name:'Stage story'}:undefined,
    {components:[{id:'Scene',path:'components/Scene.tsx'}],slots:[{id:'scene',name:id,slot:'header',component:'Scene'}]});
}
it('loads both headers, stops analysis on disable and restores saved selections',async()=>{
  const {page,frame,requests,call,setup,enter,errors,model}=await browser(['ok','ok','ok','ok']);

  const {sessionId,session,runs}=await setup();
  const preset='plugin:test/vn#story';
  await installZip(call,await root('vn','export default ()=> <p>VN stage</p>',true));
  await installZip(call,await root('atlas',status));
  await enter(sessionId);
  await frame.getByText('waiting').waitFor();
  await frame.getByText('VN stage').waitFor();
  expect(await frame.getByText(/^(waiting|VN stage)$/).allTextContents()).toEqual(['waiting','VN stage']);
  expect(requests.filter(r=>r.path.endsWith('/providers/components')).map(r=>JSON.parse(r.body!).providerId).sort()).toEqual(['sillyrealms/world','test/atlas','test/vn']);
  expect(requests.filter(r=>r.path===session&&r.method==='PATCH'&&r.body?.includes('test/atlas'))).toHaveLength(0);
  const draft=frame.getByLabel('输入消息');
  await draft.fill('go');await draft.press('Control+Enter');
  await frame.getByText('hp 7').waitFor();
  const history=await call(runs);
  expect(history.items).toHaveLength(2);
  expect(model.requests).toHaveLength(2);
  expect(requests.filter(r=>r.path==='/agent/execute')).toHaveLength(1);
  expect(requests.some(r=>r.path===runs+'/'+history.items[0].id+'/data/set')).toBe(true);
  const settings=page.getByRole('button',{name:'会话面板',exact:true});
  await settings.click();
  const controls=page.locator('#session-panel').getByRole('switch',{name:/^(atlas|vn)$/});
  expect(await controls.evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label')))).toEqual(['atlas','vn']);
  await page.getByRole('switch',{name:'atlas'}).click();
  await expect.poll(()=>frame.getByText('hp 7').count()).toBe(0);
  await settings.click();
  await frame.getByText('VN stage').waitFor();
  expect((await call(session)).runtimeConfig.agentId).toBe('narrative');
  await page.locator('[data-preset]').click();await page.locator('[data-preset-id="'+preset+'"]').click();
  await expect.poll(async()=>(await call(session)).runtimeConfig.agentId).toBe(preset);
  await draft.fill('留给明天');
  await expect.poll(()=>page.evaluate(id=>JSON.parse(sessionStorage.getItem('sr:draft:'+id)??'null')?.text,sessionId)).toBe('留给明天');
  await page.goto('about:blank');
  await call('/plugins/test/vn/enabled','PATCH',{enabled:false});
  await enter(sessionId);
  expect(await frame.getByText('VN stage').count()).toBe(0);
  expect(await frame.locator('.sr-story').count()).toBe(1);
  expect(await draft.textContent()).toBe('留给明天');
  await draft.press('Control+Enter');
  await expect.poll(async()=>(await call(runs)).items[0].status==='completed'&&(await call(runs)).items.length).toBe(3);
  expect(await frame.getByRole('alert').count()).toBe(0);
  expect(model.requests).toHaveLength(3);
  await draft.fill('重新启用');
  expect((await call(session)).runtimeConfig.ui.components).toContainEqual({providerId:'test/vn',id:'scene',enabled:true});
  await page.goto('about:blank');
  await call('/plugins/test/vn/enabled','PATCH',{enabled:true});
  await enter(sessionId);
  await frame.getByText('VN stage').waitFor();
  await expect.poll(()=>page.locator('[data-preset]').getAttribute('data-preset')).toBe(preset);
  await draft.press('Control+Enter');
  await expect.poll(async()=>(await call(runs)).items[0].status==='completed'&&(await call(runs)).items.length).toBe(4);
  await page.goto('about:blank');
  expect(model.requests).toHaveLength(4);
  expect(requests.filter(r=>r.path.endsWith('/world/state/update'))).toHaveLength(1);
  expect(requests.filter(r=>r.path.startsWith('/world-sessions')&&r.method==='GET')).toHaveLength(0);
  expect(errors).toEqual([]);
},45000);
