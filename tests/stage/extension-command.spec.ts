import {resolve} from 'node:path';
import {it,expect} from 'vitest';
import {browser,shippedCommandCount} from '../fixtures/browser.js';
import {textConfig} from '../fixtures/model-credentials.js';
import {commandPack} from '../fixtures/plugins/command.js';
import {installZip,pack,manifest,script} from '../fixtures/plugins/index.js';

it('uses the shipped inn, a temporary command and a plugin header on two origins',async()=>{
  const {page,frame,enter,call,requests,model,errors}=await browser(['ok','unicode','unchanged'],true,resolve('distribution/dist'));

  await installZip(call,await commandPack());
  await call('/api-model-configs','POST',textConfig);
  const worldId='sr-world-xiaofanguan';
  const {sessionId}=await call('/world-sessions','POST',{worldId,openingId:'morning-service',userCharacterId:'keeper'});
  await installZip(call,await pack({...manifest,name:'VN'},script,{'components/Widget.tsx':"import {useSRWorld} from '@sillyrealms/sdk';export default ()=> <b>VN {useSRWorld().name}</b>;"}));
  await enter(sessionId);
  await frame.getByText('对面的包子铺',{exact:false}).first().waitFor();
  expect(requests.some(r=>r.path.endsWith('/components')&&r.body?.includes('InnLedger'))).toBe(true);
  await frame.getByRole('button',{name:'角色',exact:true}).click();
  await frame.getByText('掌柜和姐妹俩').waitFor();
  const draft=frame.getByLabel('输入消息'),stage=page.getByRole('button',{name:'会话面板',exact:true});
  await draft.fill('在厨房');
  await frame.getByLabel('命令',{exact:true}).click();
  const menu=frame.getByRole('listbox');
  expect(await menu.locator('strong').allTextContents()).toEqual(['系统','插件']);
  expect(await menu.innerText()).not.toMatch(/\/(usage|status)/);
  expect(await menu.getByRole('group').nth(1).evaluate(el=>el.ownerDocument.defaultView!.getComputedStyle(el).borderTopWidth)).toBe('1px');
  if(process.env.SR_USAGE_SHOTS)await menu.screenshot({path:process.env.SR_USAGE_SHOTS+'/command-groups.png',animations:'disabled'});
  await frame.getByRole('option',{name:/临时指令/}).click();
  expect(await draft.textContent()).toContain('在厨房');
  await expect.poll(()=>frame.getByLabel('命令',{exact:true}).getAttribute('data-command-count')).toBe(String(shippedCommandCount+1));
  await draft.fill('/probe');await draft.press('Control+Enter');
  await frame.getByRole('tab',{name:'临时指令',exact:true}).click();
  await frame.getByText('结果 Okay',{exact:false}).first().waitFor();
  expect(model.requests).toHaveLength(1);
  expect(model.requests[0]?.payload.tools??[]).toHaveLength(0);
  expect((await call('/sessions/'+sessionId+'/threads/main/runs')).items).toHaveLength(1);
  await draft.fill('准备营业');
  await draft.evaluate(el=>el.setAttribute('data-initial','true'));
  await stage.click();await page.getByRole('switch',{name:'临时指令'}).click();await stage.click();
  await frame.getByText('VN 小饭馆').waitFor();
  expect(await draft.textContent()).toBe('准备营业');
  expect(await draft.getAttribute('data-initial')).toBe('true');
  expect(await frame.locator('.sr-story').count()).toBe(1);
  expect(await frame.getByLabel('命令',{exact:true}).getAttribute('data-command-count')).toBe(String(shippedCommandCount));
  expect(requests.filter(r=>r.path==='/sessions/'+sessionId+'/ui/prepare')).toHaveLength(1);
  await page.reload();await frame.getByText('VN 小饭馆').waitFor();
  expect(requests.filter(r=>r.path.endsWith('/components')&&r.body?.includes('CommandProbe'))).toHaveLength(1);
  await stage.click();await page.getByRole('switch',{name:'临时指令'}).click();await stage.click();
  await frame.locator('.sr-story').waitFor();
  await expect.poll(()=>frame.getByLabel('命令',{exact:true}).getAttribute('data-command-count')).toBe(String(shippedCommandCount+1));
  await draft.press('Control+Enter');
  await frame.getByText('去🏠吃饭').waitFor();
  expect(await draft.locator('.cm-line').evaluateAll(lines=>lines.map(line=>{const copy=line.cloneNode(true) as typeof line;copy.querySelector('.cm-placeholder')?.remove();return copy.textContent;}))).toEqual(['']);
  await expect.poll(()=>model.requests.length).toBe(3);
  expect(model.requests[2]!.payload.messages.at(-1)?.content).toContain('【本轮状态结算】');
  expect(errors).toEqual([]);
},50000);

