import type {Page} from 'playwright';
async function choose(page:Page,label:string,value:string){
  await page.getByLabel(label,{exact:true}).first().click();
  await page.locator('[data-option="'+value+'"]').click();
}
async function start(page:Page,name?:string){
  await page.locator('[data-world-section=openings]').click();
  await page.locator('[data-action=create-session]').click();
  const dialog=page.getByRole('dialog');
  const title=dialog.getByRole('textbox',{name:'会话标题'});
  await title.waitFor();
  expect(await title.isEditable()).toBe(true);
  expect(await title.inputValue()).toBe('小馆开门');
  expect(await dialog.getByRole('button',{name:'会话标题'}).count()).toBe(0);
  if(name)await title.fill(name);
  await dialog.getByRole('button',{name:'创建会话'}).click();
}
import {it,expect} from 'vitest';
import {resolve} from 'node:path';
import {browser,bundle,shippedGithub} from '../fixtures/browser.js';
import {card,choice} from '../fixtures/world.js';
import {textConfig} from '../fixtures/model-credentials.js';
import {installZip,manifest,pack} from '../fixtures/plugins/index.js';
const dist=resolve('distribution/dist');
it('locates an older session outside the first sidebar page without scanning every page',async()=>{
  const {page,call,setup,enter,requests,errors}=await browser([]);
  const {sessionId}=await setup();
  for(let i=0;i<8;i++)await call('/world-sessions','POST',{...choice,title:'Later '+i});
  for(let i=0;i<50;i++){
    const worldId='other-'+i;
    await call('/worlds/import','POST',card(worldId));
    await call('/world-sessions','POST',{...choice,worldId});
  }
  await enter(sessionId);
  await page.getByLabel('打开导航').click();
  const sidebar=page.locator('#sr-sidebar');
  const active=sidebar.locator('a[aria-current="page"]');
  await active.waitFor();
  expect(await active.getAttribute('href')).toBe('#/sessions/'+sessionId);
  await expect.poll(()=>active.evaluate(el=>{
    const viewport=el.parentElement!.parentElement!.getBoundingClientRect(),row=el.getBoundingClientRect();
    return row.top>=viewport.top && row.bottom<=viewport.bottom;
  })).toBe(true);
  expect(requests.filter(r=>r.path.startsWith('/world-sessions')).map(r=>r.path)).toEqual([
    '/world-sessions?limit=50','/world-sessions/'+sessionId,'/world-sessions?worldId=demo'
  ]);
  const more=sidebar.getByRole('button',{name:'加载更多'});
  await more.click();
  await more.waitFor({state:'hidden'});
  expect(await sidebar.getByRole('button',{name:/^demo/}).count()).toBe(1);
  expect(await active.count()).toBe(1);
  expect(errors).toEqual([]);
},25000);

