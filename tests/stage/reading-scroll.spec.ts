import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {expect,it,onTestFinished} from 'vitest';
import {browser} from '../fixtures/browser.js';
import {installZip} from '../fixtures/plugins/index.js';
import {author} from '../fixtures/extensions/index.js';

type Sample={phase:string;time:number;top:number;bottom:number;writes:number;measures:number;away:boolean};
const trace=process.env.SR_SCROLL_TRACE;
const line='溪水绕过一排低矮的石屋。';

async function liveReader(){
  let push!:(value:string)=>void,finish!:()=>void,ready!:()=>void;
  const readyToWrite=new Promise<void>(r=>{ready=r;});
  const end=new Promise<void>(r=>{finish=r;});
  const env=await browser([emit=>{push=emit;ready();return end;}],true,resolve('distribution/dist'));
  onTestFinished(finish);
  const {page,frame}=env;
  const {sessionId}=await env.setup();
  await page.setViewportSize({width:1100,height:780});
  await env.enter(sessionId);
  const input=frame.getByLabel('输入消息');
  await input.fill('开门');
  await input.press('Control+Enter');
  await frame.getByLabel('停止生成').waitFor();
  await readyToWrite;
  const scroll=frame.locator('.sr-reading-scroll');
  const latest=frame.getByLabel('回到最新');
  const distance=()=>scroll.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop);
  const bottom=()=>expect.poll(distance,{timeout:3500}).toBeLessThan(1);
  const top=()=>scroll.evaluate(el=>el.scrollTop);
  const body=frame.locator('.sr-message.assistant .sr-message-markdown').last();
  push((line+'\n').repeat(48)+line);
  await expect.poll(top).toBeGreaterThan(500);
  await bottom();
  await scroll.hover();
  return {...env,scroll,latest,body,push,finish,distance,bottom,top,sessionId};
}

