import {resolve} from 'node:path';
import {expect,it} from 'vitest';
import {browser,shippedGithub} from '../fixtures/browser.js';
import {installZip,pack} from '../fixtures/plugins/index.js';

it.each([{width:390,theme:'neutral-gray'},{width:1280,theme:'warm-white'}])('keeps plugin choices on copy, refresh and global changes at $width',async({width,theme})=>{
  const {page,webOrigin,call,errors}=await browser([],true,resolve('distribution/dist'));
  const shipped=await shippedGithub();
  const id='demo/events',name='LongPluginName'.repeat(5);
  await installZip(call,await pack({id,name,specVersion:"0.1",version:'1.0.0',
    runtime:{entry:'quickjs',path:'runtime/main.js',hooks:['Stop']}},'({hooks:{Stop(){}}})'));
  await page.setViewportSize({width,height:844});
  await page.addInitScript(id=>localStorage.setItem('sr:appearance',JSON.stringify({id})),theme);
  const base='/agent-definitions/items/';
  const panel=page.locator('h3 button[aria-expanded]'),row=page.locator('[data-provider="sillyrealms/world"]');
  const toggle=row.getByRole('switch'),expand=row.getByRole('button',{name:'世界引擎',exact:true});
  const variables=page.getByLabel('sillyrealms/world 模板变量'),context=page.getByLabel('sillyrealms/world 上下文');
  const title=page.locator('input[data-definition]');
  const menu=async(name:string)=>{
    await page.getByLabel('更多操作',{exact:true}).click();
    await page.getByRole('menuitem',{name,exact:true}).click();
  };
  await page.goto(webOrigin+'/?page=presets&id=narrative');
  await panel.waitFor();
  expect(await page.locator('html').getAttribute('data-theme-id')).toBe(theme);
  const initial=(await call(base+'narrative')).requiredProviders;
  expect(await panel.getAttribute('aria-expanded')).toBe('false');
  await panel.press('Enter');
  expect(await toggle.count()).toBe(0);
  const providers=(await call('/agent-definitions/extensions')).providers.map((p:{id:string})=>p.id);
  const github=shipped.filter(p=>providers.includes(p.id));
  expect(await panel.innerText()).toContain('已启用 '+providers.length+' / '+providers.length);
  expect(await page.locator('[data-provider]').evaluateAll(nodes=>nodes.map(el=>el.getAttribute('data-provider')))).toEqual([
    'sillyrealms/world',...github.map(p=>p.id),id]);
  expect(await page.locator('[data-provider] [data-source]').allTextContents()).toEqual(['内置',...github.map(()=>'GitHub'),'本地']);
  expect(await page.locator('[data-provider] [role="img"][aria-label*="复制预设"]').count()).toBe(1);
  await expand.press('Space');
  expect(await row.innerText()).toContain('模板变量 · 上下文 · 工具 1/1');
  expect(await row.locator('input:disabled:checked').count()).toBe(3);
  expect(await context.isChecked()).toBe(true);
  const hook=page.locator('[data-provider="demo/events"]');
  expect(await hook.locator('button[aria-expanded]').count()).toBe(0);
  expect(await hook.innerText()).toContain('仅事件处理');
  await row.scrollIntoViewIfNeeded();
  expect(await row.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  expect(await hook.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  if(process.env.SR_PRESET_SHOTS)await page.screenshot({path:process.env.SR_PRESET_SHOTS+'/presets-'+theme+'.png'});
  await menu('另存为');
  await expect.poll(()=>title.inputValue()).toContain('副本');
  const copy=(await title.getAttribute('data-definition'))!;
  expect(await call(base+copy)).toMatchObject({source:'user',definition:{plugins:{}}});
  await menu('设为默认');
  await expect.poll(async()=>(await call('/app-settings')).defaultAgentId).toBe(copy);
  await panel.click();
  expect(await toggle.isDisabled()).toBe(false);
  await expand.click();
  await variables.uncheck();
  await context.uncheck();
  await toggle.press('Space');
  expect(await context.isDisabled()).toBe(true);
  expect(await variables.isChecked()).toBe(false);
  await title.fill('Story');
  await call('/plugins/'+id+'/enabled','PATCH',{enabled:false});
  await page.evaluate("window.dispatchEvent(new Event('focus'))");
  await page.getByRole('button',{name:/暂不可用/}).click();
  await hook.getByText('已全局停用').waitFor();
  expect(await hook.locator('[data-source]').textContent()).toBe('本地');
  expect(await title.inputValue()).toBe('Story');
  await page.getByText('保存',{exact:true}).click();
  await expect.poll(async()=>(await call(base+copy)).definition.plugins).toEqual({'sillyrealms/world':{enabled:false,context:false,variables:false}});
  expect((await call(base+'narrative')).definition.plugins).toEqual({});
  await page.goto(webOrigin+'/#/plugins/sillyrealms/world');
  await page.getByText('内置插件，始终启用').waitFor();
  expect(await page.locator('#plugin-enabled').count()).toBe(0);
  if(width===1280){
    expect(await page.locator('[data-plugin-list] [data-source]').allTextContents()).toEqual(['内置',...shipped.map(()=>'GitHub'),'本地']);
    expect(await page.locator('[data-plugin-list] a').first().getAttribute('href')).toContain('sillyrealms/world');
  }
  if(process.env.SR_PRESET_SHOTS)await page.screenshot({path:process.env.SR_PRESET_SHOTS+'/management-'+theme+'.png'});
  await page.goto(webOrigin+'/#/plugins/'+id);
  await page.locator('#plugin-enabled').click();
  await expect.poll(async()=>(await call(base+'narrative')).requiredProviders).toEqual(initial);
  await page.goto(webOrigin+'/?page=presets&id='+copy);
  await panel.click();
  expect(await toggle.isChecked()).toBe(false);
  await toggle.click();
  await expand.click();
  expect(await variables.isChecked()).toBe(false);
  expect(await context.isChecked()).toBe(false);
  await row.getByRole('button',{name:'恢复默认 世界引擎',exact:true}).click();
  expect(await variables.isChecked()).toBe(true);
  expect(await context.isChecked()).toBe(true);
  expect(errors).toEqual([]);
},45000);

it('retains a draft and read-only builtins across catalog failure and resetting orphaned choices',async()=>{
  const {page,call,webOrigin,errors}=await browser([],true,resolve('distribution/dist'));
  const path='/agent-definitions/items/narrative',initial=await call(path);
  const plugins={'missing/plugin':{disabledSkills:['lost']}};
  await call(path,'PUT',{definition:{...initial.definition,plugins},expectedRevision:initial.revision});
  await page.goto(webOrigin+'/?page=presets&id=narrative');
  const title=page.locator('input[data-definition]'),panel=page.locator('h3 button[aria-expanded]');
  const toggle=page.locator('[data-provider="sillyrealms/world"]').getByRole('switch');
  await panel.click();
  expect(await toggle.count()).toBe(0);
  await title.fill('保留草稿');
  await page.route('**/agent-definitions/extensions',route=>route.abort(),{times:1});
  await page.evaluate("window.dispatchEvent(new Event('focus'))");
  const retry=page.getByRole('button',{name:'重试',exact:true});
  await retry.waitFor();
  expect(await title.inputValue()).toBe('保留草稿');
  expect(await toggle.count()).toBe(0);
  await retry.click();
  await retry.waitFor({state:'hidden'});
  await page.getByRole('button',{name:/暂不可用/}).click();
  await page.getByText('missing/plugin').waitFor();
  await page.getByText('全部恢复默认',{exact:true}).click();
  expect(await toggle.count()).toBe(0);
  expect(await page.locator('[data-provider] [data-source=builtin]').count()).toBe(1);
  expect((await call(path)).definition.plugins).toEqual(plugins);
  await page.getByText('保存',{exact:true}).click();
  await expect.poll(async()=>(await call(path)).definition.plugins).toEqual({});
  expect(errors).toEqual([]);
},30000);

it.each([{width:390,theme:'neutral-gray'},{width:375,theme:'warm-white'},{width:1280,theme:'warm-white'}])('aligns plugin options and keeps details independent at $width',async({width,theme})=>{
  const {page,webOrigin,call,errors}=await browser([],true,resolve('distribution/dist'));
  const id='zoo/memory';
  const tools=[{name:'search',title:'搜索记忆',description:'按关键词查找与本轮对话有关的记忆。'},
    {name:'delete',title:'删除记忆',description:'按指定的条目编号删除一条记忆，保留其他条目。'}];
  await installZip(call,await pack({id,name:'记忆管理',locales:{en:'locales/en.json',ja:'locales/ja.json'},specVersion:"0.1",version:'1.0.0',
    runtime:{entry:'quickjs',path:'runtime/main.js',provider:{tools}}},
    '({provider:{tools:{search(){return {text:"ok"}},delete(){return {text:"ok"}}}}})',{
      'locales/en.json':JSON.stringify({name:'Memory'}),'locales/ja.json':JSON.stringify({name:'メモリ管理'}),
      'skills/organize/SKILL.md':'---\ndescription: 整理记忆。\n---\n整理本次对话。',
      'skills/archive/SKILL.md':'---\ndescription: 归档记忆。\ndisable-model-invocation: true\n---\n归档本次对话。',
    }));
  await page.setViewportSize({width,height:844});
  await page.addInitScript(id=>localStorage.setItem('sr:appearance',JSON.stringify({id})),theme);
  const world=page.locator('[data-provider="sillyrealms/world"]'),memory=page.locator('[data-provider="zoo/memory"]');
  const expand=async(locale="zh-CN")=>{
    await page.locator('h3 button[aria-expanded]').click();
    await world.getByRole('button',{name:locale==='en'?'World Engine':locale==='ja'?'ワールドエンジン':'世界引擎',exact:true}).click();
    await memory.getByRole('button',{name:locale==='en'?'Memory':locale==='ja'?'メモリ管理':'记忆管理',exact:true}).click();
  };
  await page.goto(webOrigin+'/?page=presets&id=narrative');
  await expand();
  const remove=memory.getByLabel(id+' delete'),archive=memory.getByLabel(id+' Skill archive');
  const heading=memory.getByRole('button',{name:'记忆管理',exact:true});
  const toolRows=memory.locator('label:has([data-kind=tool])');
  const shot=async(name:string)=>{
    if(process.env.SR_PRESET_SHOTS)await page.screenshot({path:process.env.SR_PRESET_SHOTS+'/'+name+'-'+theme+'-'+width+'.png'});
  };
  const backgrounds=()=>heading.evaluate(el=>[el,el.parentElement!].map(node=>node.ownerDocument.defaultView!.getComputedStyle(node).backgroundColor));
  await page.mouse.move(0,0);
  const idle=await backgrounds();
  await heading.hover();
  await shot('hover');
  expect(await backgrounds()).toEqual(idle);
  expect(await toolRows.allTextContents()).toEqual(tools.map(tool=>'工具'+tool.description));
  const summary=toolRows.last().getByText(tools[1]!.description,{exact:true});
  await summary.click();
  expect(await remove.isChecked()).toBe(false);
  expect(await memory.innerText()).toContain('工具 1/2 · 技能 2/2');
  expect(await memory.innerText()).toContain('仅显式调用');
  await page.getByText('全部恢复默认',{exact:true}).scrollIntoViewIfNeeded();
  await page.mouse.move(0,0);
  const labels=page.locator('[data-provider] fieldset label');
  const rows=await labels.evaluateAll(nodes=>nodes.map(label=>{
    const box=(selector:string)=>label.querySelector(selector)!.getBoundingClientRect();
    const tag=label.querySelector('[data-kind]')!;
    return {type:tag.textContent,x:box('input').x,tag:tag.getBoundingClientRect().x,width:tag.getBoundingClientRect().width,
      text:tag.nextElementSibling!.getBoundingClientRect().x,info:label.nextElementSibling!.getBoundingClientRect().x,
      height:label.parentElement!.getBoundingClientRect().height};
  }));
  expect(rows.map(r=>r.type)).toEqual(['模板变量','上下文','工具','工具','工具','技能','技能']);
  for(const key of ['x','tag','width','text','info'] as const)expect(new Set(rows.map(r=>r[key])).size).toBe(1);
  expect([...new Set(rows.map(r=>r.height))]).toEqual([width<590?44:40]);
  expect(await memory.innerText()).not.toContain('删除记忆');
  expect(await memory.innerText()).not.toContain('delete');
  expect(await summary.evaluate(el=>el.scrollWidth>el.clientWidth)).toBe(width<590);
  await shot('options');
  const info=memory.getByRole('button',{name:'查看删除记忆的说明'});
  await info.press('Enter');
  expect(await info.getAttribute('aria-expanded')).toBe('true');
  const details=memory.locator('[id="'+await info.getAttribute('aria-controls')+'"]');
  expect(await details.innerText()).toContain('删除记忆');
  expect(await details.innerText()).toContain('delete');
  expect(await summary.evaluate(el=>el.scrollWidth<=el.clientWidth&&el.scrollHeight<=el.clientHeight)).toBe(true);
  expect(await memory.getByText(tools[1]!.description,{exact:true}).count()).toBe(1);
  await details.scrollIntoViewIfNeeded();
  await shot('details');
  expect(await remove.isChecked()).toBe(false);
  await info.press('Space');
  await archive.press('Space');
  expect(await memory.innerText()).toContain('工具 1/2 · 技能 1/2');
  await memory.getByRole('switch').click();
  expect(await archive.isDisabled()).toBe(true);
  await memory.getByRole('button',{name:'查看archive的说明'}).click();
  expect(await memory.innerText()).toContain('归档记忆。');
  await memory.getByRole('switch').click();
  expect(await archive.isChecked()).toBe(false);
  await memory.getByRole('button',{name:'恢复默认 记忆管理'}).press('Enter');
  expect(await memory.getByRole('button',{name:'记忆管理',exact:true}).evaluate(el=>el.matches(':focus'))).toBe(false);
  expect(await archive.isChecked()).toBe(true);
  expect(await remove.isChecked()).toBe(true);
  await world.getByRole('button',{name:'查看模板变量的说明'}).click();
  expect(await world.innerText()).toContain('openingId');
  expect(await world.getByLabel('sillyrealms/world 模板变量').isChecked()).toBe(true);
  if(width===390)for(const locale of ['en','ja']){
    await call('/app-settings','PATCH',{locale});
    await page.reload();
    await expand(locale);
    expect(await world.locator('label:has([data-kind=tool])').innerText()).toContain(locale==='en'?'Use the descriptions':'各項目の説明');
    const toolTitle=locale==='en'?'Read world materials':'世界資料を読む';
    expect(await world.innerText()).not.toContain(toolTitle);
    await world.getByRole('button',{name:new RegExp(toolTitle)}).click();
    expect(await world.innerText()).toContain(toolTitle);
    expect(await world.innerText()).toContain('read_materials');
    expect(await memory.innerText()).toContain(locale==='en'?'Memory':'メモリ管理');
    expect(await page.locator('html').getAttribute('lang')).toBe(locale);
    expect(await memory.innerText()).toContain(locale==='en'?'Explicit only':'明示指定のみ');
    await archive.scrollIntoViewIfNeeded();
    await page.mouse.move(0,0);
    expect(await labels.evaluateAll(nodes=>nodes.every(n=>n.scrollWidth<=n.clientWidth+1))).toBe(true);
    if(process.env.SR_PRESET_SHOTS)await page.screenshot({path:process.env.SR_PRESET_SHOTS+'/options-'+locale+'.png'});
  }
  expect(errors).toEqual([]);
},45000);

it('keeps source and status visible for long names and failed plugins on narrow screens',async()=>{
  const {page,webOrigin,call,errors}=await browser([],true,resolve('distribution/dist'));
  const id='demo/preview',name='Long name '.repeat(8).trim();
  const remote={id,name,source:'github',enabled:true,error:'PLUGIN_LOAD_FAILED'};
  // Only the presentation fixture synthesizes a GitHub record. There is no network installer.
  await page.route('**/api/v1/plugins',route=>route.fulfill({json:{success:true,data:{items:[remote]}}}));
  await page.route('**/agent-definitions/extensions',route=>route.fulfill({json:{success:true,data:{providers:[
    {id,source:'github',title:name,enabled:false,failed:true,variables:[],context:false,hooks:[],tools:[],skills:[]},
  ]}}}));
  await page.setViewportSize({width:340,height:790});
  for(const locale of ['zh-CN','en','ja']){
    await page.goto(webOrigin+'/?page=plugins');
    const list=page.locator('[data-plugin-list]');
    const badge=page.locator('[data-source=github]');
    await list.getByText('GitHub').waitFor();
    expect(await list.locator('[data-intent=danger]').count()).toBe(1);
    expect(await badge.locator('svg').count()).toBe(1);
    expect(await list.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await list.locator('a').click();
    await badge.waitFor();
    expect(await badge.evaluate(el=>el.parentElement!.scrollWidth<=el.parentElement!.clientWidth+1)).toBe(true);
    await page.goto(webOrigin+'/?page=presets&id=narrative');
    await page.locator('h3 button[aria-expanded]').click();
    await page.locator('section:has(>h3 button[aria-expanded]) > div > button[aria-expanded]').click();
    await badge.scrollIntoViewIfNeeded();
    expect(await page.locator('[data-provider]').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    expect(await page.locator('html').getAttribute('lang')).toBe(locale);
    if(process.env.SR_PRESET_SHOTS&&locale==='zh-CN')await page.screenshot({path:process.env.SR_PRESET_SHOTS+'/unavailable.png'});
    if(locale!=='ja')await call('/app-settings','PATCH',{locale:locale==='zh-CN'?'en':'ja'});
  }
  expect(errors).toEqual([]);
},30000);