it.each([
  {width:1360,theme:'neutral-gray'},
  {width:390,theme:'warm-white'},
])('keeps the header toggle mounted and edits world tags by long press at $width px',async({width,theme})=>{
  const {page,webOrigin,setup,call,errors}=await browser([]);
  await setup();
  await page.setViewportSize({width,height:844});
  await page.addInitScript(id=>localStorage.setItem('sr:appearance',JSON.stringify({id})),theme);
  await page.goto(webOrigin+'/?sidebar=collapsed');
  const toggle=page.locator('main [data-sidebar-toggle]');
  const original=await toggle.elementHandle();
  await toggle.click();
  if(width===390){
    const drawer=page.getByRole('dialog',{name:'导航'});
    await drawer.waitFor();
    expect(await toggle.evaluate(node=>!!node.closest('[inert]'))).toBe(true);
    expect(await drawer.locator(':focus').count()).toBe(0);
    await page.keyboard.press('Tab');
    expect(await drawer.getByRole('button',{name:'收起侧边栏'}).evaluate(el=>el.matches(':focus-visible'))).toBe(true);
    await page.keyboard.press('Escape');
    await drawer.waitFor({state:'hidden'});
    expect(await toggle.evaluate(node=>node===node.ownerDocument.activeElement)).toBe(false);
    await toggle.click();
    await drawer.getByRole('button',{name:'收起侧边栏'}).click();
    await drawer.waitFor({state:'hidden'});
    expect(await toggle.evaluate(node=>node.matches(':focus'))).toBe(false);
  }else{
    expect(await page.locator('#sr-sidebar header button').count()).toBe(0);
    await page.getByRole('main').getByRole('button',{name:'收起侧边栏'}).click();
  }
  expect(await toggle.evaluate((node,first)=>node===first,original)).toBe(true);
  expect(await toggle.getAttribute('aria-expanded')).toBe('false');
  const tags=page.getByRole('navigation',{name:'世界标签'});
  const first=tags.getByRole('button',{name:'A',exact:true});
  await first.click({delay:550});
  const actions=tags.getByRole('button',{name:'管理标签「A」'});
  await actions.click();
  expect(await page.getByRole('menuitem').allTextContents()).toEqual(['重命名','删除']);
  expect(await page.getByRole('menu').locator(':focus').count()).toBe(0);
  expect(await actions.evaluate(node=>node.matches(':focus-visible'))).toBe(false);
  await page.keyboard.press('ArrowDown');
  expect(await page.getByRole('menuitem',{name:'重命名'}).evaluate(el=>el.matches(':focus-visible'))).toBe(true);
  await page.keyboard.press('Escape');
  await page.getByRole('menu').waitFor({state:'hidden'});
  expect(await actions.evaluate(node=>node.matches(':focus'))).toBe(false);
  expect(await first.getAttribute('aria-pressed')).toBe('false');
  expect(await tags.getByRole('button',{name:/^(管理|完成)$/}).count()).toBe(0);
  expect(await first.evaluate(el=>el.matches(':focus'))).toBe(false);
  const second=tags.getByRole('button',{name:'B',exact:true});
  const target=tags.locator('[data-library-tag="B"]');
  const box=(await target.boundingBox())!;
  await first.dragTo(target,{targetPosition:{x:box.width-4,y:box.height-4}});
  const order=async()=>(await call('/worlds/tags')).items.map((item:{name:string})=>item.name);
  await expect.poll(order).toEqual(['B','A']);
  const heading=page.getByRole('heading',{name:'世界库',exact:true});
  await heading.click();
  await expect.poll(()=>first.isEnabled()).toBe(true);
  await first.click();
  await expect.poll(()=>first.getAttribute('aria-pressed')).toBe('true');
  await first.press('F2');
  await actions.click();
  await page.getByRole('menuitem',{name:'重命名'}).click();
  expect(await tags.getByRole('textbox').evaluate(el=>el.matches(':focus'))).toBe(true);
  await tags.getByRole('textbox').fill('新标签');
  await heading.click();
  await expect.poll(order).toEqual(['B','新标签']);
  await expect.poll(()=>tags.getByRole('button',{name:'新标签',exact:true}).getAttribute('aria-pressed')).toBe('true');
  expect(await tags.getByRole('button',{name:/管理标签/}).count()).toBe(0);
  await second.press('F2');
  await tags.getByRole('button',{name:'管理标签「B」'}).click();
  await page.getByRole('menuitem',{name:'删除'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'确认删除'}).click();
  await expect.poll(order).toEqual(['新标签']);
  expect(errors).toEqual([]);
},25000);

it.each([
  {width:1360,theme:'neutral-gray',name:undefined},
  {width:390,theme:'warm-white',name:'晚市开张'},
])('offers an editable session title immediately at $width px',async({width,theme,name})=>{
  const {page,webOrigin,requests,errors}=await browser([],true,dist);
  await page.setViewportSize({width,height:844});
  await page.addInitScript(id=>localStorage.setItem('sr:appearance',JSON.stringify({id})),theme);
  await page.goto(webOrigin);
  await page.getByText('小饭馆',{exact:true}).click();
  await start(page,name);
  const expected=name??'小馆开门';
  await page.getByRole('heading',{name:expected,exact:true}).waitFor();
  expect(requests.filter(r=>r.path==='/world-sessions'&&r.method==='POST').map(r=>JSON.parse(r.body!).title)).toEqual([expected]);
  expect(errors).toEqual([]);
},20000);