// Sample at the browser's display cadence. Count application writes and extent
// reads independently of native scrolling and of the sampler's own reads.
it('tracks streamed lines continuously and yields to small wheel and touch gestures',async()=>{
  const {scroll,frame,page,latest,push,bottom,finish,errors}=await liveReader();
  await scroll.evaluate(el=>{
    const win=el.ownerDocument.defaultView!;
    const top=Object.getOwnPropertyDescriptor(win.Element.prototype,'scrollTop')!;
    const extent=Object.getOwnPropertyDescriptor(win.Element.prototype,'scrollHeight')!;
    const frames:Sample[]=[];
    let writes=0,measures=0;
    Object.defineProperties(el,{
      scrollTop:{get:top.get!,set(value){writes++;top.set!.call(el,value);}},
      scrollHeight:{get(){measures++;return extent.get!.call(el);}},
    });
    Reflect.set(el,'samples',frames);
    Reflect.set(el,'phase','slow');
    function tick(time:number){
      frames.push({phase:Reflect.get(el,'phase'),time,top:top.get!.call(el),bottom:extent.get!.call(el)-el.clientHeight,
        writes,measures,away:!!el.ownerDocument.querySelector('.sr-story-latest')});
      writes=measures=0;
      if(el.isConnected)win.requestAnimationFrame(tick);
    }
    win.requestAnimationFrame(tick);
  });
  const phase=(name:string)=>scroll.evaluate((el,key)=>{Reflect.set(el,'phase',key);},name);
  const send=async(count:number,delay:number,text='\n'+line)=>{
    for(let i=0;i<count;i++){push(text);await wait(delay);}
  };
  const settle=async()=>{await wait(180);await bottom();await wait(80);};
  await send(4,330);
  await settle();
  await phase('fast');
  await send(36,24);
  await settle();
  await phase('burst');
  await send(3,125,('\n'+line).repeat(9));
  await settle();
  await phase('small');
  for(let i=0;i<6;i++){
    await page.mouse.wheel(0,-12);
    await wait(55);
    push('风');
    await wait(75);
  }
  await phase('wheel');
  await page.mouse.wheel(0,-450);
  await wait(100);
  await send(3,95);
  await phase('jump');
  await latest.click();
  await settle();
  await phase('touch');
  const client=await page.context().newCDPSession(page);
  await client.send('Emulation.setTouchEmulationEnabled',{enabled:true});
  const box=(await scroll.boundingBox())!;
  const touch=(type:'touchStart'|'touchMove'|'touchEnd',dy=0)=>client.send('Input.dispatchTouchEvent',{
    type,touchPoints:type==='touchEnd'?[]:[{x:box.x+box.width/2,y:box.y+130+dy}],
  });
  await touch('touchStart');
  for(let i=1;i<=6;i++){await touch('touchMove',i*35);await wait(12);}
  await touch('touchEnd');
  await phase('inertia');
  await send(7,90);
  await wait(350);
  await client.send('Emulation.setTouchEmulationEnabled',{enabled:false});
  await client.detach();
  await phase('manual');
  await scroll.hover();
  await page.mouse.wheel(0,100000);
  await bottom();
  await wait(100);
  await send(2,180);
  await settle();
  if(trace){
    await phase('chapter');
    push('\n\n'+Array.from({length:360},(_,i)=>i+'。她说：“**快看**，前面就是码头了。”'+line.repeat(5)).join('\n\n'));
    await settle();
    await phase('long');
    await send(70,32,'\n她在河边停了下来。');
    await settle();
  }
  await phase('finish');
  push('\n最后一行。');
  finish();
  await frame.getByLabel('发送消息').waitFor();
  await settle();
  const samples=await scroll.evaluate(el=>Reflect.get(el,'samples')) as Sample[];
  if(trace){
    await mkdir(trace,{recursive:true});
    const paints=await scroll.evaluate(el=>Reflect.get(el.ownerDocument.defaultView!,'__srPaint'));
    await writeFile(resolve(trace,'scroll.json'),JSON.stringify({samples,paints},null,2));
  }
  const during=(name:string)=>samples.filter(s=>s.phase===name);
  const steps=(frames:Sample[])=>frames.slice(1).map((s,i)=>s.top-frames[i]!.top);
  for(const name of ['slow','fast','burst','jump','finish',...trace?['long']:[]]){
    const frames=during(name),moves=steps(frames);
    expect(moves.every(d=>d>=0),name).toBe(true);
    expect(moves.filter(d=>d>0).length,name).toBeGreaterThan(3);
    expect(frames.at(-1)!.bottom-frames.at(-1)!.top,name).toBeLessThan(1);
    expect(frames.every(s=>s.writes<=1),name).toBe(true);
  }
  expect(Math.max(...steps(during('slow')))).toBeLessThan(24);
  expect(Math.max(...steps(during('burst')))).toBeLessThan(200);
  const small=during('small');
  expect(small.at(-1)!.bottom-small.at(-1)!.top).toBe(72);
  for(const name of ['small','wheel','touch','inertia']){
    const frames=during(name);
    expect(frames.every(s=>s.writes===0),name).toBe(true);
    expect(steps(frames).every(d=>d<=0),name).toBe(true);
    expect(frames.at(-1)!.away,name).toBe(true);
  }
  expect(steps(during('inertia')).filter(d=>d<0).length).toBeGreaterThan(1);
  expect(during('manual').at(-1)!.away).toBe(false);
  expect(errors).toEqual([]);
},45000);

