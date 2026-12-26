import {resolve} from 'node:path';
import {expect,it,onTestFinished} from 'vitest';
import {browser} from '../fixtures/browser.js';
import {installZip,manifest,pack,script} from '../fixtures/plugins/index.js';
import {author} from '../fixtures/extensions/index.js';

function stream(){
  let write!:(text:string)=>void,finish!:()=>void,ready!:()=>void;
  const started=new Promise<void>(r=>{ready=r;});
  const done=new Promise<void>(r=>{finish=r;});
  const answer=(emit:(text:string)=>void)=>{
    write=emit;
    ready();
    return done;
  };
  return {answer,finish,async push(text:string){await started;write(text);}};
}

const probe=`
  const start=Element.prototype.animate;
  window.reveals=[];
  Element.prototype.animate=function(frames,options){
    const result=start.call(this,frames,options);
    if(this.hasAttribute('data-sr-reveal')){
      const {duration,delay}=result.effect.getTiming();
      reveals.push({text:this.textContent,duration,delay});
      if(window.pauseForSample){result.pause();result.currentTime=190;}
    }
    return result;
  };
`;
type RecordEntry={text:string;duration:number;delay:number};
async function reader({theme='neutral-gray',width=1200,withTool=false,style=''}={}){
  const reply=stream();
  const env=await browser(withTool?['note',reply.answer]:[reply.answer],true,resolve('distribution/dist'));
  onTestFinished(reply.finish);
  const {sessionId,runs}=await env.setup();
  const {frame,page}=env;
  await page.addInitScript(probe);
  await page.addInitScript(value=>localStorage.setItem('sr:appearance',JSON.stringify(value)),{id:theme,...style&&{style}});
  await page.setViewportSize({width,height:780});
  const body=frame.locator('.sr-message.assistant .sr-message-markdown').last();
  const history=()=>frame.locator('body').evaluate(el=>Reflect.get(el.ownerDocument.defaultView!,'reveals')) as Promise<RecordEntry[]>;
  async function start(){
    await env.enter(sessionId);
    const input=frame.getByLabel('输入消息');
    await input.fill('开门');await input.press('Control+Enter');
    await frame.getByLabel('停止生成').waitFor();
  }
  return {...env,...reply,start,body,history,sessionId,runs};
}

