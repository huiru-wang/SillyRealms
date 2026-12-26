import {installZip} from '../fixtures/plugins/index.js';
import {it,expect} from 'vitest';
import {browser} from '../fixtures/browser.js';
import {author} from '../fixtures/extensions/index.js';

const rule=(id:string,text:string)=>({id,name:id,description:id,roles:['assistant'],pattern:'Hello Player',replacement:{type:'markdown',text}});
const plugin=(messageRules:object[])=>author('demo/rewrite',undefined,'',{},undefined,{messageRules});
const probe=`
  const WorkerBase=window.Worker;
  window.stats={live:0,peak:0,counts:[]};
  window.Worker=class extends WorkerBase{
    constructor(...args){
      super(...args);
      // Stage components can also start the TSX compiler worker.
      this.matcher=String(args[0]).includes('message-matcher.worker');
      if(this.matcher)stats.peak=Math.max(stats.peak,++stats.live);
    }
    postMessage(data,...rest){if(data.rules)stats.counts.push(data.rules.length);super.postMessage(data,...rest)}
    terminate(){if(this.matcher)stats.live--;super.terminate()}
  }`;
it('counts applicable rules per role and never truncates or splits a 101-rule job',async()=>{
  const {setup,enter,call,frame,page,model}=await browser([]);
  const {sessionId,session}=await setup();
  await page.addInitScript(probe);
  const rules=Array.from({length:101},(_,i)=>rule('R'+i,'First'));
  await installZip(call,await plugin([...rules,{...rule('user','Second'),roles:['user']}]));
  await enter(sessionId);
  const counts=()=>frame.locator('body').evaluate(el=>Reflect.get(el.ownerDocument.defaultView!,'stats').counts);
  await frame.getByText('Hello Player',{exact:true}).waitFor();
  await frame.getByText(/100 条/).waitFor();
  expect(await counts()).toEqual([]);
  expect((await call(session)).runtimeConfig.ui.messageRules).toHaveLength(102);
  await page.getByRole('button',{name:'会话面板',exact:true}).click();
  await page.locator('#tab-rules').click();
  await page.getByText(/101 \/ 100/).waitFor();
  await page.getByRole('switch',{name:'R100',exact:true}).click();
  await frame.getByText('First',{exact:true}).waitFor();
  expect(await counts()).toEqual([100]);
  expect(await frame.getByText(/100 条/).count()).toBe(0);
  expect(model.requests).toHaveLength(0);
},30000);
it('schedules a loaded 250-message page four at a time and cancels stale reorders',async()=>{
  const {setup,enter,call,frame,page,requests,errors}=await browser([]);
  const {sessionId,runs}=await setup();
  await page.addInitScript(probe);
  await installZip(call,await plugin([rule('A','First'),rule('B','Second')]));
  await page.route('**'+runs,async route=>{
    const response=await route.fetch(),json=await response.json(),run=json.data.items[0];
    json.data.items=Array.from({length:250},(_,i)=>({...run,id:'r'+i,messages:[{...run.messages[0],id:'m'+i}]}));
    await route.fulfill({response,json});
  });
  await enter(sessionId);
  const count=(word:string)=>frame.getByText(word,{exact:true}).count();
  await expect.poll(()=>count('First'),{timeout:30000}).toBe(250);
  await page.getByRole('button',{name:'会话面板',exact:true}).click();
  await page.locator('#tab-rules').click();
  const move=()=>page.locator('[data-rule]').first().press('Alt+ArrowDown');
  await move();
  await expect.poll(()=>count('Second'),{timeout:30000}).toBe(250);
  const stats=()=>frame.locator('body').evaluate(el=>Reflect.get(el.ownerDocument.defaultView!,'stats')) as Promise<{live:number;peak:number;counts:number[]}>;
  const stable=await stats();
  expect(stable.counts).toEqual(Array(500).fill(2));
  expect(stable.peak).toBe(4);
  expect(stable.live).toBe(0);
  await move();
  await expect.poll(async()=>(await stats()).live).toBeGreaterThan(0);
  await move();
  await expect.poll(()=>count('Second'),{timeout:30000}).toBe(250);
  expect((await stats()).live).toBe(0);
  expect(await frame.getByRole('alert').count()).toBe(0);
  expect(requests.filter(r=>r.path===runs)).toHaveLength(1);
  expect(errors).toEqual([]);
},100000);
