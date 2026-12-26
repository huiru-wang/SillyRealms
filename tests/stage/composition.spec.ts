import {installZip} from '../fixtures/plugins/index.js';
import {it,expect} from 'vitest';
import {buffer} from 'node:stream/consumers';
import {ZipFile} from '@sillyrealms/server/testing';
import {browser} from '../fixtures/browser.js';
import {textConfig} from '../fixtures/model-credentials.js';
import {card,choice} from '../fixtures/world.js';
import {author} from '../fixtures/extensions/index.js';

async function work(ui:object,files:Record<string,string|Buffer>={}){
  const zip=new ZipFile(),body=buffer(zip.outputStream),world=card();
  world.data.openings[0]!.content='Hello Player!';
  Object.assign(world.data,{ui});
  zip.addBuffer(Buffer.from(JSON.stringify(world)),'world.json');
  for(const [path,text] of Object.entries(files))zip.addBuffer(Buffer.from(text),path);
  zip.end();return body;
}
const component=(id:string)=>({id,path:'components/'+id+'.tsx'});
const worldComponent=(id:string)=>({id,path:'sr-asset://'+component(id).path});
const plugin=(name:string,ui:object,files:Record<string,string>)=>author('demo/'+name,undefined,'',files,undefined,ui);
const slot=(component:string,slot='header',name=component)=>({id:component,name,slot,component});

it('applies packaged CSS to the platform layout and shares unlisted assets with a plugin',async()=>{
  const {call,enter,frame,requests,errors}=await browser([]);
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=','base64');
  await call('/worlds/import','POST',await work({style:'sr-asset://assets/stage.css'},{
    'assets/stage.css':'[data-sr-stage]{background-image:url(bg.png)} [data-sr-message][data-role="assistant"]{border-radius:31px;color:#234567}',
    'assets/bg.png':png}));
  await installZip(call,await plugin('image',{components:[component('Art')],slots:[slot('Art')]},{
    'components/Art.tsx':"import {useSRAssetUrl} from '@sillyrealms/sdk';export default ()=> <img alt='shared' src={useSRAssetUrl('sr-asset://assets/bg.png','world')}/>"}));

  const {sessionId}=await call('/world-sessions','POST',choice);
  await enter(sessionId);
  const radius=()=>frame.locator('[data-sr-message]').first().evaluate(e=>e.ownerDocument.defaultView!.getComputedStyle(e).borderRadius);
  await expect.poll(radius).toBe('31px');
  expect(await frame.locator('.frame-composer').evaluate(e=>e.ownerDocument.defaultView!.getComputedStyle(e).borderRadius)).not.toBe('31px');
  await expect.poll(()=>frame.getByAltText('shared').evaluate(e=>Reflect.get(e,'naturalWidth'))).toBe(1);
  expect(requests.filter(r=>r.path.endsWith('/components')).map(r=>JSON.parse(r.body!).components[0].id).sort())
    .toEqual(['Art','world-engine.state-notice']);
  expect(errors).toEqual([]);
},30000);

it('loads custom contributions lazily, shares a module, bounds recursion and works without a world provider',async()=>{
  const {call,setup,enter,frame,requests,errors}=await browser([],false);

  const {sessionId}=await setup();
  await installZip(call,await plugin('reader',{slots:[slot('Reader')],components:['Reader','Action','Private'].map(component)},{
    'components/Reader.tsx':`import {SR,useSRWorld} from '@sillyrealms/sdk'
      import {useState} from 'react'
      export default function Reader(){
        const [open,set]=useState(false)
        if(useSRWorld({optional:true})!==null)throw Error()
        return <><button onClick={()=>set(!open)}>1 actions</button>
          {open&&<><SR.Component component="Action"/><SR.Component component="Action"/></>}</>
      }`,
    'components/Action.tsx':`import {SR} from '@sillyrealms/sdk'
      globalThis.evaluations=(globalThis.evaluations||0)+1
      export default ()=> <SR.Component component="Action" fallback={<span>cycle {globalThis.evaluations}</span>}/>`,
    'components/Private.tsx':'export default ()=>null'}));
  await enter(sessionId);
  const button=frame.getByText('1 actions');
  await button.waitFor();
  const loads=()=>requests.filter(r=>r.path.endsWith('/components'));
  expect(loads()).toHaveLength(1);
  await button.click();
  await expect.poll(()=>frame.getByText('cycle 1').count()).toBe(2);
  expect(loads()).toHaveLength(2);
  expect(loads()[1]!.body).not.toContain('Private');
  await button.click();
  await expect.poll(()=>frame.getByText('cycle 1').count()).toBe(0);
  expect(errors).toEqual([]);
},30000);