it.each([['neutral-gray',1200],['warm-white',390]] as const)('overlaps fresh prose only, retains stable DOM and finishes as static Markdown in %s',async(theme,width)=>{
  const {start,body,history,page,frame,errors,push,finish,enter,sessionId}=await reader({theme,width});
  await start();
  expect(await history()).toEqual([]);
  expect(await frame.locator('.sr-typing').count()).toBe(0);
  await frame.locator('body').evaluate(el=>Reflect.set(el.ownerDocument.defaultView!,'pauseForSample',true));
  const first='她轻轻推开房门，窗外的阳光洒进屋内。';
  await push(first);
  await expect.poll(()=>body.textContent()).toContain(first);
  const initial=await history();
  expect(initial.map(item=>item.text).join('')).toBe(first);
  expect(initial.length).toBeGreaterThan(2);
  expect(initial[0]!.delay).toBeLessThanOrEqual(0);
  expect(initial[0]!.duration).toBe(360);
  expect(initial[1]!.delay-initial[0]!.delay).toBeGreaterThan(55);
  expect(initial[1]!.delay).toBeLessThan(initial[0]!.duration);
  expect(initial.at(-1)!.delay).toBeGreaterThan(230);
  expect(initial.at(-1)!.delay).toBeLessThanOrEqual(320);
  const fades=body.locator('[data-sr-reveal]');
  const alpha=await fades.evaluateAll(nodes=>nodes.map(el=>Number(el.ownerDocument.defaultView!.getComputedStyle(el).opacity)));
  expect(alpha[0]).toBeGreaterThan(.5);
  expect(alpha[0]).toBeLessThan(.85);
  expect(alpha[0]).toBeGreaterThan(alpha[1]!);
  expect(alpha[1]).toBeGreaterThan(0);
  if(process.env.SR_STREAM_SHOTS)await page.screenshot({path:process.env.SR_STREAM_SHOTS+'/'+theme+'-stream.png'});
  await body.evaluate(el=>{
    Reflect.set(el.ownerDocument.defaultView!,'pauseForSample',false);
    for(const animation of el.getAnimations({subtree:true}))animation.play();
  });
  await expect.poll(()=>fades.count()).toBe(0);
  await body.evaluate(el=>{
    const p=el.firstElementChild!;
    Reflect.set(el,'stable',p);
    const range=el.ownerDocument.createRange();
    range.selectNodeContents(p);
    const selection=el.ownerDocument.getSelection()!;
    selection.removeAllRanges();selection.addRange(range);
  });
  await push('\n\n她说：“门外的 **风');
  await expect.poll(()=>body.textContent()).toContain('门外的');
  const beforeClose=(await history()).length;
  await push('景** 真好。”');
  await body.locator('strong').filter({hasText:'风景'}).waitFor();
  const closing=(await history()).slice(beforeClose).map(record=>record.text).join('');
  expect(closing).toContain('景 真好。”');
  expect(closing).not.toContain('风');
  const quote=body.locator('[data-md-part=quote-text]').first();
  await quote.waitFor();
  await push('\n\n又一阵微风吹来。\n\n`inline`\n\n```ts\nconst x = 1;\n```\n\n|甲|乙|\n|---|---|\n|a|b|\n\n[链接](https://example.com) <img src="javascript:evil" onerror="evil()">');
  await body.locator('table').waitFor();
  await expect.poll(()=>fades.count()).toBe(0);
  expect(await body.evaluate(el=>Reflect.get(el,'stable')===el.firstElementChild)).toBe(true);
  expect(await body.evaluate(el=>el.ownerDocument.getSelection()?.toString())).toBe(first);
  expect(await body.locator('[onerror],img[src^=javascript]').count()).toBe(0);
  expect(await body.locator('a').getAttribute('rel')).toBe('noreferrer noopener');
  const later=(await history()).slice(initial.length).map(item=>item.text).join('');
  expect(later).not.toContain(first);
  expect(later).not.toMatch(/inline|const x|甲/);
  expect(later).toContain('又一阵微风吹来');
  if(process.env.SR_STREAM_SHOTS)await page.screenshot({path:process.env.SR_STREAM_SHOTS+'/'+theme+'.png'});
  finish();
  await frame.getByLabel('发送消息').waitFor();
  const html=await body.innerHTML();
  const color=await quote.evaluate(el=>el.ownerDocument.defaultView!.getComputedStyle(el).color);
  await enter(sessionId);
  await body.locator('table').waitFor();
  expect(await body.innerHTML()).toBe(html);
  expect(await quote.evaluate(el=>el.ownerDocument.defaultView!.getComputedStyle(el).color)).toBe(color);
  expect(await history()).toEqual([]);
  expect(errors).toEqual([]);
},30000);

it('leaves a longer pause between sentences and keeps successive batches staggered',async()=>{
  const {start,body,history,push,finish,frame,errors}=await reader();
  await start();
  let text='风停了，雨停了。灯亮了。';
  await push(text);
  await expect.poll(()=>body.textContent()).toContain(text);
  const first=await history();
  expect(first.map(group=>group.text)).toEqual(['风停了，','雨停了。','灯亮了。']);
  const comma=first[1]!.delay-first[0]!.delay;
  const period=first[2]!.delay-first[1]!.delay;
  expect(period).toBeGreaterThan(comma+15);
  expect(period).toBeLessThan(first[1]!.duration);
  for(const batch of ['有人在走廊尽头轻轻敲门。','她放下手里的书，','起身朝门口走去。']){
    text+=batch;
    await push(batch);
    await expect.poll(()=>body.textContent()).toContain(text);
    expect(await body.locator('[data-sr-reveal]').count()).toBeLessThanOrEqual(12);
  }
  finish();
  await frame.getByLabel('发送消息').waitFor();
  await expect.poll(()=>body.locator('[data-sr-reveal]').count()).toBe(0);
  const all=await history();
  expect(all.map(group=>group.text).join('')).toBe(text);
  expect(Math.max(...all.map(group=>group.delay))).toBeLessThanOrEqual(320);
  expect(errors).toEqual([]);
},25000);