it('enters the built-in worlds, edits settings without a session and opens a save without a model',async()=>{
  const {page,webOrigin,frame,requests,call,model,errors}=await browser([],true,dist);
  expect((await call('/plugins')).items).toMatchObject([{id:'sillyrealms/world',source:'builtin'},...await shippedGithub()]);
  const settings={id:'demo/settings',name:'设置示例',version:'1.0.0',specVersion:'0.1',settings:manifest.settings};
  await installZip(call,await pack(settings,'',{'components/Setting.tsx':'export default ()=> <button>配置示例</button>;'}));
  await page.goto(webOrigin);
  await page.getByText('教妹妹开车',{exact:true}).click();
  await frame.locator('.lesson-cover').waitFor();
  await expect.poll(()=>requests.some(r=>r.path.includes('driving-lesson/state/query'))).toBe(true);
  expect(await frame.getByText('默认声音读取失败。').count()).toBe(0);
  await page.getByRole('navigation').getByText('插件',{exact:true}).click();
  await page.locator('[data-plugin-list] a[href="#/plugins/'+settings.id+'"]').click();
  await page.locator('#plugin-enabled').waitFor();
  await page.getByText('插件设置',{exact:true}).click();
  await frame.getByRole('button',{name:'配置示例'}).waitFor();
  await page.getByText('插件管理',{exact:true}).click();
  await page.locator('#sr-sidebar').getByText('设置',{exact:true}).click();
  expect(await page.getByLabel('默认舞台',{exact:true}).count()).toBe(0);
  expect(await call('/app-settings')).not.toHaveProperty('defaultStage');
  await choose(page,'主题','cream-wild-pixel-classic');
  await expect.poll(()=>page.locator('#settings-theme-native').inputValue()).toBe('cream-wild-pixel-classic');
  await choose(page,'语言 / Language','en');
  await choose(page,'Language','zh-CN');
  await page.getByRole('navigation').getByText('世界库',{exact:true}).click();
  expect(requests.filter(r=>r.path.startsWith('/sessions/'))).toHaveLength(0);
  await page.getByText('小饭馆',{exact:true}).click();
  await frame.locator('.inn-intro').waitFor();
  await start(page,'开张');
  const input=frame.getByLabel('输入消息');
  await input.fill('开门');await input.press('Control+Enter');
  await frame.getByRole('alert').waitFor();
  expect(await input.textContent()).toBe('开门');
  expect(model.requests).toHaveLength(0);
  expect(requests.filter(r=>r.path==='/world-sessions'&&r.method==='POST').map(r=>JSON.parse(r.body!))).toEqual([
    {worldId:'sr-world-xiaofanguan',openingId:'morning-service',userCharacterId:'keeper',title:'开张'}]);
  const from=requests.length;
  await page.getByLabel('打开导航').first().click();
  const folder=page.locator('#sr-sidebar').getByRole('button',{name:/小饭馆/});
  const active=page.getByRole('link',{name:'开张',exact:true});
  await active.waitFor();
  expect(await folder.getAttribute('aria-expanded')).toBe('true');
  expect(await active.getAttribute('aria-current')).toBe('page');
  expect(requests.slice(from).filter(r=>r.path.startsWith('/world-sessions')&&r.method==='GET')).toHaveLength(1);
  await folder.click();
  await active.waitFor({state:'hidden'});
  await page.setViewportSize({width:390,height:760});
  await page.getByLabel('打开导航').first().click();
  await active.waitFor();
  expect(await folder.getAttribute('aria-expanded')).toBe('true');
  expect(await active.getAttribute('aria-current')).toBe('page');
  await active.click();
  await input.waitFor();
  expect(await input.textContent()).toBe('开门');
  expect(errors).toEqual([]);
},50000);