it('combines same-id rules, recovers an individual failure and keeps the original turn',async()=>{
  const {call,frame,enter,requests}=await browser([]);
  const match=(pattern:string,replacement:object)=>({id:'line',name:'Line',description:'Line',roles:['assistant'],pattern,replacement});
  await call('/worlds/import','POST',await work({message_rules:[match('Hello',{type:'html',text:'<b>Hi</b><script>bad()</script>'})]}));
  await installZip(call,await plugin('badge',{components:[component('Badge'),component('Missing'),component('Unused')],
    messageRules:[match('(Play)er',{type:'component',component:'Badge'}),
      {...match('!',{type:'component',component:'Missing'}),id:'bad'},{...match('never',{type:'component',component:'Unused'}),id:'unused'}]},{
    'components/Badge.tsx':'export default ({groups})=><b>Welcome {groups[0]}</b>',
    'components/Missing.tsx':"export default ()=>{throw Error('broken')}",'components/Unused.tsx':'export default ()=>null'}));

  const {sessionId}=await call('/world-sessions','POST',choice);
  await enter(sessionId);
  await frame.getByText('Welcome Play').waitFor();
  await frame.getByText('Hi',{exact:true}).waitFor();
  await frame.getByText('!',{exact:true}).waitFor();
  expect(await frame.locator('[data-sr-message] script').count()).toBe(0);
  expect(requests.some(r=>r.path.endsWith('/components')&&r.body?.includes('Unused'))).toBe(false);
  expect((await call('/sessions/'+sessionId+'/threads/main/runs')).items[0].messages[0].content).toBe('Hello Player!');
},30000);

it('restores wide tabs independently of narrow drawers and mounts floating content on demand',async()=>{
  const {call,frame,page,enter,requests,errors}=await browser([]);
  const names=['Left','Default','Map','Scene'];
  await call('/worlds/import','POST',await work({components:names.map(worldComponent),slots:[
    slot('Left','sidebar.left'),slot('Default','sidebar.right','Notebook'),slot('Map','floating')]},{
    'components/Left.tsx':'export default ()=> <p>Left panel</p>',
    'components/Default.tsx':'export default ()=> <p>Default panel</p>',
    'components/Map.tsx':`import {useState} from 'react'
      import {SR} from '@sillyrealms/sdk'
      export default function Map(){
        const [open,set]=useState(false)
        return open?<SR.Component component="Scene" props={{close:()=>set(false)}}/>:<button onClick={()=>set(true)}>Map</button>
      }`,
    'components/Scene.tsx':'export default ({close})=> <button style={{position:"absolute",inset:0}} onClick={close}>Exit map</button>',
  }));
  await installZip(call,await plugin('tabs',{components:[component('Info')],slots:[slot('Info','sidebar.right','Stats')]},
    {'components/Info.tsx':'export default ()=> <p>Stats panel</p>'}));
  const {sessionId}=await call('/world-sessions','POST',choice);
  await enter(sessionId);
  const button=(name:string)=>frame.getByRole('button',{name,exact:true});
  const loaded=(name:string)=>requests.filter(r=>r.path.endsWith('/components')&&r.body?.includes('"id":"'+name+'"')).length;
  await button('Map').waitFor();
  expect(['Left','Info','Default','Scene'].map(loaded)).toEqual([1,1,1,0]);
  await button('Map').click();await button('Exit map').click();
  await button('Map').waitFor();
  expect(loaded('Scene')).toBe(1);
  await frame.getByText('Left panel').waitFor();
  await frame.getByRole('tab',{name:'Stats'}).click();
  await frame.getByText('Stats panel').waitFor();
  expect(loaded('Default')).toBe(1);
  await frame.getByRole('tab',{name:'Notebook'}).click();
  await frame.getByText('Default panel').waitFor();
  expect(await frame.getByText('Stats panel').isVisible()).toBe(false);
  const divider=frame.getByRole('separator',{name:'左侧栏'});
  await divider.press('ArrowRight');
  await expect.poll(()=>divider.getAttribute('aria-valuenow')).toBe('304');
  await page.setViewportSize({width:820,height:844});
  await expect.poll(()=>frame.locator('.world-reading').evaluate(el=>el.clientWidth)).toBe(400);
  await expect.poll(async()=>{
    const reading=(await frame.locator('.world-reading').boundingBox())!;
    const composer=(await frame.locator('.frame-composer').boundingBox())!;
    return [composer.x-reading.x,reading.x+reading.width-composer.x-composer.width];
  }).toEqual([12,12]);
  await button('收起左侧栏').click();
  await button('展开左侧栏').waitFor();
  await page.setViewportSize({width:819,height:844});
  await button('展开右侧栏').waitFor();
  await page.setViewportSize({width:390,height:844});
  await button('展开左侧栏').click();
  const drawer=frame.getByRole('dialog',{name:'左侧栏'});
  await drawer.waitFor();
  expect(await drawer.locator(':focus').count()).toBe(0);
  await page.keyboard.press('Escape');
  await drawer.waitFor({state:'hidden'});
  await button('展开左侧栏').click();
  await drawer.locator('.world-close').click();
  await drawer.waitFor({state:'hidden'});
  expect(await button('展开左侧栏').evaluate(e=>e.ownerDocument.activeElement===e)).toBe(false);
  expect(await frame.getByRole('dialog').count()).toBe(0);
  await page.setViewportSize({width:1360,height:860});
  await frame.getByText('Default panel').waitFor();
  await button('展开左侧栏').waitFor();
  await page.reload();
  await frame.getByText('Default panel').waitFor();
  await button('展开左侧栏').click();
  await frame.getByText('Left panel').waitFor();
  expect(await divider.getAttribute('aria-valuenow')).toBe('304');
  expect(['Left','Default','Info'].map(loaded)).toEqual([2,2,2]);
  expect(errors).toEqual([]);
},35000);

