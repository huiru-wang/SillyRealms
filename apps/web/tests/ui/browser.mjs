import {checkThemeScenes} from './theme-scenes.mjs';
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const dir=await mkdtemp(join(tmpdir(),'sr-detail-overlay-'));const out=join(dir,'screens');await mkdir(out);
const pause=ms=>new Promise(r=>setTimeout(r,ms));const origin=process.env.WEB_URL??'http://127.0.0.1:5176';
const data=async path=>(await(await fetch(origin+'/api/v1/'+path)).json()).data;
const world=(await data('worlds?limit=1')).items[0],model=(await data('api-model-configs')).items[0];
if(!world||!model)throw Error('Missing existing read-only verification data');
const chrome=spawn(process.env.CHROME_PATH??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new','--disable-gpu','--no-first-run','--remote-debugging-port=0','--user-data-dir='+join(dir,'chrome'),'about:blank'],{stdio:'ignore'});
let ws,sequence=0;const pending=new Map(),errors=[];
const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++sequence;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});
async function evaluate(expression){const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;}
async function until(expression){for(let i=0;i<100;i++){if(await evaluate(expression))return;await pause(100);}throw Error('Timeout: '+expression);}
const assert=(v,message)=>{if(!v)throw Error(message);};
async function shot(name){await pause(250);const r=await call('Page.captureScreenshot',{format:'png'});await writeFile(join(out,name+'.png'),Buffer.from(r.data,'base64'));}
async function click(label){await evaluate(`(()=>{const e=[...document.querySelectorAll('button,a')].filter(e=>e.getClientRects().length&&!e.closest('[inert]')).find(e=>e.getAttribute('aria-label')===${JSON.stringify(label)}||e.textContent.trim()===${JSON.stringify(label)});if(!e)throw Error('Missing control');e.click()})()`);}
async function checkSelectField(selector){
 const trigger='document.querySelector('+JSON.stringify(selector)+')';
 await until(trigger+' && !'+trigger+'.disabled');
 const caption='document.getElementById('+trigger+'.getAttribute("aria-labelledby"))';
 assert(await evaluate(caption+'?.textContent.trim().length > 0'),'Select must reference a visible field name');
 await evaluate(caption+'.click()');
 assert(await evaluate(trigger+'.getAttribute("aria-expanded")==="false"'),'Field name opened the list');
 await evaluate(trigger+'.closest("[data-select-root]").parentElement.click()');
 assert(await evaluate(trigger+'.getAttribute("aria-expanded")==="false"'),'Field row opened the list');
 const point=await evaluate(`(()=>{const button=${trigger};button.scrollIntoView({block:'center'});const r=button.querySelector('span').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
 await call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});
 await call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});
 await until(trigger+'.getAttribute("aria-expanded")==="true" && !!document.querySelector("[role=listbox]")');
 await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'});
 await until(trigger+'.getAttribute("aria-expanded")==="false"');
}
async function checkTitleToggle(selector){
 const result=await evaluate(`(()=>{const title=document.querySelector(${JSON.stringify(selector)}),buttons=[...document.querySelectorAll('main [data-sidebar-toggle]')].filter(b=>b.getClientRects().length);
  if(buttons.length!==1||!title)return false;
  const button=buttons[0],b=button.getBoundingClientRect(),t=title.getBoundingClientRect();
  return button.getAttribute('aria-expanded')==='false'&&b.right<=t.left&&b.top<t.bottom&&b.bottom>t.top;
 })()`);
 assert(result,'Sidebar toggle missing or misaligned with '+selector);
}
async function checkExpandedHeader(kind,width){
 const geometry=await evaluate(`(()=>{
  const rect=selector=>document.querySelector(selector).getBoundingClientRect();
  const center=r=>r.y+r.height/2;
  const title=rect('[data-page-header] h1'),sidebar=rect('#sr-sidebar');
  return {gap:title.left-sidebar.right,top:rect('[data-page-header]').top-rect('main').top,
   title:center(title),brand:center(rect('#sr-sidebar header strong')),toggle:center(rect('#sr-sidebar header button'))};
 })()`);
 const {gap,top,title,brand,toggle}=geometry;
 assert(gap===20&&top===28&&Math.abs(title-brand)<1&&Math.abs(title-toggle)<1,
  'Expanded sidebar alignment: '+kind+' '+width+' '+JSON.stringify(geometry));
}
try{
 let port;for(let i=0;i<60;i++){try{port=Number((await readFile(join(dir,'chrome/DevToolsActivePort'),'utf8')).split('\n')[0]);break;}catch{await pause(100);}}
 const tab=(await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(t=>t.type==='page');ws=new WebSocket(tab.webSocketDebuggerUrl);await new Promise(r=>ws.addEventListener('open',r,{once:true}));
 ws.addEventListener('message',e=>{const d=JSON.parse(e.data);if(d.method==='Runtime.exceptionThrown')errors.push(d.params.exceptionDetails.exception?.description||d.params.exceptionDetails.text);if(d.id){const p=pending.get(d.id);pending.delete(d.id);d.error?p?.reject(Error(d.error.message)):p?.resolve(d.result);}});
 await call('Page.enable');await call('Runtime.enable');
 const session=(await data('sessions?limit=1')).items[0];
 await checkThemeScenes({origin,world,model,session,call,evaluate,until,shot});
 console.log('PASS: public theme scene styles, same-mode switching and available session stage material');
 // Read-only UI checks: no model calls, form saves, imports or fixture writes.
 for(const mode of ['light','dark']){
  for(const width of [320,375,820,1280]){
   await call('Emulation.setDeviceMetricsOverride',{width,height:850,deviceScaleFactor:1,mobile:width<=760});
   let anchor;
   for(const kind of ['worlds','models','presets','plugins','settings']){
    await call('Page.navigate',{url:origin+'/'+kind+(mode==='dark'?'?sidebar=collapsed':'')});await until('location.pathname==='+JSON.stringify('/'+kind)+' && !!document.querySelector("[data-page-header] h1")');
    await evaluate(`import('/src/styles/theme.ts').then(m=>m.setTheme(m.builtinTheme('${mode}')))`);await pause(100);
    const geometry=await evaluate(`(()=>{const title=document.querySelector('[data-page-header] h1'),r=title.getBoundingClientRect(),style=getComputedStyle(title);return {x:r.x,y:r.y,size:style.fontSize,line:style.lineHeight,overflow:document.documentElement.scrollWidth>innerWidth,buttons:[...document.querySelectorAll('.sr-page-actions .sr-button')].map(b=>({height:b.getBoundingClientRect().height,bottom:b.getBoundingClientRect().bottom,right:b.getBoundingClientRect().right,compact:b.dataset.size==='compact'||b.classList.contains('sr-icon-button')}))}})()`);
    if(mode==='dark'||width<=760)await checkTitleToggle('[data-page-header] h1');
    else await checkExpandedHeader(kind,width);
    assert(!geometry.overflow,'Main page overflows: '+kind+' '+width);
    if(!anchor)anchor=geometry;
    assert(Math.abs(geometry.x-anchor.x)<1&&Math.abs(geometry.y-anchor.y)<1&&geometry.size===anchor.size&&geometry.line===anchor.line,'Title anchor mismatch: '+kind+' '+width+' '+JSON.stringify({anchor,geometry}));
    assert(geometry.buttons.every(b=>Math.abs(b.height-(b.compact?32:36))<1&&b.right<=width),'Header action geometry: '+kind+' '+width);
    if(width===375||width===1280)await shot(kind+'-main-'+mode+'-'+width);
    if(kind==='presets'){
      await until('!!document.querySelector("[data-preset-workspace] .sr-workspace-item")');
      await evaluate('document.querySelector("[data-preset-workspace] .sr-workspace-item").click()');
      await until('!!document.querySelector("[data-preset-workspace] fieldset input[readonly]")');
      assert(await evaluate('document.querySelector("[data-preset-workspace] fieldset").getBoundingClientRect().width>0'), 'Missing preset details');
      if(width===375||width===1280)await shot('presets-details-'+mode+'-'+width);
    }
   }
  }
 }
 // Select keyboard dismissal and dialog focus restoration, without saving.
 const themeIds=await evaluate("import('/src/styles/theme.ts').then(m=>m.getThemeOptions().map(({definition})=>definition.id))");
 for(const [index,id] of themeIds.entries()){
  await call('Page.navigate',{url:origin+'/settings'});await until('!!document.querySelector("#settings-theme")');
  await evaluate('document.querySelector("#settings-theme").click()');
  await until('document.querySelectorAll("#settings-theme-list .sr-select-option").length==='+themeIds.length);
  await evaluate('document.querySelectorAll("#settings-theme-list .sr-select-option")['+index+'].click()');
  assert(await evaluate('document.documentElement.dataset.themeId')===id,'Scheme selection '+id);
  await call('Page.navigate',{url:origin+'/worlds/'+encodeURIComponent(world.id)});
  await until('!!document.querySelector("[data-world-overview] button[aria-haspopup=menu]")');
  await evaluate('document.querySelector("[data-world-overview] button[aria-haspopup=menu]").dispatchEvent(new MouseEvent("click",{bubbles:true,detail:1}))');
  await until('!!document.querySelector("[role=menu]")');
  assert(await evaluate('document.activeElement.matches("[role=menu]")'),'Unexpected pointer highlight '+id);
  await click('编辑名称与标签');await until('!!document.querySelector("[role=dialog]")');
  const covers=await evaluate('(()=>{const r=document.querySelector("[role=dialog]").parentElement.getBoundingClientRect();return r.left===0&&r.top===0&&r.right>=innerWidth&&r.bottom>=innerHeight})()');
  assert(covers,'Incomplete modal shade '+id);await shot('modal-'+id);
  await click('关闭弹窗');await until('!document.querySelector("[role=dialog]")');
 }
 await call('Page.navigate',{url:origin+'/settings'});await until('document.documentElement.dataset.themeId==='+JSON.stringify(themeIds.at(-1)));
 const separator='document.querySelector("aside [role=separator]")';
 await evaluate(separator+'.focus()');
 for(const [key,edge] of [['End','max'],['Home','min']]){
  await call('Input.dispatchKeyEvent',{type:'keyDown',key,code:key});
  await until(separator+'.getAttribute("aria-valuenow")==='+separator+'.getAttribute("aria-value'+edge+'")');
 }
 await call('Page.reload');await until(separator+'?.getAttribute("aria-valuenow")==="208"');
 await checkSelectField('.settings-row [data-select-root] > button');
 await until('!!document.querySelector("[role=combobox]")');await evaluate('document.querySelector("[role=combobox]").focus()');
 await call('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowDown',code:'ArrowDown'});await until('!!document.querySelector("[role=listbox]")');
 await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'});await until('!document.querySelector("[role=listbox]")');
 assert(await evaluate('document.activeElement.matches("[role=combobox]")'),'Select lost focus');
 await call('Page.navigate',{url:origin+'/models'});await until('location.pathname==="/models" && !!document.querySelector("[data-page-header] button")');
 await evaluate(`document.querySelector('[data-page-header] button').focus()`);await click('添加模型');await until('!!document.querySelector("[role=dialog]")');await shot('model-dialog');
 await checkSelectField('[role=dialog] [data-select-root] > button');
 assert(await evaluate(`document.querySelector('[role=dialog]').contains(document.activeElement)`),'Dialog has no focused child');
 await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'});await until('!document.querySelector("[role=dialog]")');
 assert(await evaluate(`document.activeElement.textContent.includes('添加模型')`),'Dialog did not restore focus');

 for(const width of [375,320,1280,820]){
  await call('Emulation.setDeviceMetricsOverride',{width,height:width===320?600:850,deviceScaleFactor:1,mobile:width<=760});
  for(const [kind,id,ready] of [['worlds',world.id,'!!document.querySelector("[data-world-viewport]")'],['models',model.id,'!!document.querySelector("[aria-label=模型配置详情] h2")']]){
   await call('Page.navigate',{url:origin+'/'+kind+'/'+encodeURIComponent(id)});await until(ready);await pause(350);
   assert(await evaluate('document.documentElement.scrollWidth<=innerWidth'),'Detail overflow '+kind+' '+width);
   if(width<=760){
    await checkTitleToggle(kind==='worlds'?'[data-world-overview] h1':'[data-page-header] h1');
    await click('打开导航');await until('!!document.querySelector("aside[aria-modal=true]")');
    assert(await evaluate('document.querySelector("aside nav a[aria-current=page]").pathname')==='/'+kind,'Incorrect drawer section');
    await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'});await until('!document.querySelector("aside[aria-modal=true]")');
    await until('document.activeElement.matches("[data-sidebar-toggle]")');
   }
   if(kind==='worlds'){
    assert(await evaluate('document.querySelectorAll("[data-world-section]").length===6'),'Unexpected detail sections');
    await evaluate('document.querySelector("[aria-haspopup=menu]").dispatchEvent(new MouseEvent("click",{bubbles:true,detail:1}))');
    await until('!!document.querySelector("[role=menu]")');
    assert(await evaluate('document.activeElement.matches("[role=menu]")'),'Pointer opened menu with highlighted action');
    await call('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowDown',code:'ArrowDown'});
    assert(await evaluate('document.activeElement.matches("[role=menuitem]")'),'Menu keyboard focus');
    await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'});
    await click('角色');await click('世界书');await click('世界状态');await click('开局');
    await until('!!document.querySelector("[data-world-section=openings][aria-current=page]")');
    await shot('opening-'+width);assert(!await evaluate('document.querySelector("[data-action=view-initial-state]")'),'Retired state action');
    await until('!document.querySelector("[role=dialog]")');await click('创建会话');await until('!!document.querySelector("[role=dialog]")');
    await click('关闭弹窗');await until('!document.querySelector("[role=dialog]")');
    await click('世界配置');
    await until('!!document.querySelector("[data-world-section=configuration][aria-current=page]")');
    const controls=await evaluate(`(()=>{
      const panel=document.querySelector('[data-world-content]');
      const presets=panel.querySelectorAll('[role=combobox]');
      const mosaic=panel.querySelector('#world-cover-mosaic[role=switch]');
      return {
        preset:presets.length,
        mosaic:mosaic?.getClientRects().length>0 && !mosaic.disabled && mosaic.getAttribute('aria-label'),
        checked:mosaic?.getAttribute('aria-checked')
      };
    })()`);
    assert(controls.preset===0,'Retired preset selector');
    assert(controls.mosaic==='封面马赛克' && controls.checked===String(world.coverMosaicEnabled),'Incorrect cover mosaic switch');
   }
   await shot(kind+'-'+width);
  }
 }
 // Same-mode custom themes must reach an existing renderer without reloading it.
 await call('Page.navigate',{url:origin+'/worlds/'+encodeURIComponent(world.id)});await until(`!!document.querySelector('iframe[src*="/frame.html"][aria-hidden=false]')`);await pause(700);
 const tree=await call('Page.getFrameTree');
 const findFrame=node=>node.frame.url.includes('/frame.html')?node.frame:(node.childFrames??[]).map(findFrame).find(Boolean);
 const preview=findFrame(tree.frameTree);assert(preview,'Missing world preview frame');
 const context=await call('Page.createIsolatedWorld',{frameId:preview.id,worldName:'ui-appearance-test'});
 const frameRead=async expression=>(await call('Runtime.evaluate',{expression,contextId:context.executionContextId,returnByValue:true})).result.value;
 for(const accent of ['#8ebfca','#c5a3db']){
  await evaluate(`import('/src/styles/theme.ts').then(m=>m.setTheme({...m.builtinTheme('dark'),id:'verification',colors:{accent:'${accent}'}}))`);await pause(150);
  assert(await frameRead(`getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()` )===accent,'Preview did not receive same-mode theme');
 }
 await evaluate(`import('/src/styles/theme.ts').then(m=>m.setTheme(m.builtinTheme('dark')))`);
 if(session){
  await call('Page.navigate',{url:origin+'/sessions?worldId='+encodeURIComponent(world.id)});
  await until('location.pathname==="/worlds" && !!document.querySelector("[data-page-header] h1")');
  await call('Page.navigate',{url:origin+'/sessions/'+encodeURIComponent(session.id)});await until('!!document.querySelector("iframe[src*=frame]")');await pause(1000);
  const sessionTitleOpener='document.querySelector("[data-session-detail] [data-sidebar-toggle]")';
  const sidebarCloser='document.querySelector("#sr-sidebar:not([inert]) header button")';
  await until(sidebarCloser+' && !'+sessionTitleOpener);
  await evaluate(sidebarCloser+'.click()');
  await until('document.activeElement.matches("[data-sidebar-toggle][aria-expanded=false]")');
  await checkTitleToggle('[data-session-detail] h1');
  assert(await evaluate(`!document.querySelector('[data-session-detail] header a[href="/sessions"]')`),'Session header still has a back link');
  await evaluate(sessionTitleOpener+'.click()');
  await until(sidebarCloser+' && !'+sessionTitleOpener);
  {
   const trigger="document.querySelector('.host-usage-toggle')";
   assert(await evaluate("document.querySelectorAll('.host-usage-toggle').length===1 && "+trigger+".textContent.trim()==='主线用量'"),
     'Expected only the token usage control');
   const point=async element=>evaluate(`(()=>{const r=(${element}).getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
   await call('Input.dispatchMouseEvent',{type:'mouseMoved',...await point(trigger)});
   await until(trigger+'.ariaExpanded==="true"');
   const panel='document.getElementById('+trigger+'.getAttribute("aria-controls"))';
   await call('Input.dispatchMouseEvent',{type:'mouseMoved',...await point(panel)});
   await pause(220);assert(await evaluate(trigger+'.ariaExpanded==="true"'),'Hover panel closed while reading');
   await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1});
   await until(trigger+'.ariaExpanded==="false"');
  }
  await call('Emulation.setDeviceMetricsOverride',{width:375,height:800,deviceScaleFactor:2,mobile:true});
  await until(sessionTitleOpener+' && !'+sidebarCloser);
  await checkTitleToggle('[data-session-detail] h1');
  await evaluate(sessionTitleOpener+'.click()');
  await until('document.querySelector("aside[aria-modal=true]") && '+sidebarCloser+' && !'+sessionTitleOpener);
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'});
  await until('document.activeElement.matches("[data-sidebar-toggle]")');
  await call('Emulation.setTouchEmulationEnabled',{enabled:true});
  assert(await evaluate("![...document.querySelectorAll('.host-usage-toggle')].some(b=>b.textContent.trim()==='上下文激活条目')"),'Retired activation control');
  {
   const label='主线用量';
   const button=`[...document.querySelectorAll('.host-usage-toggle')].find(b=>b.textContent.trim()===${JSON.stringify(label)})`;
   for(const expanded of [true,false]){
    const point=await evaluate(`(()=>{const r=${button}.querySelector('svg').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
    await call('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
    await call('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    // Flush the synthesized click and the resulting React commit before reading expanded.
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
    assert(await evaluate(`${button}.getAttribute('aria-expanded')`)===String(expanded),label+' touch toggle '+expanded);
   }
  }
  await call('Emulation.setTouchEmulationEnabled',{enabled:false});
  const stageTree=await call('Page.getFrameTree');
  const findStage=node=>new URL(node.frame.url).pathname==='/frame.html'?node.frame:(node.childFrames??[]).map(findStage).find(Boolean);
  const stage=findStage(stageTree.frameTree);assert(stage,'Missing stage frame');
  const stageContext=await call('Page.createIsolatedWorld',{frameId:stage.id,worldName:'ui-stage-test'});
  for(const mode of ['light','dark']){
   await evaluate(`import('/src/styles/theme.ts').then(m=>m.setTheme(m.builtinTheme('${mode}')))`);await pause(200);
   const expected=await evaluate(`getComputedStyle(document.documentElement).getPropertyValue('--reading-border').trim()`);
   const actual=(await call('Runtime.evaluate',{expression:`getComputedStyle(document.documentElement).getPropertyValue('--sr-story-line').trim()`,contextId:stageContext.executionContextId,returnByValue:true})).result.value;
   assert(actual===expected,'WorldStory border appearance mismatch');
  }
 }
 assert(errors.length===0,'Browser exceptions: '+errors.join('\n'));
 console.log('PASS: five main headers in both themes at 320/375/820/1280; file-backed scheme choices, menu/Select/dialog keyboard focus; opening toolbar; both responsive detail layouts and shared drawer; preview and available session stage theme bridges.');console.log('Screenshots: '+out);
}catch(error){await shot('failure').catch(()=>{});console.error(error);console.log('Screenshots: '+out);process.exitCode=1;}
finally{ws?.close();chrome.kill('SIGTERM');await pause(400);await rm(join(dir,'chrome'),{recursive:true,force:true});}
