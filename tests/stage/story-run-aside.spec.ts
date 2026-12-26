import {buffer} from 'node:stream/consumers';
import {ZipFile} from '@sillyrealms/server/testing';
import {card,choice} from '../fixtures/world.js';
import {expect,it} from 'vitest';
import {resolve} from 'node:path';
import {browser,shippedGithub} from '../fixtures/browser.js';
import {author} from '../fixtures/extensions/index.js';
import {installZip} from '../fixtures/plugins/index.js';

const probe=`import type {StoryRunAsideProps} from '@sillyrealms/sdk'
export default function View({runId,threadId,status,active}:StoryRunAsideProps){
  return <section data-id={runId} data-thread={threadId} data-status={status} data-active={active} style={{height:220}}>
    <b style={{fontSize:16}}>柳湾渡口</b>
    <p style={{lineHeight:1.8}}>雨停了。河对岸亮起灯火，最后一艘渡船刚刚靠岸。</p>
    <label style={{color:'var(--sr-story-muted)'}}>随手记
      <input aria-label="笔记" style={{display:'block',width:'100%',padding:'6px 0',border:0,background:'transparent',
        color:'inherit',borderBottom:'1px solid var(--sr-story-line)'}} placeholder="写下这一轮的笔记…"/>
    </label>
  </section>
}`;
const plugin=()=>author('demo/aside',undefined,'',{
  'components/View.tsx':probe,
  'components/Long.tsx':'export default ()=><div style={{height:1600}}>地点记录</div>',
  'components/After.tsx':'export default ()=><div>本轮记录</div>'
},undefined,{
  components:['View','Long','After'].map(id=>({id,path:'components/'+id+'.tsx'})),
  slots:[{id:'scene',name:'场景',slot:'story.run.aside',component:'View'},
    {id:'place',name:'地点',slot:'story.run.aside',component:'Long'},
    {id:'note',name:'记录',slot:'story.after',component:'After'}]
});

it('restores independent story switches per session without saving width changes',async()=>{
  const {frame,page,call,setup,enter,errors,requests}=await browser();
  const {sessionId,session}=await setup();
  const other=await call('/world-sessions','POST',choice);
  await installZip(call,await plugin());
  const aside=frame.locator('[data-story-aside-toggle]'),after=frame.locator('[data-story-after-toggle]');
  async function check(asideOpen:boolean,afterOpen:boolean){
    await expect.poll(()=>aside.getAttribute('aria-expanded')).toBe(String(asideOpen));
    expect(await after.getAttribute('aria-expanded')).toBe(String(afterOpen));
  }
  const writes=()=>requests.filter(r=>r.method==='PATCH'&&r.path===session).map(r=>JSON.parse(r.body!));
  await enter(sessionId);
  await check(false,true);
  expect(writes()).toEqual([]);
  await aside.click();
  await after.click();
  await check(true,false);
  await expect.poll(()=>call(session+'/ui/prepare','POST',{})).toMatchObject({storyRunAsideExpanded:true,storyAfterExpanded:false});
  await page.setViewportSize({width:375,height:780});
  await expect.poll(()=>frame.locator('.stage-reading').getAttribute('data-aside')).toBe('narrow');
  await enter(sessionId);
  await page.setViewportSize({width:1280,height:780});
  await check(true,false);
  expect(writes()).toEqual([{storyRunAsideExpanded:true},{storyAfterExpanded:false}]);
  await enter(other.sessionId);
  await check(false,true);
  await enter(sessionId);
  await check(true,false);
  await aside.click();
  await aside.click();
  await aside.click();
  await after.click();
  await expect.poll(()=>call(session+'/ui/prepare','POST',{})).toMatchObject({storyRunAsideExpanded:false,storyAfterExpanded:true});
  await enter(sessionId);
  await check(false,true);
  expect(errors).toEqual([]);
},40000);

