import {buffer} from 'node:stream/consumers';
import {ZipFile} from '@sillyrealms/server/testing';
import {card,choice} from '../fixtures/world.js';
import {resolve} from 'node:path';
import {it,expect} from 'vitest';
import {browser,shippedGithub} from '../fixtures/browser.js';
import {installZip} from '../fixtures/plugins/index.js';
import {author} from '../fixtures/extensions/index.js';

const widget=`import type {StoryAfterProps} from '@sillyrealms/sdk'
export default function Widget(props:StoryAfterProps){
  return <input aria-label="记录" defaultValue="未编辑" data-context={JSON.stringify(props)}/>
}`;
const extras=(names:string[])=>author('demo/extras',undefined,'',{
  'components/View.tsx':widget
},undefined,{
  components:[{id:'View',path:'components/View.tsx'}],
  slots:names.map((name,i)=>({slot:'story.after',id:'item'+i,name,component:'View'}))
});

it('keeps autonomous instances across tab, fold, run and regeneration changes and remembers both the chosen tab and expansion',async()=>{
  const {frame,setup,enter,call,model,requests,errors}=await browser(['hold','ok','delay']);
  const {sessionId,runs}=await setup();
  await installZip(call,await extras(['行程','笔记']));
  await enter(sessionId);
  const toggle=frame.locator('[data-story-after-toggle]');
  const input=frame.getByRole('textbox',{name:'记录'});
  const notes=frame.getByRole('tab',{name:'笔记'});
  const contexts=()=>frame.locator('.stage-after input').evaluateAll(els=>els.map(el=>JSON.parse(el.getAttribute('data-context')!)));
  const latest=()=>frame.locator('.sr-turn').last().getAttribute('data-run');
  const check=async(runId:string|null,status:string,selected:number)=>{
    expect(runId).toBeTruthy();
    await expect.poll(contexts).toEqual([0,1].map(i=>({threadId:'main',runId,status,active:i===selected})));
  };
  await input.fill('第一项');
  const opening=await latest();
  await check(opening,'completed',0);
  expect(await frame.getByRole('button',{name:'重新生成'}).count()).toBe(0);
  expect(await toggle.count()).toBe(1);
  expect(await frame.locator('.stage-after').count()).toBe(1);
  await notes.click();
  await input.fill('第二项');
  await check(opening,'completed',1);
  await toggle.click();
  await check(opening,'completed',-1);
  expect(await toggle.getAttribute('aria-expanded')).toBe('false');
  expect(await input.count()).toBe(0);
  expect(await frame.locator('.stage-after input').count()).toBe(2);
  expect(await frame.locator('.stage-after').isVisible()).toBe(false);
  const draft=frame.getByLabel('输入消息');
  await draft.fill('继续');
  await draft.press('Control+Enter');
  let next:string|null=null;
  try{
    await frame.getByLabel('停止生成').waitFor();
    await expect.poll(latest).not.toBe(opening);
    next=await latest();
    await check(next,'running',-1);
    expect(await toggle.count()).toBe(0);
    expect(await frame.locator('.stage-after input').count()).toBe(2);
  }finally{model.release();}
  await toggle.waitFor();
  await check(next,'completed',-1);
  expect(await toggle.getAttribute('aria-expanded')).toBe('false');
  await toggle.click();
  await check(next,'completed',1);
  expect(await input.inputValue()).toBe('第二项');
  await frame.getByRole('button',{name:'重新生成'}).click();
  await expect.poll(()=>model.requests.length).toBe(2);
  await frame.getByRole('button',{name:'重新生成'}).waitFor();
  const replacement=await latest();
  expect(replacement).not.toBe(next);
  await check(replacement,'completed',1);
  expect(await toggle.count()).toBe(1);
  expect(await frame.locator('.sr-turn').first().locator('[data-story-after-toggle]').count()).toBe(0);
  expect(await input.inputValue()).toBe('第二项');
  await frame.getByRole('tab',{name:'行程'}).click();
  expect(await input.inputValue()).toBe('第一项');
  await notes.click();
  await draft.fill('再来一轮');
  await draft.press('Control+Enter');
  await expect.poll(()=>model.requests.length).toBe(3);
  await expect.poll(latest).not.toBe(replacement);
  const stopped=await latest();
  await check(stopped,'running',1);
  await frame.getByLabel('停止生成').click();
  await toggle.waitFor();
  await check(stopped,'stopped',1);
  expect(await input.inputValue()).toBe('第二项');
  expect(await notes.getAttribute('aria-selected')).toBe('true');
  await toggle.click();
  await expect.poll(async()=>(await call('/sessions/'+sessionId+'/ui/prepare','POST',{})).storyAfterExpanded).toBe(false);
  expect(requests.filter(r=>r.method==='PATCH'&&r.path==='/sessions/'+sessionId).map(r=>JSON.parse(r.body!)))
    .toEqual([{storyAfterExpanded:false},{storyAfterExpanded:true},{storyAfterExpanded:false}]);
  await enter(sessionId);
  expect(await toggle.getAttribute('aria-expanded')).toBe('false');
  await check(stopped,'stopped',-1);
  await toggle.click();
  await input.waitFor();
  await check(stopped,'stopped',1);
  expect(await notes.getAttribute('aria-selected')).toBe('true');
  expect(await toggle.getAttribute('aria-expanded')).toBe('true');
  await call(runs+'/tail','DELETE');
  await check(replacement,'completed',1);
  expect(errors).toEqual([]);
},40000);