it('updates preset dependencies from a five-tool catalog and resets a renamed standard definition',async()=>{
  const {page,call,webOrigin,errors}=await browser([],true,dist);
  for(const [name,names] of [['p1',['t1','t2']],['p2',['t3']],['p3',['t4','t5']]] as const){
    const meta={id:'demo/'+name,specVersion:"0.1",name,version:'1.0.0',runtime:{
      entry:'quickjs',path:manifest.runtime.path,provider:{tools:names.map(name=>({name,title:name,description:'demo'}))}}};
    const code='({provider:{tools:{'+names.map(n=>n+':()=>({text:"OK"})').join(',')+'}}})';
    await installZip(call,await pack(meta,code));
  }
  await page.goto(webOrigin+'/?page=presets&id=narrative');
  await page.locator('input[data-definition]').fill('故事');
  const panel=page.locator('h3 button[aria-expanded]');
  await panel.click();
  expect(await page.locator('[data-provider="sillyrealms/world"]').getByRole('switch').count()).toBe(0);
  for(const [name,tool] of [['p1','t1'],['p2','t3'],['p3','t4']] as const){
    await page.locator('[data-provider="demo/'+name+'"]').getByRole('button',{name,exact:true}).click();
    expect(await page.getByLabel('demo/'+name+' '+tool).isChecked()).toBe(true);
  }
  await page.getByLabel('demo/p1 t2').uncheck();
  await page.getByLabel('demo/p3 t5').uncheck();
  const third=page.locator('[data-provider="demo/p3"]');
  expect(await third.innerText()).not.toContain('t4');
  await third.getByRole('button',{name:'查看t4的说明'}).click();
  expect(await third.getByText('t4',{exact:true}).count()).toBe(1);
  await page.getByText('添加指令').click();
  await page.getByLabel('指令名称').fill('片段');
  await page.getByLabel('指令正文').fill('**固定** <%- providers["sillyrealms/world"]?.user?.name %>');
  await expect.poll(()=>page.locator('.cm-content [data-ejs=output]').count()).toBe(1);
  await page.getByText('应用',{exact:true}).click();
  for(const [row,action] of [[3,'上移'],[2,'复制'],[3,'删除']] as const){
    await page.locator('[data-row="'+row+'"]').getByLabel(/更多操作/).click();
    await page.getByRole('menu').getByText(action,{exact:true}).click();
    if(action==='上移')expect(await page.locator('[data-row] :focus').count()).toBe(0);
  }
  await page.locator('[data-row]').first().getByRole('switch').click();
  await page.getByText('保存',{exact:true}).click();
  await expect.poll(async()=>(await call('/agent-definitions/items/narrative')).definition.name).toBe('故事');
  const path='/agent-definitions/items/narrative';
  const saved=await call(path);
  expect(saved.definition.plugins).toEqual({'demo/p1':{disabledTools:['t2']},'demo/p3':{disabledTools:['t5']}});
  expect(saved.requiredProviders).toEqual((await call('/plugins')).items.map((p:{id:string})=>p.id).sort());
  expect(saved.definition.instructions[2].name).toBe('片段');
  expect(saved.definition.instructions[0].enabled).toBe(false);
  await call('/plugins/demo/p3/enabled','PATCH',{enabled:false});
  await page.reload();await panel.click();
  await page.getByRole('button',{name:/暂不可用/}).click();
  await page.locator('[data-provider="demo/p3"]').getByText('已全局停用').waitFor();
  await page.getByLabel('更多操作',{exact:true}).click();
  await page.getByRole('menuitem',{name:'恢复默认',exact:true}).click();await page.getByText('确认恢复').click();
  await expect.poll(async()=>(await call(path)).definition.instructions.length).toBe(3);
  expect((await call(path)).definition.instructions.map((n:{id:string})=>n.id)).toEqual(['main','characterInfo','worldInfo']);
  expect(errors).toEqual([]);
},45000);

it('keeps only speech connections in driving voice settings using the paginated model list',async()=>{
  const {page,frame,webOrigin,call,requests}=await browser([],true,dist);
  await call('/api-model-configs','POST',textConfig);
  await call('/api-model-configs','POST',{...textConfig,name:'朗读',providerId:'minimax-cn',modelId:'speech-2.8-hd'});
  await page.goto(webOrigin);
  await page.getByText('教妹妹开车',{exact:true}).click();
  await frame.getByRole('combobox',{name:'语音配置'}).click();
  const options=frame.getByRole('option');
  await expect.poll(()=>options.count()).toBe(2);
  expect(await options.first().innerText()).toContain('未配置');
  expect(await options.last().innerText()).toContain('朗读');
  expect(requests.some(r=>r.path.includes('task='))).toBe(false);
},20000);