it('sticks within each turn, shares selection across visible turns and evicts distant instances',async()=>{
  const {frame,page,call,setup,enter,errors}=await browser([],true,resolve('distribution/dist'));
  for(const {id} of await shippedGithub())await call('/plugins/'+id+'/enabled','PATCH',{enabled:false});
  await page.addInitScript(()=>localStorage.setItem('sr:appearance',JSON.stringify({id:'warm-white'})));
  const {sessionId,runs}=await setup();
  await installZip(call,await plugin());
  await call('/sessions/'+sessionId,'PATCH',{storyRunAsideExpanded:true});
  await page.route('**'+runs,async route=>{
    const response=await route.fetch(),json=await response.json(),base=json.data.items[0];
    const text=[
      '船到岸的时候，雨刚刚停。沿河的灯火一盏接一盏亮了起来。掌柜从柜台下取出一只牛皮纸信封，轻轻搁在茶盏旁边。',
      '“你等的信，今早才送到。”',
      '你摸了摸信封的边角，纸面透着潮气。封口处的火漆却是干的，一枚小小的柳叶印，脉络清楚得像刚从枝头摘下来。',
      '隔壁桌的两个船夫正商量着明天的水路。你等他们说完，才把信从桌上拿起来，翻到背面。',
      '那里没有名字，只画了一座桥。桥下三道水纹，最末一道穿过纸缝，在封口的地方断了。',
      '“送信的人还在吗？”你问。',
      '掌柜拨了拨灯芯，抬手往外一指。河埠头上，穿蓑衣的人正弯腰解开最后一道缆绳。',
      '你把信揣进怀里，推门出去。被雨水洗过的石板路映着两岸的灯，脚步声一直传到桥洞底下。',
      '风从水面上吹来。那人回过头，朝你提了提手里的纸灯笼，像是在等你开口。',
      '“再晚一步，今晚就过不了河了。”',
      '船头留着一把干净的竹椅。椅子底下压着一张渡票，票角也盖着那枚小小的柳叶印。',
      '茶馆的灯忽然暗了下去。',
      '你回头望了一眼。掌柜还站在门边，手里攥着那块擦了半天的白布，目光越过你，直直落在船舱的帘子上。',
      '帘子动了动，里面有人轻轻咳了一声。'
    ];
    json.data.items=Array.from({length:12},(_,i)=>({...base,id:'run-'+i,messages:[{...base.messages[0],id:'msg-'+i,
      content:(i===1?text.slice(0,1):text).join('\n\n')}]}));
    await route.fulfill({response,json});
  });
  await enter(sessionId);
  const scroll=frame.locator('.sr-reading-scroll'),last=frame.locator('[data-run="run-1"]');
  const short=last.locator('.sr-turn-body');
  const row=frame.locator('[data-run="run-2"]'),panel=row.locator('.stage-aside');
  const tracks=frame.locator('.stage-aside-track');
  await frame.locator('[data-run="run-0"] [data-active=true]').waitFor();
  expect(await tracks.count()).toBe(12);
  expect(await frame.locator('.stage-aside').count()).toBeLessThan(5);
  const height=async()=>short.evaluate(el=>el.clientHeight);
  const original=await height();
  const go=async(offset:number)=>row.evaluate((el,y)=>{
    const scroller=el.closest('.sr-reading-scroll')!;
    scroller.scrollTop+=el.getBoundingClientRect().top-scroller.getBoundingClientRect().top-y;
  },offset);
  const bounds=()=>row.evaluate(el=>{
    const viewport=el.closest('.sr-reading-scroll')!.getBoundingClientRect();
    const body=el.querySelector('.sr-turn-body')!.getBoundingClientRect();
    const aside=el.querySelector('.stage-aside')!.getBoundingClientRect();
    return {start:body.top-viewport.top,end:body.bottom-viewport.top,top:aside.top-viewport.top,bottom:aside.bottom-viewport.top};
  });
  await go(120);
  await panel.locator('[data-active=true]').waitFor();
  await expect.poll(async()=>Math.abs((await bounds()).top-120)).toBeLessThan(1);
  await go(-200);
  await expect.poll(async()=>Math.abs((await bounds()).top)).toBeLessThan(1);
  expect((await bounds()).start).toBeLessThan(-190);
  if(process.env.SR_STAGE_SHOTS)await page.screenshot({path:resolve(process.env.SR_STAGE_SHOTS,'sticky.png')});
  const tall=await row.locator('.sr-turn-body').evaluate(el=>el.getBoundingClientRect().height);
  if(process.env.SR_STAGE_SHOTS){
    await go(320-tall);
    await last.locator('[data-active=true]').waitFor();
    await page.screenshot({path:resolve(process.env.SR_STAGE_SHOTS,'two-turns.png')});
  }
  await go(120-tall);
  await expect.poll(async()=>{
    const {end,bottom}=await bounds();
    return Math.abs(end-bottom);
  }).toBeLessThan(1);
  expect((await bounds()).top).toBeLessThan(0);
  await expect.poll(()=>frame.locator('.stage-aside [data-active=true]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('data-id'))))
    .toEqual(['run-2','run-1','run-0']);
  if(process.env.SR_STAGE_SHOTS)await page.screenshot({path:resolve(process.env.SR_STAGE_SHOTS,'handoff.png')});
  const top=await scroll.evaluate(el=>el.scrollTop);
  const following=()=>frame.locator('[data-run="run-0"]').evaluate(el=>el.getBoundingClientRect().top);
  const nextTop=await following();
  // Simulate late intrinsic sizing inside a short turn and keep both neighbours stationary.
  await last.locator('[data-active=true]').evaluate(el=>el.setAttribute('style','height:2400px'));
  expect(await following()).toBe(nextTop);
  expect(await height()).toBe(original);
  expect(await last.locator('.stage-aside').evaluate(el=>el.getBoundingClientRect().height)).toBeLessThanOrEqual(original+1);
  await last.getByRole('tab',{name:'地点'}).click();
  expect(await row.getByRole('tab',{name:'地点'}).getAttribute('aria-selected')).toBe('true');
  await last.getByText('地点记录').waitFor();
  const inner=frame.locator('[data-run="run-0"] .stage-aside-panel:not([hidden])');
  await inner.getByText('地点记录').waitFor();
  expect(await inner.evaluate(el=>{el.scrollTop=100;return el.scrollTop;})).toBe(100);
  expect(await height()).toBe(original);
  expect(await scroll.evaluate(el=>el.scrollTop)).toBe(top);
  expect(await last.locator('.stage-aside').evaluate(el=>el.getBoundingClientRect().height)).toBeLessThanOrEqual(original+1);
  await last.getByRole('tab',{name:'场景'}).click();
  await scroll.evaluate(el=>{el.scrollTop=0;});
  await frame.locator('[data-run="run-11"] [data-active=true]').waitFor();
  await expect.poll(()=>panel.count()).toBe(0);
  await go(-200);
  await panel.locator('[data-active=true][data-id="run-2"]').waitFor();
  expect(Math.abs((await bounds()).top)).toBeLessThan(1);
  expect(errors).toEqual([]);
},40000);

it('keeps after and aside independent through folding, width changes, streaming and deletion',async()=>{
  const {frame,page,call,setup,enter,errors,model}=await browser(['hold']);
  const {sessionId,runs}=await setup();
  await installZip(call,await plugin());
  await enter(sessionId);
  const aside=frame.locator('[data-story-aside-toggle]'),after=frame.locator('[data-story-after-toggle]');
  const input=frame.locator('.stage-aside input'),area=frame.locator('.stage-reading');
  const first=await frame.locator('.sr-turn').getAttribute('data-run');
  await aside.click();
  await input.waitFor({state:'attached'});
  await input.evaluate(el=>{(el as unknown as {value:string}).value='记住';});
  expect(await aside.getAttribute('aria-expanded')).toBe('true');
  await after.click();
  expect(await aside.getAttribute('aria-expanded')).toBe('true');
  await aside.click();
  expect(await area.getAttribute('data-aside')).toBe('closed');
  expect(await input.inputValue()).toBe('记住');
  await after.click();
  expect(await aside.getAttribute('aria-expanded')).toBe('false');
  for(const width of [375,959,960,961,1280]){
    await page.setViewportSize({width,height:780});
    await expect.poll(()=>area.evaluate(el=>el.clientWidth)).toBe(width);
    await expect.poll(()=>area.getAttribute('data-aside')).toBe(width>=960?'closed':'narrow');
    expect(await aside.count()).toBe(width>=960?1:0);
    await after.waitFor();
  }
  if(process.env.SR_STAGE_SHOTS)await page.screenshot({path:resolve(process.env.SR_STAGE_SHOTS,'folded.png')});
  await aside.press('Enter');
  expect(await input.inputValue()).toBe('记住');
  for(const [width,body,asideWidth,gap] of [[960,592,288,32],[1120,680,312,40],[1268,680,460,48],[1440,680,520,48],[1920,680,520,48]] as const){
    await page.setViewportSize({width,height:780});
    await expect.poll(()=>area.evaluate(el=>{
      const box=(selector:string)=>el.querySelector(selector)!.getBoundingClientRect();
      const left=box('.sr-turn-body'),right=box('.stage-aside-panel'),reader=box('.sr-reading-scroll');
      const frame=el.ownerDocument.querySelector('.frame-composer')!.getBoundingClientRect();
      return [left.width,right.width,right.left-left.right,Math.round(left.left-reader.left-(reader.right-right.right)),
        Math.round(frame.left-left.left),frame.width,el.ownerDocument.defaultView!.getComputedStyle(el.querySelector('.stage-aside')!).borderLeftWidth];
    })).toEqual([body,asideWidth,gap,0,0,body,'0px']);
  }
  await page.setViewportSize({width:1280,height:780});
  await expect.poll(()=>frame.locator('.frame-composer').evaluate(el=>{
    const a=el.getBoundingClientRect(),b=el.ownerDocument.querySelector('.sr-turn-body')!.getBoundingClientRect();
    return Math.abs(a.left+a.width/2-b.left-b.width/2);
  })).toBeLessThan(1);
  const draft=frame.getByLabel('输入消息');
  await draft.fill('继续');
  await draft.press('Control+Enter');
  const latest=frame.locator('.sr-turn').last();
  try{
    await latest.locator('[data-status=running][data-active=true]').waitFor();
    const note=latest.getByLabel('笔记');
    expect(await note.inputValue()).toBe('');
    await note.evaluate(el=>{(el as unknown as {value:string}).value='新一轮';});
    expect(await aside.count()).toBe(0);
  }finally{model.release();}
  await latest.locator('[data-thread=main][data-status=completed][data-active=true]').waitFor();
  expect(await latest.getByLabel('笔记').inputValue()).toBe('新一轮');
  expect(await aside.count()).toBe(1);
  expect((await aside.getAttribute('aria-controls'))!.split(' ')).toHaveLength(2);
  async function checkAlignment(state:'open'|'closed'|'narrow'){
    await expect.poll(()=>area.getAttribute('data-aside')).toBe(state);
    await expect.poll(()=>latest.locator('.sr-turn-body').evaluate(el=>{
      const body=el.getBoundingClientRect();
      const user=el.querySelector('.sr-message.user')!.getBoundingClientRect();
      const story=el.querySelector('.sr-message.assistant')!.getBoundingClientRect();
      return {compact:user.width<body.width,userRight:Math.round(body.right-user.right),storyLeft:Math.round(story.left-body.left)};
    })).toEqual({compact:true,userRight:0,storyLeft:0});
  }
  await checkAlignment('open');
  await aside.click();
  await checkAlignment('closed');
  await page.setViewportSize({width:375,height:780});
  await checkAlignment('narrow');
  await page.setViewportSize({width:1280,height:780});
  await aside.click();
  await checkAlignment('open');
  await call(runs+'/tail','DELETE');
  await expect.poll(()=>frame.locator('.stage-aside-track').count()).toBe(1);
  expect(await input.inputValue()).toBe('记住');
  expect(await latest.locator('[data-active=true]').getAttribute('data-id')).toBe(first);
  expect(errors).toEqual([]);
},40000);

it('renders a world companion alone and preserves the left column as sidebars resize',async()=>{
  const {page,frame,call,enter,errors}=await browser([]);
  await page.setViewportSize({width:1440,height:800});
  const zip=new ZipFile(),body=buffer(zip.outputStream),world=card('demo','渡口');
  const path='components/Letter.tsx';
  world.data.openings[0]!.content='沿河的灯火一盏接一盏亮了起来。'.repeat(36);
  Object.assign(world.data,{ui:{components:[{id:'Letter',path:'sr-asset://'+path}],
    slots:[{id:'letter',slot:'story.run.aside',component:'Letter',name:'随身物品'}]}});
  zip.addBuffer(Buffer.from(JSON.stringify(world)),'world.json');
  zip.addBuffer(Buffer.from(probe),path);
  zip.end();
  await call('/worlds/import','POST',await body);
  const {sessionId}=await call('/world-sessions','POST',choice);
  await installZip(call,await author('demo/sidebar',undefined,'',{'components/Info.tsx':'export default ()=> <p>账本</p>'},undefined,{
    components:[{id:'Info',path:'components/Info.tsx'}],
    slots:[{id:'info',name:'账本',slot:'sidebar.right',component:'Info'}]
  }));
  await enter(sessionId);
  await frame.locator('[data-story-aside-toggle]').click();
  const track=frame.locator('.stage-aside-track'),view=track.locator('[data-active=true]');
  await view.waitFor();
  expect(await view.getAttribute('data-id')).toBe(await frame.locator('.sr-turn').getAttribute('data-run'));
  expect(await track.getByRole('tablist').count()).toBe(0);
  expect(await frame.locator('[data-story-after-toggle]').count()).toBe(0);
  expect(await track.evaluate(el=>{
    const rail=el.ownerDocument.querySelector('[data-sr-sidebar=right]')!;
    return el.getBoundingClientRect().right<=rail.getBoundingClientRect().left+1;
  })).toBe(true);
  await page.setViewportSize({width:1150,height:800});
  await expect.poll(()=>frame.locator('[data-story-aside-toggle]').count()).toBe(0);
  await frame.locator('.world-edge[data-side=right]').click();
  await view.waitFor();
  expect(await frame.locator('[data-story-aside-toggle]').count()).toBe(1);
  expect(errors).toEqual([]);
},40000);

it.each([
  ['en','Show story companion','Hide story companion'],
  ['ja','物語サイド欄を開く','物語サイド欄を閉じる']
])('keeps long tabs local and isolates failures across turns in %s',async(locale,show,hide)=>{
  const {page,frame,setup,call,webOrigin,errors}=await browser(['ok'],true,resolve('distribution/dist'));
  const {sessionId,runs}=await setup();
  await call('/app-settings','PATCH',{locale});
  for(const {id} of await shippedGithub())await call('/plugins/'+id+'/enabled','PATCH',{enabled:false});
  await page.setViewportSize({width:1280,height:800});
  await page.addInitScript(()=>localStorage.setItem('sr:appearance',JSON.stringify({id:'neutral-gray'})));
  const opening=(await call(runs)).items[0].id;
  await call(runs,'POST',{input:'沿着河边走一段路。'});
  const name={default:'场景',translations:{en:'Scene details',ja:'場面の詳細'}};
  await installZip(call,await author('demo/labels',undefined,'',{
    'components/Scene.tsx':`export default function Scene({runId}){
      if(runId===${JSON.stringify(opening)})throw Error("fixture: unavailable")
      return <p>New turn</p>
    }`,
    'components/Info.tsx':'export default function Info(){return <span>Info</span>}'
  },undefined,{
    components:['Scene','Info'].map(id=>({id,path:'components/'+id+'.tsx'})),
    slots:Array.from({length:12},(_,i)=>({id:'label'+i,slot:'story.run.aside',name:i?('Notebook '+i).repeat(5):name,component:i?'Info':'Scene'}))
  }));
  await page.goto(webOrigin+'/?sessionId='+sessionId);
  const turns=frame.locator('.sr-turn'),first=turns.first(),last=turns.last();
  await frame.getByRole('button',{name:show,exact:true}).click();
  await last.getByText('New turn').waitFor();
  await first.locator('.stage-aside [role=alert]').waitFor();
  const tabs=last.getByRole('tab');
  expect(await tabs.first().textContent()).toBe(locale==='en'?'Scene details':'場面の詳細');
  await tabs.first().focus();
  await tabs.first().press('End');
  expect(await tabs.first().getAttribute('aria-selected')).toBe('true');
  await tabs.last().press('Enter');
  expect(await first.getByRole('tab').last().getAttribute('aria-selected')).toBe('true');
  await first.getByText('Info',{exact:true}).waitFor();
  expect(await tabs.last().evaluate(el=>{
    const rect=el.getBoundingClientRect(),strip=el.parentElement!.getBoundingClientRect();
    const reader=el.closest('.sr-reading-scroll')!;
    return rect.left>=strip.left-1&&rect.right<=strip.right+1&&reader.scrollWidth<=reader.clientWidth;
  })).toBe(true);
  await frame.getByRole('button',{name:hide,exact:true}).click();
  await frame.getByRole('button',{name:show,exact:true}).press('Space');
  await tabs.last().waitFor();
  expect(await tabs.last().getAttribute('aria-selected')).toBe('true');
  await expect.poll(async()=>(await call('/sessions/'+sessionId+'/ui/prepare','POST',{})).storyRunAsideExpanded).toBe(true);
  await page.reload();
  await frame.getByRole('button',{name:hide,exact:true}).waitFor();
  await last.getByText('Info',{exact:true}).waitFor();
  expect(await tabs.last().getAttribute('aria-selected')).toBe('true');
  expect(errors).toEqual([]);
},40000);