it('mounts inactive components with null turn fields when the initial history is empty',async()=>{
  const {page,frame,setup,enter,call,errors}=await browser([]);
  const {sessionId,runs}=await setup();
  await installZip(call,await extras(['笔记']));
  // A world opening cannot be deleted. Supply an empty initial page at the history boundary.
  await page.route('**'+runs,async route=>{
    const response=await route.fetch(),json=await response.json();
    json.data.items=[];
    json.data.tipEntryId=null;
    await route.fulfill({response,json});
  },{times:1});
  await enter(sessionId);
  const input=frame.locator('.stage-after input');
  expect(JSON.parse((await input.getAttribute('data-context'))!)).toEqual({threadId:'main',runId:null,status:null,active:false});
  expect(await input.isVisible()).toBe(false);
  expect(await frame.locator('[data-story-after-toggle]').count()).toBe(0);
  expect(errors).toEqual([]);
},40000);

it.each(['warm-white','neutral-gray'])('keeps long tabs inside the reading column in %s',async theme=>{
  const {page,frame,setup,enter,call,errors}=await browser([],true,resolve('distribution/dist'));
  for(const {id} of await shippedGithub())await call('/plugins/'+id+'/enabled','PATCH',{enabled:false});
  await page.addInitScript(id=>localStorage.setItem('sr:appearance',JSON.stringify({id})),theme);
  const {sessionId}=await setup();
  const names=['行程','剧情插图','场景笔记',...Array.from({length:16},(_,i)=>'地点 '+i),'超长标题'.repeat(20)];
  await installZip(call,await extras(names));
  await enter(sessionId);
  const strip=frame.getByRole('tablist',{name:'叙事附属区'});
  const tabs=strip.getByRole('tab');
  await strip.waitFor();
  expect(await tabs.count()).toBe(20);
  for(const width of [1280,360]){
    await page.setViewportSize({width,height:800});
    await tabs.first().click();
    await tabs.first().press('End');
    expect(await tabs.first().getAttribute('aria-selected')).toBe('true');
    await tabs.last().press('Enter');
    expect(await tabs.last().getAttribute('aria-selected')).toBe('true');
    expect(await strip.evaluate(el=>{
      const rect=el.getBoundingClientRect(),last=el.lastElementChild!.getBoundingClientRect();
      const scroll=el.closest('.sr-reading-scroll')!;
      return el.scrollWidth>el.clientWidth&&el.scrollLeft>0&&scroll.scrollWidth<=scroll.clientWidth&&
        last.left>=rect.left-1&&last.right<=rect.right+1;
    })).toBe(true);
    await tabs.last().press('ArrowRight');
    await tabs.first().press('Space');
    expect(await tabs.first().getAttribute('aria-selected')).toBe('true');
    if(process.env.SR_STAGE_SHOTS)await page.screenshot({path:resolve(process.env.SR_STAGE_SHOTS,'after-'+theme+'-'+width+'.png'),animations:'disabled'});
  }
  expect(errors).toEqual([]);
},40000);