it('supports a header extension with paged history, world audio, explicit draft handoff and deletion',async()=>{
  const {page,call,enter,frame,model,errors,requests}=await browser(['ok','ok']);
  const wav=Buffer.alloc(8044,128);
  wav.write('RIFF',0);wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);
  wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(8000,24);wav.writeUInt32LE(8000,28);wav.writeUInt16LE(1,32);
  wav.writeUInt16LE(8,34);wav.write('data',36);wav.writeUInt32LE(8000,40);
  await call('/worlds/import','POST',await work({},{'assets/test.wav':wav}));
  await call('/api-model-configs','POST',textConfig);

  await installZip(call,await plugin('player',{slots:[slot('Player')],components:[component('Player')]},{
    'components/Player.tsx':`import {useState,useEffect,useRef} from 'react'
      import {useSRSession,useSRAssetUrl} from '@sillyrealms/sdk'
      export default function Player(){
        const {events,runs,setDraft}=useSRSession(),src=useSRAssetUrl('sr-asset://assets/test.wav','world')
        const [count,show]=useState(0),[note,set]=useState(''),audio=useRef(null)
        useEffect(()=>{
          let epoch=0
          async function refresh(){
            const version=++epoch,ids=new Set()
            let cursor
            do{
              const page=await runs.query({limit:1,...cursor&&{cursor}})
              for(const run of page.items)ids.add(run.id)
              cursor=page.nextCursor
            }while(cursor)
            if(version===epoch)show(ids.size)
          }
          const off=events.subscribe(['run.completed','run.deleted'],refresh)
          refresh()
          return ()=>{epoch++;off()}
        },[events,runs])
        return <section>
          <p>Turns {count}</p><audio ref={audio} src={src} onEnded={()=>set('played')}/>
          <button onClick={()=>audio.current.play()}>Play</button>
          <button onClick={async()=>set((await setDraft('next')).ok?'ready':'failed')}>Replace draft</button>
          <button onClick={()=>runs.delete({threadId:'main'})}>Delete last</button>
          <output>{note}</output>
        </section>
      }`}));
  const {sessionId}=await call('/world-sessions','POST',choice);
  const runs='/sessions/'+sessionId+'/threads/main/runs';
  await call(runs,'POST',{input:'first'});
  await enter(sessionId);
  await frame.getByText('Turns 2').waitFor();
  expect(await frame.locator('.sr-story').count()).toBe(1);
  expect(requests.some(r=>r.path.startsWith(runs+'?')&&r.path.includes('cursor='))).toBe(true);
  await frame.getByRole('button',{name:'Play',exact:true}).click();
  await frame.getByText('played').waitFor();
  await frame.getByText('Replace draft').click();
  await frame.getByText('ready').waitFor();
  const draft=frame.getByLabel('输入消息');
  expect(await draft.textContent()).toBe('next');
  expect(model.requests).toHaveLength(1);
  await draft.press('Control+Enter');
  await frame.getByText('Turns 3').waitFor();
  await frame.getByText('Delete last').click();
  await frame.getByText('Turns 2').waitFor();
  await draft.fill('keep');
  await page.reload();await frame.getByText('Turns 2').waitFor();
  expect(await draft.textContent()).toBe('keep');
  expect(model.requests).toHaveLength(2);
  expect(errors).toEqual([]);
},30000);