it('cancels a moving target, keeps the selected passage anchored and honors reduced motion',async()=>{
  const {latest,body,page,push,finish,bottom,top,distance,frame,errors}=await liveReader();
  push(('\n\n'+line).repeat(20));
  await expect.poll(distance,{interval:10}).toBeGreaterThan(200);
  await page.mouse.wheel(0,-12);
  await latest.waitFor();
  await wait(90);
  const paused=await top();
  push('\n\n'+line);
  await wait(400);
  expect(await top()).toBe(paused);
  await page.emulateMedia({reducedMotion:'reduce'});
  await latest.click();
  expect(await distance()).toBeLessThan(1);
  const target=body.locator('p').nth(3);
  await target.evaluate(el=>el.scrollIntoView({block:'start'}));
  await latest.waitFor();
  const offset=()=>target.evaluate(el=>el.getBoundingClientRect().top);
  const y=await offset();
  await target.evaluate(el=>{
    const selection=el.ownerDocument.getSelection()!;
    selection.setBaseAndExtent(el.firstChild!,4,el.firstChild!,0);
  });
  const above=body.locator('p').first();
  const before=await top();
  await above.evaluate(el=>{el.style.paddingTop='86px';});
  await expect.poll(top).toBeCloseTo(before+86,0);
  await expect.poll(offset).toBeCloseTo(y,0);
  await above.evaluate(el=>el.removeAttribute('style'));
  await expect.poll(top).toBeCloseTo(before,0);
  await expect.poll(offset).toBeCloseTo(y,0);
  await page.setViewportSize({width:800,height:700});
  await expect.poll(offset).toBeCloseTo(y,0);
  const fixed=await top();
  push('\n\n后续正文。');
  await expect.poll(()=>body.textContent()).toContain('后续正文。');
  expect(await top()).toBe(fixed);
  expect(await body.evaluate(el=>el.ownerDocument.getSelection()!.toString())).toBe(line.slice(0,4));
  await latest.click();
  const prior=await top();
  push('\n\n再添一行。');
  await expect.poll(top).toBeGreaterThan(prior);
  expect(await distance()).toBeLessThan(1);
  await page.setViewportSize({width:1100,height:810});
  await bottom();
  finish();
  await frame.getByLabel('发送消息').waitFor();
  await bottom();
  expect(errors).toEqual([]);
},25000);

it.each([false,true])('starts at the latest message and holds the visible turn while paging back (aside=%s)',async aside=>{
  const {setup,call,enter,frame,page,errors}=await browser(Array(7).fill('ok'),true,resolve('distribution/dist'));
  const {runs,sessionId}=await setup();
  if(aside)await installZip(call,await author('demo/scroll',undefined,'',{
    'components/Info.tsx':'export default function Info(){return <div style={{height:1800}}>History</div>}'
  },undefined,{
    components:[{id:'Info',path:'components/Info.tsx'}],
    slots:[{slot:'story.run.aside',id:'info',name:'Info',component:'Info'}]
  }));
  if(aside)await call('/sessions/'+sessionId,'PATCH',{storyRunAsideExpanded:true});
  for(let i=1;i<=7;i++)await call(runs,'POST',{agentId:'narrative',input:'第'+i+'轮 '+line.repeat(10)});
  await enter(sessionId);
  const scroll=frame.locator('.sr-reading-scroll');
  const earlier=frame.getByText('更早的轮次');
  await earlier.waitFor();
  const distance=()=>scroll.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop);
  await expect.poll(distance).toBeLessThan(1);
  await scroll.evaluate(el=>{el.scrollTop=0;});
  await frame.getByLabel('回到最新').waitFor();
  if(aside)await frame.locator('.sr-turn').first().locator('.stage-aside').waitFor();
  const id=await frame.locator('[data-run]').first().getAttribute('data-run');
  const offset=()=>frame.locator('[data-run="'+id+'"]').evaluate(el=>el.getBoundingClientRect().top);
  const y=await offset();
  await earlier.click();
  await earlier.waitFor({state:'hidden'});
  await expect.poll(offset).toBeCloseTo(y,0);
  expect(await scroll.evaluate(el=>el.scrollTop)).toBeGreaterThan(100);
  await frame.getByLabel('回到最新').click();
  await expect.poll(distance).toBeLessThan(1);
  await page.reload();
  await earlier.waitFor();
  await expect.poll(distance).toBeLessThan(1);
  expect(errors).toEqual([]);
},35000);

it('restores a live snapshot at high pixel density without replaying history',async()=>{
  const {page,frame,push,body,finish,latest,distance,errors}=await liveReader();
  const client=await page.context().newCDPSession(page);
  await client.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,mobile:false,deviceScaleFactor:2});
  await page.reload();
  await frame.getByLabel('停止生成').waitFor();
  await expect.poll(()=>body.textContent()).toContain(line);
  expect(await distance()).toBeLessThan(1);
  expect(await latest.count()).toBe(0);
  push(('\n'+line).repeat(4)+'尾声');
  await expect.poll(()=>body.textContent()).toContain('尾声');
  await expect.poll(distance).toBeLessThan(1);
  expect(await latest.count()).toBe(0);
  finish();
  await frame.getByLabel('发送消息').waitFor();
  await expect.poll(distance).toBeLessThan(1);
  await client.detach();
  expect(errors).toEqual([]);
},25000);