it.each(['warm-white','neutral-gray'])('preserves the world component layout when plugin tabs join in %s',async theme=>{
  const {call,frame,page,enter,errors}=await browser([],true,resolve('distribution/dist'));
  for(const {id} of await shippedGithub())await call('/plugins/'+id+'/enabled','PATCH',{enabled:false});
  await page.addInitScript(id=>localStorage.setItem('sr:appearance',JSON.stringify({id})),theme);
  const zip=new ZipFile(),body=buffer(zip.outputStream),world=card('demo','渡口');
  world.data.openings[0]!.name='渡口来信';
  world.data.openings[0]!.content='船到岸的时候，雨刚刚停。沿河的灯火一盏接一盏亮了起来。\n\n“你等的信，今早才送到。”掌柜从柜台下取出一只牛皮纸信封，轻轻搁在茶盏旁边。';
  const path='components/Letter.tsx';
  Object.assign(world.data,{ui:{components:[{id:'Letter',path:'sr-asset://'+path}],
    slots:[{id:'letter',slot:'story.after',component:'Letter',name:'随身物品'}]}});
  zip.addBuffer(Buffer.from(JSON.stringify(world)),'world.json');
  zip.addBuffer(Buffer.from(`export default ()=><section aria-label="信件" style={{margin:"0 12px",padding:16,
    background:"var(--sr-story-surface)",border:"1px solid var(--sr-story-line)",borderRadius:14}}>
    <strong>未拆封的信</strong><div style={{color:"var(--sr-story-muted)",fontSize:14,marginTop:6}}>信封上只写着你的名字，封口压着一枚暗红色的火漆印。</div>
  </section>`),path);
  zip.end();
  await call('/worlds/import','POST',await body);
  const {sessionId}=await call('/world-sessions','POST',choice);
  await enter(sessionId);
  const letter=frame.getByRole('region',{name:'信件'});
  const strip=frame.getByRole('tablist',{name:'叙事附属区'});
  await letter.waitFor();
  expect(await strip.count()).toBe(0);
  const width=(await letter.boundingBox())!.width;
  if(process.env.SR_STAGE_SHOTS)await page.screenshot({
    path:resolve(process.env.SR_STAGE_SHOTS,'single-'+theme+'.png'),animations:'disabled'});
  const after=frame.locator('.stage-after');
  expect(await after.evaluate(el=>{
    const style=el.ownerDocument.defaultView!.getComputedStyle(el);
    return [style.padding,style.borderWidth,style.boxShadow,style.backgroundColor];
  })).toEqual(['0px','0px','none','rgba(0, 0, 0, 0)']);
  await installZip(call,await author('demo/log',undefined,'',{'components/View.tsx':widget},undefined,{
    components:[{id:'View',path:'components/View.tsx'}],
    slots:['场景笔记','本轮记录'].map((name,i)=>({id:'note'+i,slot:'story.after',name,component:'View'}))
  }));
  await enter(sessionId);
  await strip.getByRole('tab',{name:'随身物品'}).click();
  await letter.waitFor();
  expect((await letter.boundingBox())!.width).toBe(width);
  if(process.env.SR_STAGE_SHOTS){
    await page.mouse.move(0,0);
    for(const width of [1180,390]){
      await page.setViewportSize({width,height:800});
      await page.screenshot({path:resolve(process.env.SR_STAGE_SHOTS,'world-'+theme+'-'+width+'.png'),animations:'disabled'});
    }
  }
  expect(errors).toEqual([]);
},30000);
