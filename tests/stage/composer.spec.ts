import {it,expect} from 'vitest';
import {browser} from '../fixtures/browser.js';

it('aligns the placeholder and draft with the collapse icon as the toolbar resizes',async()=>{
  const {page,frame,setup,enter,webOrigin}=await browser([],false);
  const {sessionId}=await setup();
  await page.goto(webOrigin);
  for(const [width,theme] of [[1180,'neutral-gray'],[390,'warm-white'],[350,'neutral-gray']] as const){
    await page.setViewportSize({width,height:800});
    await page.evaluate(id=>localStorage.setItem('sr:appearance',JSON.stringify({id})),theme);
    await enter(sessionId);
    const input=frame.getByLabel('输入消息');
    await input.fill('');
    const icon=frame.getByRole('button',{name:'收起输入框'}).locator('rect');
    const left=await icon.evaluate(el=>el.getBoundingClientRect().left);
    const placeholder=await input.locator('.cm-placeholder').evaluate(el=>el.getBoundingClientRect().left);
    expect(Math.abs(placeholder-left)).toBeLessThan(1);
    await input.fill('写下一条回复');
    const text=await input.locator('.cm-line').evaluate(el=>{
      const range=el.ownerDocument.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect().left;
    });
    expect(Math.abs(text-left)).toBeLessThan(1);
  }
},25000);

it('works without World provider, preserves IME, voice and changed draft, reopens without duplicate admission',async()=>{
  const {model,page,frame,setup,enter,call,requests,errors}=await browser(['hold','delay'],false);
  const {sessionId,runs}=await setup();
  await page.addInitScript(()=>{
    if(Reflect.get(globalThis,"parent")!==globalThis)return;
    Object.assign(globalThis,{SpeechRecognition:class{
      onresult?: (v:object)=>void;
      start(){setTimeout(()=>this.onresult?.({results:[[{transcript:'旧语音'}]]}),350);}
      abort(){}
    }});
  });
  await page.setViewportSize({width:390,height:720});
  await enter(sessionId);
  const input=frame.getByLabel('输入消息');
  await input.fill('候选');await input.dispatchEvent('compositionstart');await input.press('Control+Enter');await input.dispatchEvent('compositionend');
  expect(requests.filter(r=>r.method==='POST'&&r.path===runs)).toHaveLength(0);
  await frame.getByLabel('开始语音输入').click();
  await input.fill('修改后的草稿');
  await page.waitForTimeout(420);
  expect(await input.textContent()).toBe('修改后的草稿');
  await page.route('**'+runs,route=>route.fulfill({status:409,headers:{'Access-Control-Allow-Origin':'*'},json:{success:false,errorCode:'THREAD_BUSY'}}),{times:1});
  await input.fill('一'.repeat(5000));await frame.getByLabel('发送消息').click();
  await frame.getByRole('alert').waitFor();
  expect(await input.textContent()).toHaveLength(5000);
  await input.fill('开门');await input.press('Control+Enter');
  await frame.getByLabel('停止生成').waitFor();
  await input.fill('新草稿');
  await frame.getByLabel('命令',{exact:true}).click();
  await frame.getByRole('option',{name:/^用量/}).click();
  await frame.getByRole('dialog',{name:'用量'}).locator('[aria-busy=false]').waitFor();
  expect(await frame.getByLabel('停止生成').isVisible()).toBe(true);
  expect(await input.textContent()).toBe('新草稿');
  expect(model.requests).toHaveLength(1);
  await page.reload();await frame.getByLabel('停止生成').waitFor();
  expect(await input.textContent()).toBe('新草稿');
  model.release();
  await frame.getByText('Okay').waitFor();
  expect(model.requests).toHaveLength(1);
  expect((await call(runs)).items).toHaveLength(2);
  await input.press('Control+Enter');
  await frame.getByLabel('停止生成').click();
  await frame.getByLabel('发送').waitFor();
  expect((await call(runs)).items[0].status).toBe('stopped');
  await input.fill('一'.repeat(5000));await frame.getByLabel('发送消息').click();
  await expect.poll(async()=>(await call(runs)).items[0].budgetFailure?.kind).toBe('fixed');
  await input.fill('/会话状态');await input.press('Enter');
  await frame.getByRole('dialog',{name:'会话状态'}).getByText(/本轮估算/).waitFor();
  await page.keyboard.press('Escape');
  expect(await input.locator('.cm-line').evaluateAll(lines=>lines.map(line=>{const copy=line.cloneNode(true) as typeof line;copy.querySelector('.cm-placeholder')?.remove();return copy.textContent;}))).toEqual(['']);
  expect(model.requests).toHaveLength(2);
  expect(errors).toEqual([]);
},40000);

it('keeps tap dictation editable and sends only once after a two-second hold',async()=>{
  const {page,frame,setup,enter,model,errors}=await browser(['ok'],false);
  const {sessionId}=await setup();
  await page.addInitScript(()=>{
    Object.assign(globalThis,{SpeechRecognition:class{
      onresult?: (v:object)=>void;
      onend?:()=>void;
      start(){setTimeout(()=>this.onresult?.({results:[[{transcript:'出发'}]]}),60);}
      stop(){this.onend?.();}
      abort(){}
    }});
  });
  await enter(sessionId);
  const input=frame.getByLabel('输入消息');
  const mic=frame.getByLabel('开始语音输入');
  await mic.click();
  await expect.poll(()=>input.textContent()).toBe('出发');
  await frame.locator('.sr-stage-mic').click();
  await mic.waitFor();
  expect(model.requests).toHaveLength(0);
  await input.fill('');
  await mic.click({delay:2100});
  await frame.getByText('Okay').waitFor();
  expect(model.requests).toHaveLength(1);
  expect(errors).toEqual([]);
},30000);
