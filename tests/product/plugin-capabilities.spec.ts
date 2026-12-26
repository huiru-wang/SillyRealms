import {resolve} from 'node:path';
import {expect,it} from 'vitest';
import {browser} from '../fixtures/browser.js';
import {installZip,completedPack,manifest,pack} from '../fixtures/plugins/index.js';

it.each([
  {width:1280,theme:'warm-white',locale:'zh-CN',label:'能力',intro:'简介',
    tags:['模板变量','上下文','工具','Hook','组件','消息规则','预设','设置页']},
  {width:390,theme:'neutral-gray',locale:'en',label:'Capabilities',intro:'Description',
    tags:['Template variables','Context','Tools','Hooks','Components','Message rules','Presets','Settings page']},
  {width:340,theme:'neutral-gray',locale:'ja',label:'機能',intro:'説明',
    tags:['テンプレート変数','コンテキスト','ツール','フック','コンポーネント','メッセージルール','プリセット','設定画面']},
])('shows only manifest capability types, including while disabled, at $width px',async({width,theme,locale,label,intro,tags})=>{
  const {page,webOrigin,call,errors,requests}=await browser([],true,resolve('distribution/dist'));
  await call('/app-settings','PATCH',{locale});
  await installZip(call,await pack({...manifest,name:'Memory',description:'Personal memory',
    ui:{...manifest.ui,messageRules:[{id:'note',name:'Note',description:'Show notes',roles:['assistant'],
      pattern:'Hello',replacement:{type:'html',text:'<b>Hi</b>'}}]}}));
  await page.setViewportSize({width,height:800});
  await page.addInitScript(id=>localStorage.setItem('sr:appearance',JSON.stringify({id})),theme);
  await page.goto(webOrigin+'/#/plugins/'+manifest.id);
  const term=page.getByText(label,{exact:true});
  const badges=page.locator('dd [data-kind]');
  await badges.first().waitFor();
  expect(await term.count()).toBe(1);
  expect(await page.locator('dt').allTextContents()).toContain(intro);
  expect(await page.locator('dd').getByText('Personal memory',{exact:true}).count()).toBe(1);
  expect(await badges.allTextContents()).toEqual(tags);
  expect(await page.locator('dd [data-kind]:is([title],[tabindex],button,a)').count()).toBe(0);
  expect(await page.locator('dl').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  expect(await page.locator('dd').getByText('note',{exact:true}).count()).toBe(1);
  if(process.env.SR_PRESET_SHOTS)await page.screenshot({path:process.env.SR_PRESET_SHOTS+'/capabilities-'+locale+'.png'});
  await page.locator('#plugin-enabled').click();
  await expect.poll(()=>page.locator('#plugin-enabled').isChecked()).toBe(false);
  expect(await badges.allTextContents()).toEqual(tags);
  expect(requests.some(r=>r.path.includes('/setting')||r.path.endsWith('/components')||r.path.endsWith('/extensions'))).toBe(false);
  const engine=locale==='en'?'World Engine':locale==='ja'?'ワールドエンジン':'世界引擎';
  await page.goto(webOrigin+'/?page=plugins');
  const link=page.locator('[data-plugin-list] a').filter({hasText:'sillyrealms/world'});
  expect(await link.locator('strong').innerText()).toBe(engine);
  await link.click();
  await page.getByRole('heading',{name:engine,exact:true}).waitFor();
  expect(await page.locator('dl code').innerText()).toBe('sillyrealms/world');
  if(process.env.SR_PRESET_SHOTS)await page.screenshot({path:process.env.SR_PRESET_SHOTS+'/engine-'+locale+'.png'});
  expect(errors).toEqual([]);
},25000);

it('hides the field for native and skill-only plugins, and shows one tag for a hook-only plugin',async()=>{
  const {page,webOrigin,call,errors}=await browser([],true,resolve('distribution/dist'));
  await installZip(call,await completedPack('demo/events',''));
  await installZip(call,await pack({id:'demo/skills',name:'Skills',specVersion:"0.1",version:'1.0.0'},'',{
    'skills/sample/SKILL.md':'---\ndescription: Sample skill\n---\nSample body',
  }));
  await page.goto(webOrigin+'/#/plugins/demo/events');
  const badges=page.locator('dd [data-kind]');
  await badges.first().waitFor();
  expect(await badges.allTextContents()).toEqual(['Hook']);
  for(const id of ['demo/skills','sillyrealms/world']){
    await page.goto(webOrigin+'/#/plugins/'+id);
    await page.locator('dl').getByText(id,{exact:true}).waitFor();
    expect(await page.getByText('能力',{exact:true}).count()).toBe(0);
    expect(await badges.count()).toBe(0);
  }
  expect(errors).toEqual([]);
},20000);