it('accepts a second command and a normal turn while an earlier command is pending',async()=>{
  const {setup,call,enter,frame,model,errors}=await browser(['hold','ok','ok']);
  const {sessionId,runs}=await setup();
  await installZip(call,await commandPack());
  await enter(sessionId);
  const draft=frame.getByLabel('输入消息'),send=frame.getByLabel('发送消息',{exact:true});
  await expect.poll(()=>frame.getByLabel('命令',{exact:true}).getAttribute('data-command-count')).toBe('3');
  await draft.fill('/probe fail');
  await draft.press('Control+Enter');
  try{
    await expect.poll(()=>model.requests.length).toBe(1);
    await expect.poll(()=>draft.locator('.cm-placeholder').count()).toBe(1);
    await draft.fill('/probe');
    expect(await send.isEnabled()).toBe(true);
    await send.click();
    await frame.getByText('结果 Okay').waitFor();
    await draft.fill('继续');
    await send.click();
    await expect.poll(async()=>(await call(runs)).items.map((run:{status:string})=>run.status))
      .toEqual(['completed','completed']);
    await draft.fill('下一条草稿');
  }finally{model.release();}
  await frame.getByRole('alert').filter({hasText:'临时指令失败'}).waitFor();
  expect(await draft.textContent()).toBe('下一条草稿');
  expect(model.requests).toHaveLength(3);
  expect(errors).toEqual([]);
},30000);

it('cancels an unmounted command and restores the prediction without invoking a model on reopen',async()=>{
  const {setup,call,requests,page,enter,frame,model}=await browser(['hold','ok','ok'],true,resolve('distribution/dist'));

  const {sessionId,runs}=await setup();
  await installZip(call,await pack(manifest,script,{'components/Widget.tsx':"export default ()=> <b>VN</b>;"}));
  await installZip(call,await commandPack({completed:true}));
  await enter(sessionId);
  const draft=frame.getByLabel('输入消息'),stage=page.getByRole('button',{name:'会话面板',exact:true});
  await expect.poll(()=>frame.getByLabel('命令',{exact:true}).getAttribute('data-command-count')).toBe(String(shippedCommandCount+1));
  await draft.fill('/probe');await draft.press('Control+Enter');
  await expect.poll(()=>model.requests.length).toBe(1);
  const cancelled=page.waitForEvent('requestfailed',{predicate:r=>r.url().endsWith('/agent/execute')});
  await stage.click();await page.getByRole('switch',{name:'临时指令'}).click();await stage.click();await frame.getByText('VN').waitFor();
  await cancelled;
  model.release();
  expect((await call(runs)).items).toHaveLength(1);
  await stage.click();await page.getByRole('switch',{name:'临时指令'}).click();await stage.click();
  await frame.locator('.sr-story').waitFor();
  await draft.fill('turn');await draft.press('Control+Enter');
  await frame.locator('[data-prediction]').waitFor();
  expect(model.requests).toHaveLength(3);
  expect(requests.filter(r=>r.path.endsWith('/agent/execute')).every(r=>!JSON.parse(r.body!).tools.length)).toBe(true);
  await page.reload();
  await frame.locator('[data-prediction]').waitFor();
  await draft.press('Tab');
  expect(await draft.textContent()).toBe('Okay');
  expect((await call(runs)).items).toHaveLength(2);
  expect(model.requests).toHaveLength(3);
},35000);