it.each([
  {width:1180,theme:'warm-white'},
  {width:390,theme:'neutral-gray'},
])('creates a text model, preserves the first default and keeps the saved key when editing at $width px',async({width,theme})=>{
  const {page,webOrigin,call}=await browser([],true,dist);
  await page.setViewportSize({width,height:844});
  await page.addInitScript(id=>localStorage.setItem('sr:appearance',JSON.stringify({id})),theme);
  await page.goto(webOrigin+'/?page=models');
  await page.getByText('添加模型',{exact:true}).click();
  expect(await page.locator('html').getAttribute('data-theme-id')).toBe(theme);
  const dialog=page.getByRole('dialog');
  const checkParameters=async(view:'create'|'detail'|'edit')=>{
    const container=view==='detail'?page.getByLabel('模型配置详情'):dialog;
    const parameters=container.getByRole('region',{name:'模型参数'});
    await parameters.getByText('API 协议',{exact:true}).waitFor();
    expect(await container.getByText('技术标识',{exact:true}).count()).toBe(0);
    if(process.env.SR_MODEL_SHOTS){
      await parameters.getByText('可用思考级别').scrollIntoViewIfNeeded();
      await page.screenshot({path:process.env.SR_MODEL_SHOTS+'/'+view+'-'+width+'.png',animations:'disabled'});
    }
  };
  await choose(page,'服务商',textConfig.providerId);
  await choose(page,'模型',textConfig.modelId);
  await checkParameters('create');
  await dialog.getByLabel('连接名称').fill('A');
  await dialog.getByText('保存模型',{exact:true}).click();
  expect(await dialog.getByLabel('API Key').getAttribute('aria-invalid')).toBe('true');
  expect(await dialog.getByLabel('API Key').evaluate(el=>el.matches(':focus'))).toBe(false);
  await dialog.getByLabel('API Key').fill('fixture-key');
  await dialog.getByText('保存模型',{exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  const first=(await call('/app-settings')).defaultApiModelConfigId;
  expect(first).toBeTruthy();
  await call('/api-model-configs','POST',textConfig);
  expect((await call('/app-settings')).defaultApiModelConfigId).toBe(first);
  expect(JSON.stringify(await call('/api-model-configs'))).not.toContain('fixture-key');
  await page.locator('[data-model-list]').getByText('文本生成',{exact:true}).first().waitFor({state:'attached'});
  await page.getByLabel('模型配置详情').getByText('文本生成',{exact:true}).waitFor();
  expect(await page.locator('[data-model-workspace]').getByRole('combobox').count()).toBe(0);
  await checkParameters('detail');
  await page.getByLabel('编辑模型配置').click();
  await checkParameters('edit');
  expect(await dialog.getByText('清除当前密钥').count()).toBe(0);
  expect(await dialog.getByLabel('API Key').inputValue()).toBe('');
  await dialog.getByLabel('连接名称').fill('Renamed');
  await dialog.getByText('保存模型',{exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  expect(await call('/api-model-configs/'+first)).toMatchObject({name:'Renamed',credentialStatus:'configured'});
},30000);

it('preserves a stale editor and applies the selected tools only to the intended session',async()=>{
  const {page,frame,webOrigin,call,model,errors}=await browser(['ok','unchanged','unicode','unchanged'],true,dist);
  await call('/api-model-configs','POST',textConfig);
  const original=await call('/agent-definitions/items/narrative/copy','POST',{});
  const path='/agent-definitions/items/'+original.definition.id;
  await page.goto(webOrigin+'/?page=presets&id='+original.definition.id);
  const title=page.locator('input[data-definition]');
  await title.fill('我的草稿');
  const server=await call(path);
  await call(path,'PUT',{definition:{...server.definition,name:'新的叙事'},expectedRevision:server.revision});
  await page.getByText('保存',{exact:true}).click();
  await page.getByText('放弃修改并重新加载').waitFor();
  expect(await title.inputValue()).toBe('我的草稿');
  await page.locator('h3 button[aria-expanded]').click();
  await page.locator('[data-provider="sillyrealms/world"]').getByRole('button',{name:'世界引擎',exact:true}).click();
  await page.getByLabel('sillyrealms/world read_materials').uncheck();
  await page.getByLabel('更多操作',{exact:true}).click();
  await page.getByRole('menuitem',{name:'另存为',exact:true}).click();
  await expect.poll(()=>title.inputValue()).toContain('副本');
  const id=(await title.getAttribute('data-definition'))!;
  await page.locator('#sr-sidebar').getByText('设置',{exact:true}).click();
  await choose(page,'默认预设',id);
  await expect.poll(async()=>(await call('/app-settings')).defaultAgentId).toBe(id);
  await page.getByRole('navigation').getByText('世界库',{exact:true}).click();
  await page.getByText('小饭馆',{exact:true}).click();
  await start(page);
  const draft=frame.getByLabel('输入消息');
  await draft.fill('开饭');await draft.press('Control+Enter');
  await frame.getByText('Okay',{exact:true}).first().waitFor();
  expect(model.requests[0]?.payload.tools??[]).toEqual([]);
  const presetTrigger=page.locator('[data-preset]');
  await presetTrigger.click();
  await page.locator('[data-preset-id=narrative]').waitFor();
  expect(await page.locator('[data-preset-id]:focus').count()).toBe(0);
  await page.keyboard.press('ArrowDown');
  expect(await page.locator('[data-preset-id]:focus-visible').count()).toBe(1);
  await page.locator('[data-preset-id=narrative]').click();
  expect(await presetTrigger.evaluate(el=>el.matches(':focus'))).toBe(false);
  await expect.poll(()=>page.locator('[data-preset]').getAttribute('data-preset')).toBe('narrative');
  await draft.fill('上菜');await draft.press('Control+Enter');
  await frame.getByText('去🏠吃饭').waitFor();
  await expect.poll(()=>model.requests.length).toBe(4);
  expect(model.requests[1]?.payload.messages.at(-1)?.content).toContain('【本轮状态结算】');
  expect(model.requests[2]?.payload.tools?.map(t=>t.function.name)).toEqual(['read_materials_sillyrealms_world']);
  expect(model.requests[3]?.payload.messages.at(-1)?.content).toContain('【本轮状态结算】');
  await frame.getByLabel('命令',{exact:true}).click();
  await frame.getByRole('option',{name:/用量/}).click();
  await frame.getByRole('region',{name:'主会话累计'}).getByText('24 Tokens').waitFor();
  expect(await frame.getByRole('region',{name:'最近一轮'}).innerText()).toContain('12 Tokens');
  expect((await call('/app-settings')).defaultAgentId).toBe(id);
  expect(errors).toEqual([]);
},45000);

it('reopens the original save after installing a model and handles a disabled tool without prompting',async()=>{
  const {page,call,frame,webOrigin,model,errors}=await browser(['ok'],true,dist);
  const {sessionId}=await call('/world-sessions','POST',{worldId:'sr-world-xiaofanguan',openingId:'morning-service',userCharacterId:'keeper'});
  const path='/sessions/'+sessionId;
  expect((await call(path)).runtimeConfig.apiModelConfigId).toBeNull();
  const {id}=await call('/api-model-configs','POST',textConfig);
  await installZip(call,await pack());
  const old=await call('/agent-definitions/items/narrative');
  const plugin=(await call('/agent-definitions/items/'+encodeURIComponent('plugin:demo/test#story'))).definition;
  const definition={...old.definition,plugins:{...plugin.plugins,'sillyrealms/world':{enabled:false}}};
  const copy=await call('/agent-definitions/items/narrative/copy','POST',{definition});
  const preset='/agent-definitions/items/'+copy.definition.id;
  await call(path,'PATCH',{agentId:copy.definition.id,expectedAgentId:'narrative'});
  await call('/plugins/'+manifest.id+'/enabled','PATCH',{enabled:false});
  await page.goto(webOrigin+'/?sessionId='+sessionId);
  const input=frame.getByLabel('输入消息');
  await expect.poll(()=>page.locator('[data-connection]').getAttribute('data-connection')).toBe(id);
  const modelTrigger=page.locator('[data-connection]');
  await modelTrigger.click();
  const picker=page.locator('[role=dialog][popover]');
  await picker.waitFor();
  expect(await picker.locator(':focus').count()).toBe(0);
  await page.keyboard.press('Escape');
  await picker.waitFor({state:'hidden'});
  await input.fill('点菜');await input.press('Control+Enter');
  await frame.getByText('Okay',{exact:true}).first().waitFor();
  expect(model.requests).toHaveLength(1);
  expect(model.requests[0]?.payload.tools??[]).toHaveLength(0);
  expect((await call(preset)).definition.plugins).toEqual(definition.plugins);
  expect(errors).toEqual([]);
},40000);

it('edits session settings on the stage and manages the save from its sidebar row',async()=>{
  const {page,enter,frame,call,requests,errors}=await browser([],true,dist);
  const worldId='sr-world-xiaofanguan';
  const {sessionId}=await call('/world-sessions','POST',{worldId,openingId:'morning-service',userCharacterId:'keeper',title:'早市'});
  await enter(sessionId);
  const dialog=page.getByRole('dialog');
  const panel=page.getByRole('complementary',{name:'会话面板'});
  await page.getByRole('button',{name:'会话面板',exact:true}).click();
  await panel.getByRole('tab',{name:'设置'}).click();
  await panel.getByLabel('会话标题').fill('夜市');
  await panel.getByRole('slider').press('ArrowRight');
  await panel.getByRole('button',{name:'保存设置'}).click();
  await page.getByRole('heading',{name:'夜市'}).waitFor();
  await page.getByText('会话设置已保存').waitFor();
  expect(await panel.isVisible()).toBe(true);
  expect(await panel.getByLabel('会话标题').inputValue()).toBe('夜市');
  await panel.getByRole('button',{name:'关闭会话面板'}).click();
  await panel.waitFor({state:'hidden'});
  await expect.poll(()=>frame.locator('.frame-shell').evaluate(el=>el.getAttribute('style'))).toContain('17px');
  expect(requests.some(r=>r.path.startsWith('/world-sessions'))).toBe(false);
  await page.getByLabel('打开导航').first().click();
  await page.getByRole('navigation').getByText('世界库',{exact:true}).click();
  await page.getByRole('button',{name:'搜索世界'}).click();
  expect(await page.getByRole('searchbox').evaluate(el=>el.matches(':focus'))).toBe(true);
  await page.getByRole('searchbox').fill('小饭馆');
  await expect.poll(()=>page.locator('.sr-world-card').count()).toBe(1);
  await page.locator('.sr-world-card').click();
  await page.getByLabel('世界卡更多操作').click();
  await page.getByRole('menu').waitFor();
  expect(await page.getByRole('menu').getByText('会话',{exact:true}).count()).toBe(0);
  await page.keyboard.press('Escape');
  const sidebar=page.locator('#sr-sidebar');
  const heading=sidebar.getByRole('heading',{name:'会话',exact:true});
  const url=page.url();
  await heading.click();
  expect(page.url()).toBe(url);
  expect(await heading.locator('a,button').count()).toBe(0);
  const folder=sidebar.getByRole('button',{name:/小饭馆/});
  async function openSessionMenu(name:string){
    if(await folder.getAttribute('aria-expanded')!=='true')await folder.click();
    await sidebar.getByRole('link',{name,exact:true}).hover();
    await sidebar.getByLabel('“'+name+'”的更多操作').click();
  }
  await openSessionMenu('夜市');
  await page.getByRole('menu').getByText('重命名').click();
  await dialog.getByLabel('会话标题').waitFor();
  expect(await dialog.locator(':focus').count()).toBe(0);
  await dialog.getByLabel('会话标题').fill('晚市');
  await dialog.getByRole('button',{name:'重命名'}).click();
  await dialog.waitFor({state:'hidden'});
  await openSessionMenu('晚市');
  await page.getByRole('menu').getByText('删除').click();
  await dialog.getByRole('button',{name:'确认删除'}).click();
  await expect.poll(async()=>(await call('/world-sessions?worldId='+worldId)).items.flatMap((v:{sessions:unknown[]})=>v.sessions)).toEqual([]);
  expect(errors).toEqual([]);
},40000);

it('imports, edits, exports and deletes an independent world copy without changing the original',async()=>{
  const {page,webOrigin,call,errors}=await browser([],true,dist);
  await page.goto(webOrigin);
  const dialog=page.getByRole('dialog');
  await page.locator('.sr-world-card').first().waitFor();
  const file={name:'小饭馆.zip',mimeType:'application/zip',buffer:await bundle('inn')};
  await page.locator('input[type=file]').first().setInputFiles(file);
  await dialog.getByRole('button',{name:'继续导入'}).click();
  async function menu(name:string){
    await page.getByLabel('世界卡更多操作').click();
    await page.getByRole('menu').getByText(name,{exact:true}).click();
  }
  await menu('编辑名称与标签');
  await dialog.getByLabel('世界名称').fill('晚市副本');
  await dialog.getByRole('button',{name:'保存名称与标签'}).click();
  await dialog.waitFor({state:'hidden'});
  const [download]=await Promise.all([page.waitForEvent('download'),menu('导出世界卡')]);
  expect(download.suggestedFilename()).toBe('晚市副本.zip');
  expect(await download.failure()).toBeNull();
  await menu('删除世界卡');
  await dialog.getByRole('button',{name:'确认删除',exact:true}).click();
  await page.locator('.sr-world-card').filter({hasText:'小饭馆'}).waitFor();
  expect((await call('/worlds')).items.map((v:{name:string})=>v.name).sort()).toEqual(['小饭馆','教妹妹开车'].sort());
  expect(errors).toEqual([]);
},40000);