it('inherits imported dialogue typography while fading and keeps previous groups stable on append',async()=>{
  const {start,root,options,frame,body,push,finish,errors,history}=await reader({style:'ink'});
  const css='.sr-markdown[data-md-role="assistant"] [data-md-part="quote-text"] { color: #ae5035; font-size: 20px; line-height: 1.6; }';
  const form=new FormData();
  form.set('file',new Blob([css]),'ink.css');
  const imported=await fetch(root+'/markdown-styles/import',{method:'POST',body:form,headers:{origin:options.webOrigin}});
  expect(imported.status).toBe(201);
  await start();
  await frame.locator('body').evaluate(el=>Reflect.set(el.ownerDocument.defaultView!,'pauseForSample',true));
  const first='“明天见。”',second='她点了点头。';
  await push(first);
  const quote=body.locator('[data-md-part="quote-text"]').first();
  const sample=(live:boolean)=>quote.evaluate((el,play)=>{
    const node=play?el.querySelector('[data-sr-reveal]')!:el;
    const {color,fontSize,lineHeight,fontFamily}=el.ownerDocument.defaultView!.getComputedStyle(node);
    return {color,fontSize,lineHeight,fontFamily};
  },live);
  await quote.locator('[data-sr-reveal]').first().waitFor();
  const active=await sample(true);
  expect(active).toMatchObject({color:'rgb(174, 80, 53)',fontSize:'20px',lineHeight:'32px'});
  await push(second);
  await expect.poll(()=>body.textContent()).toContain(second);
  expect((await history()).map(part=>part.text).join('')).toBe(first+second);
  await body.evaluate(el=>{for(const animation of el.getAnimations({subtree:true}))animation.play();});
  finish();
  await frame.getByLabel('发送消息').waitFor();
  await expect.poll(()=>body.locator('[data-sr-reveal]').count()).toBe(0);
  expect(await sample(false)).toEqual(active);
  expect(errors).toEqual([]);
},25000);

it('keeps joined emoji intact across deltas and flushes the final batch without waiting for more tokens',async()=>{
  const {start,body,frame,errors,push,finish,history}=await reader();
  await start();
  await push('她在办公桌旁👩');
  await expect.poll(()=>body.textContent()).toContain('👩');
  await push('\u200d💻 继续工作。');
  await expect.poll(()=>body.textContent()).toContain('👩‍💻 继续工作。');
  expect(await body.locator('p').evaluate(el=>[...el.childNodes].some(n=>n.textContent?.includes('👩‍💻')))).toBe(true);
  expect((await history()).some(group=>group.text.startsWith('\u200d'))).toBe(false);
  await push('晚');
  await push('安');
  finish();
  await frame.getByLabel('发送消息').waitFor();
  await expect.poll(()=>body.locator('[data-sr-reveal]').count()).toBe(0);
  expect((await body.textContent())?.trim()).toBe('她在办公桌旁👩‍💻 继续工作。晚安');
  expect(errors).toEqual([]);
},25000);

it('keeps rule replacement out of the live stream and respects reduced motion',async()=>{
  const {start,frame,call,body,errors,push,finish,page,history}=await reader();
  await installZip(call,await author('demo/rewrite',undefined,'',{},undefined,{messageRules:[
    {id:'one',name:'one',description:'替换为院子',roles:['assistant'],pattern:'门外',replacement:{type:'markdown',text:'**院子**'}},
  ]}));
  await page.emulateMedia({reducedMotion:'reduce'});
  await start();
  await push('门外鲜花盛开');
  await expect.poll(()=>body.textContent()).toContain('门外鲜花盛开');
  expect(await history()).toEqual([]);
  finish();
  await frame.locator('.sr-message strong').filter({hasText:'院子'}).waitFor();
  expect(await history()).toEqual([]);
  expect(errors).toEqual([]);
},25000);

it('bounds burst animation, preserves the reading position and clears immediately on stop',async()=>{
  const {start,frame,body,history,errors,push,finish}=await reader({theme:'warm-white',width:390});
  await start();
  const scroll=frame.locator('.sr-reading-scroll');
  const chapter=Array.from({length:320},(_,i)=>i+'。'+'穿过森林，沿着河岸往南走。'.repeat(5)).join('\n\n');
  await push(chapter);
  await expect.poll(()=>body.locator('p').count()).toBe(320);
  const initial=await history();
  expect(initial.length).toBeGreaterThan(0);
  expect(initial.length).toBeLessThanOrEqual(12);
  expect(initial.map(group=>group.text).join('').length).toBeLessThanOrEqual(96);
  expect(Math.max(...initial.map(group=>group.delay))).toBeLessThanOrEqual(180);
  await expect.poll(()=>scroll.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop)).toBeLessThan(2);
  await scroll.evaluate(el=>{el.scrollTop=500;});
  await frame.getByLabel('回到最新').waitFor();
  await body.evaluate(el=>{
    Reflect.set(el,'stable',el.firstElementChild);
    Reflect.set(el.ownerDocument.defaultView!,'pauseForSample',true);
  });
  await push('\n\n天色渐暗，河边的小屋亮起了灯。');
  await expect.poll(()=>body.textContent()).toContain('亮起了灯。');
  expect(await body.evaluate(el=>Reflect.get(el,'stable')===el.firstElementChild)).toBe(true);
  expect(await scroll.evaluate(el=>el.scrollTop)).toBe(500);
  expect(await body.locator('[data-sr-reveal]').count()).toBeGreaterThan(0);
  await frame.getByLabel('停止生成').click();
  await frame.getByLabel('发送消息').waitFor();
  finish();
  await expect.poll(()=>body.locator('[data-sr-reveal]').count()).toBe(0);
  expect(await body.textContent()).toContain('亮起了灯。');
  expect(await scroll.evaluate(el=>el.scrollTop)).toBe(500);
  expect(errors).toEqual([]);
},30000);

it('continues after a tool, restores a live snapshot without replay and reacts to reduced motion',async()=>{
  const {frame,page,body,history,errors,push,finish,enter,sessionId,call,runs,model}=await reader({withTool:true});
  await installZip(call,await pack({...manifest,runtime:{...manifest.runtime,hooks:[]}},`({provider:${script}.provider})`));
  await enter(sessionId);
  const run=call(runs,'POST',{agentId:'plugin:demo/test#story',input:'开门'});
  const first='她推开了木门。';
  await push(first);
  await expect.poll(()=>body.textContent()).toContain(first);
  expect(model.requests).toHaveLength(2);
  expect((await history()).map(record=>record.text).join('')).toBe(first);
  await page.reload();
  await frame.getByLabel('停止生成').waitFor();
  await expect.poll(()=>body.textContent()).toContain(first);
  expect(await history()).toEqual([]);
  await body.evaluate(el=>Reflect.set(el.ownerDocument.defaultView!,'pauseForSample',true));
  await push('夜色很美。');
  await expect.poll(()=>body.textContent()).toContain('夜色很美。');
  expect((await history()).map(record=>record.text).join('')).toBe('夜色很美。');
  await page.emulateMedia({reducedMotion:'reduce'});
  await expect.poll(()=>body.locator('[data-sr-reveal]').count()).toBe(0);
  finish();await run;
  await frame.getByLabel('发送消息').waitFor();
  expect(errors).toEqual([]);
},30000);

it('keeps long paragraphs selectable and rechecks earlier Markdown when references resolve',async()=>{
  const {start,body,push,finish,frame,enter,sessionId,errors}=await reader();
  await start();
  const passage='河对岸是安静的村庄。';
  const chapter=Array.from({length:160},(_,i)=>i+'。她说：“**你看**。”'+passage.repeat(5)).join('\n\n');
  await push('[渡口][river]\n\n'+chapter+'\n\n岸边');
  await expect.poll(()=>body.locator('p').count()).toBe(162);
  const stable=body.locator('p').nth(30);
  await stable.evaluate(el=>{
    Reflect.set(el,'selected',true);
    const node=el.lastChild!;
    el.ownerDocument.getSelection()!.setBaseAndExtent(node,5,node,1);
  });
  await push('的芦苇轻轻摇曳。\n\n她说：“**晚安');
  await expect.poll(()=>body.textContent()).toContain('晚安');
  await push('**。”');
  await body.locator('strong').filter({hasText:'晚安'}).waitFor();
  expect(await stable.evaluate(el=>Reflect.get(el,'selected'))).toBe(true);
  expect(await body.evaluate(el=>el.ownerDocument.getSelection()?.toString())).toBe(passage.slice(1,5));
  await push('\n\n[river]: https://example.com/river');
  await body.locator('a[href="https://example.com/river"]').waitFor();
  await push('\n\n<img src="javascript:bad" onerror="bad()"> **结束**');
  await body.locator('strong').filter({hasText:'结束'}).waitFor();
  expect(await body.locator('[onerror],[src^="javascript:"]').count()).toBe(0);
  finish();
  await frame.getByLabel('发送消息').waitFor();
  await expect.poll(()=>body.locator('[data-sr-reveal]').count()).toBe(0);
  const html=await body.innerHTML();
  await enter(sessionId);
  await body.locator('strong').filter({hasText:'结束'}).waitFor();
  expect(await body.innerHTML()).toBe(html);
  expect(errors).toEqual([]);
},30000);
