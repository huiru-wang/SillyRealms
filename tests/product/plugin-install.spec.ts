import {resolve} from 'node:path';
import {it,expect} from 'vitest';
import type {Locator} from 'playwright';
import {browser} from '../fixtures/browser.js';
import {releases} from '../fixtures/plugins/github.js';
import {completedPack,manifest,pack} from '../fixtures/plugins/index.js';

async function checkReview(dialog:Locator,source:'local'|'github',incoming:string,installed?:string){
  const badge=dialog.locator('strong + [data-source='+source+']');
  await badge.waitFor();
  expect(await dialog.locator('[data-source]').count()).toBe(1);
  expect(await dialog.locator('dd [data-source]').count()).toBe(0);
  const versions=[...installed?['v'+installed]:[],'v'+incoming];
  expect((await dialog.locator('dd').allTextContents()).slice(0,versions.length)).toEqual(versions);
  const position=await badge.evaluate(el=>{
    const title=el.previousElementSibling!.getBoundingClientRect(),tag=el.getBoundingClientRect();
    return {gap:tag.left-title.right,offset:Math.abs((tag.top+tag.bottom-title.top-title.bottom)/2)};
  });
  expect(position.gap).toBeGreaterThan(0);
  expect(position.offset).toBeLessThan(1);
}

it('opens the GitHub review before publication, preserves the selected target, and confirms an upgrade',async()=>{
  const {state,url,requests}=releases('sillyrealms/vn');
  state.fullName='SillyRealms/VN';
  const {page,webOrigin,call,errors}=await browser([],true,resolve('distribution/dist'));
  await page.goto(webOrigin+'/#/plugins');
  const initial=(await call('/plugins')).items.length;
  const dialog=page.getByRole('dialog');
  const install=page.getByRole('button',{name:'安装插件',exact:true});
  await install.click();
  const address=dialog.getByLabel('仓库地址');
  const current=async()=>(await call('/plugins')).items.find((item:{id:string})=>item.id===state.id);
  const confirmOverwrite=async()=>{
    await dialog.getByText('将重装相同版本并替换现有文件。').waitFor();
    const before=await current();
    await dialog.getByRole('button',{name:'确认重装'}).click();
    await dialog.waitFor({state:'detached'});
    const after=await current();
    expect(after).toMatchObject({version:before.version,source:before.source});
    expect(after.installationRevision).not.toBe(before.installationRevision);
  };
  const review=async(installed?:string)=>{
    expect(await dialog.locator('dt').allTextContents()).toEqual([
      ...installed?['当前版本']:[],'版本','能力','说明',
    ]);
    await checkReview(dialog,'github',state.version,installed);
    expect(await dialog.locator('dd [data-kind]').allTextContents()).toEqual(['设置页']);
    expect(await dialog.getByText(state.sha.slice(0,8),{exact:false}).count()).toBe(0);
  };
  const shot=async(name:string)=>{
    if(process.env.SR_INSTALL_SHOTS)await page.screenshot({animations:'disabled',path:process.env.SR_INSTALL_SHOTS+'/'+name+'.png'});
  };
  await address.fill(url);
  state.code=404;
  await dialog.getByRole('button',{name:'下一步'}).click();
  await dialog.getByText('该仓库没有正式 Release。').waitFor();
  expect(await address.inputValue()).toBe(url);
  await shot('rejected');
  state.code=200;
  state.id='someone/vn';
  await dialog.getByRole('button',{name:'下一步'}).click();
  await dialog.getByText('插件 ID 必须与 GitHub 仓库全名的小写形式一致。').waitFor();
  expect(await address.inputValue()).toBe(url);
  await shot('identity');
  state.id=state.repo;
  await address.fill(url+'/');
  await shot('github');
  let allowCheck!:()=>void,allowDownload!:()=>void;
  const check=new Promise<void>(resolve=>{allowCheck=resolve;});
  const download=new Promise<void>(resolve=>{allowDownload=resolve;});
  state.delay=()=>check;
  state.beforeDownload=()=>download;
  await dialog.getByRole('button',{name:'下一步'}).click();
  try{
    await dialog.getByRole('status').filter({hasText:'正在检查 GitHub 版本…'}).waitFor();
    allowCheck();
    await dialog.getByText('正在下载插件包…',{exact:true}).waitFor();
    await shot('downloading');
  }finally{
    allowCheck();allowDownload();
    state.delay=undefined;state.beforeDownload=undefined;
  }
  await dialog.getByText('安装风险',{exact:true}).waitFor();
  await dialog.getByText(state.notes).waitFor();
  expect((await call('/plugins')).items).toHaveLength(initial);
  expect(await dialog.locator('button:focus').count()).toBe(0);
  await review();
  await shot('retry');
  const network=requests.length;
  await dialog.getByRole('button',{name:'确认安装'}).click();
  const uninstall=page.getByRole('button',{name:'卸载插件',exact:true});
  const update=page.getByRole('button',{name:'更新到 v1.1.0',exact:true});
  const reinstall=page.getByRole('button',{name:'重新安装',exact:true});
  await uninstall.waitFor();
  expect(await reinstall.count()).toBe(0);
  expect(await update.count()).toBe(0);
  expect(requests).toHaveLength(network);
  await page.reload();
  await uninstall.waitFor();
  expect(await reinstall.count()).toBe(0);
  expect(await update.count()).toBe(0);
  expect(requests).toHaveLength(network);
  state.version='1.1.0';state.sha='b'.repeat(40);state.notes='<img src="https://untrusted.example"> Fixes';
  // Simulate the cached startup notification. The update itself uses the real bound installer.
  const catalog=await call('/plugins');
  const installed=catalog.items.find((item:{id:string})=>item.id===state.id);
  Object.assign(installed.github,{status:'available',version:state.version});
  await page.route('**/api/v1/plugins',route=>route.fulfill({json:{success:true,data:catalog}}),{times:1});
  await page.reload();
  await update.waitFor();
  expect(await page.getByRole('button',{name:'更新',exact:true}).count()).toBe(0);
  expect(await reinstall.count()).toBe(0);
  expect(await update.textContent()).toBe('v1.1.0');
  expect(await update.getAttribute('aria-haspopup')).toBe('dialog');
  await update.locator('svg').click();
  await dialog.getByText(state.notes).waitFor();
  expect(await dialog.locator('img').count()).toBe(0);
  await review('1.0.0');
  await shot('upgrade');
  await dialog.getByRole('button',{name:'确认升级'}).click();
  await page.getByText('1.1.0',{exact:true}).waitFor();
  expect(await current()).toMatchObject({source:'github',version:'1.1.0'});
  expect(await update.count()).toBe(0);
  expect(await reinstall.count()).toBe(0);
  state.notes='修正设置页的说明。';
  await install.click();
  await address.fill(url);
  await dialog.getByRole('button',{name:'下一步'}).click();
  await dialog.getByText(state.notes).waitFor();
  await review('1.1.0');
  await shot('reinstall');
  await confirmOverwrite();
  state.version='1.0.0';state.sha='c'.repeat(40);
  await install.click();
  await address.fill(url);
  await dialog.getByRole('button',{name:'下一步'}).click();
  await dialog.getByText('确认降级').waitFor();
  await review('1.1.0');
  await shot('downgrade');
  await dialog.getByRole('button',{name:'确认降级'}).click();
  await dialog.waitFor({state:'detached'});
  expect(await current()).toMatchObject({source:'github',version:'1.0.0'});
  await install.click();
  await dialog.getByRole('button',{name:'本地 ZIP'}).click();
  const {id,name,specVersion}=state.manifest();
  const upload=async(version:string)=>{
    const buffer=await pack({id,name,specVersion,version,runtime:manifest.runtime});
    await dialog.locator('input[type=file]').setInputFiles({name:'memory.zip',mimeType:'application/zip',buffer});
    await dialog.getByRole('button',{name:'下一步'}).click();
  };
  await upload('0.9.0-beta.1');
  await dialog.getByText('即将降级，旧版本可能无法读取新版数据。').waitFor();
  await dialog.getByText('安装来源将改变，请核对新来源及作者。').waitFor();
  expect(await dialog.locator('dt').allTextContents()).toEqual(['当前版本','版本','能力']);
  await checkReview(dialog,'local','0.9.0-beta.1','1.0.0');
  expect(await dialog.getByText('memory.zip').count()).toBe(0);
  expect(await dialog.getByText(/SillyRealms\/VN/).count()).toBe(0);
  expect(await dialog.locator('[data-source=github]').count()).toBe(0);
  expect(await dialog.locator('dd [data-kind]').allTextContents()).toEqual(['模板变量','上下文','工具','Hook']);
  expect(await dialog.getByText(/新增能力|移除的能力|设置页|note|Stop/).count()).toBe(0);
  await shot('replace');
  await dialog.getByRole('button',{name:'确认换源覆盖'}).click();
  await page.locator('header h2 + [data-source=local]').waitFor();
  expect(await page.getByRole('button',{name:'选择新版 ZIP'}).count()).toBe(0);
  expect(await current()).toMatchObject({source:'local',version:'0.9.0-beta.1'});
  expect(await reinstall.count()).toBe(0);
  await install.click();
  await dialog.getByRole('button',{name:'本地 ZIP'}).click();
  await upload('0.9.0-beta.1');
  await checkReview(dialog,'local','0.9.0-beta.1','0.9.0-beta.1');
  await confirmOverwrite();
  await install.click();
  await dialog.getByRole('button',{name:'本地 ZIP'}).click();
  await upload('1.2.0');
  await checkReview(dialog,'local','1.2.0','0.9.0-beta.1');
  await dialog.getByRole('button',{name:'确认升级'}).click();
  await page.getByText('1.2.0',{exact:true}).waitFor();
  expect(await current()).toMatchObject({source:'local',version:'1.2.0'});
  expect(errors).toEqual([]);
},30000);

it('keeps the general risk notice without an extra cost line for completion hooks',async()=>{
  const {page,webOrigin}=await browser([]);
  await page.goto(webOrigin+'/#/plugins');
  await page.getByRole('button',{name:'安装插件',exact:true}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByRole('button',{name:'本地 ZIP'}).click();
  const buffer=await completedPack('demo/events','');
  await dialog.locator('input[type=file]').setInputFiles({name:'events.zip',mimeType:'application/zip',buffer});
  await dialog.getByRole('button',{name:'下一步'}).click();
  await dialog.getByText('安装风险',{exact:true}).waitFor();
  expect(await dialog.locator('dt').allTextContents()).toEqual(['版本','能力']);
  expect(await dialog.locator('dd [data-kind]').allTextContents()).toEqual(['Hook']);
  expect(await dialog.locator('section p').allTextContents().then(rows=>rows.map(row=>row.trim()))).toEqual([
    '仅安装可信插件。插件可执行代码、读写会话并调用付费模型。','安装后，所有预设默认启用此插件。',
  ]);
},20000);

it('shows only a header action for a compatible upgrade and waits for the user before fetching details',async()=>{
  const {page,webOrigin,errors,requests}=await browser([],true,resolve('distribution/dist'));
  const row={id:'demo/memory',name:'Memory',source:'github',enabled:true,version:'1.2.0',
    github:{repository:'demo/memory',commit:'a'.repeat(40),version:'1.3.0',checkedAt:Date.now(),status:'available'}};
  await page.route('**/api/v1/plugins/updates',route=>route.fulfill({contentType:'text/event-stream',
    body:'event: updates\ndata: {"count":1}\n\n'}));
  await page.route('**/api/v1/plugins',route=>route.fulfill({json:{success:true,data:{items:[row]}}}));
  await page.goto(webOrigin+'/#/plugins');
  const badge=page.locator('header h2 + [data-source=github] + button');
  await badge.waitFor();
  expect(await badge.getAttribute('aria-label')).toBe('更新到 v1.3.0');
  expect(await page.getByText('v1.3.0',{exact:true}).count()).toBe(1);
  expect(await page.locator('[data-plugin-list]').innerText()).not.toContain('v1.3.0');
  expect(await page.getByLabel('1 个插件可更新').count()).toBe(0);
  expect(await page.locator('dt').allTextContents()).toEqual(['发布者','版本','GitHub 仓库','启用插件']);
  expect(await page.getByRole('dialog').count()).toBe(0);
  if(process.env.SR_INSTALL_SHOTS)await page.screenshot({animations:'disabled',path:process.env.SR_INSTALL_SHOTS+'/update.png'});
  for(const status of ['current','incompatible','anomaly']){
    row.github.status=status;
    await page.reload();
    await page.getByRole('button',{name:'卸载插件'}).waitFor();
    expect(await badge.count()).toBe(0);
    expect(await page.getByText(/上次检查|正式发行|更新说明|已是最新/).count()).toBe(0);
  }
  expect(requests.filter(r=>r.path.startsWith('/plugins/'+row.id+'/'))).toEqual([]);
  expect(errors).toEqual([]);
},30000);

it.each([
  {locale:'en',width:390,theme:'neutral-gray',install:'Install plugin',zip:'Local ZIP',next:'Next'},
  {locale:'ja',width:340,theme:'warm-white',install:'プラグインをインストール',zip:'ローカル ZIP',next:'次へ'},
])('keeps the version action and installer usable at $width px in $locale',async({locale,width,theme,install,zip,next})=>{
  const {page,webOrigin,call,requests,errors}=await browser([],true,resolve('distribution/dist'));
  await call('/app-settings','PATCH',{locale});
  await page.setViewportSize({width,height:800});
  await page.addInitScript(id=>localStorage.setItem('sr:appearance',JSON.stringify({id})),theme);
  const id='owner/'+('a'.repeat(85));
  const plugin={id,name:'Memory'.repeat(32),source:'github',enabled:false,version:'1.2.0',
    github:{repository:id,commit:'a'.repeat(40),version:'1.3.0',checkedAt:Date.now(),status:'available'}};
  await page.route('**/api/v1/plugins',route=>route.fulfill({json:{success:true,data:{items:[plugin]}}}));
  await page.goto(webOrigin+'/#/plugins');
  await page.locator('[data-plugin-list] a').click();
  const badge=page.locator('header [data-source=github] + button');
  await badge.waitFor();
  expect(await badge.textContent()).toBe('v1.3.0');
  expect(await badge.evaluate(el=>{
    const rect=el.getBoundingClientRect();
    const center=rect.x+rect.width/2;
    return rect.height>=24&&el.scrollWidth<=el.clientWidth&&
      [-18,18].every(dy=>el.contains(el.ownerDocument.elementFromPoint(center,rect.y+rect.height/2+dy)));
  })).toBe(true);
  expect(await page.locator('header:has(h2)').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  if(process.env.SR_INSTALL_SHOTS)await page.screenshot({animations:'disabled',path:process.env.SR_INSTALL_SHOTS+'/update-'+locale+'.png'});
  expect(await page.locator('main').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  await page.getByRole('button',{name:install,exact:true}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByRole('button',{name:zip}).click();
  await expect.poll(()=>dialog.evaluate(el=>el.ownerDocument.defaultView!.getComputedStyle(el).opacity)).toBe('1');
  expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  if(process.env.SR_INSTALL_SHOTS)await page.screenshot({animations:'disabled',path:process.env.SR_INSTALL_SHOTS+'/zip-'+locale+'.png'});
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'detached'});
  expect(requests.some(r=>r.path.includes('inspect')||r.path.includes('check-update'))).toBe(false);
  await page.getByRole('button',{name:install,exact:true}).click();
  await dialog.getByRole('button',{name:zip}).click();
  const buffer=await pack({...manifest,name:plugin.name});
  await dialog.locator('input[type=file]').setInputFiles({name:'release.zip',mimeType:'application/zip',buffer});
  await dialog.getByRole('button',{name:next,exact:true}).click();
  await checkReview(dialog,'local',manifest.version);
  expect(await dialog.getByTitle(plugin.name).evaluate(el=>el.scrollWidth>el.clientWidth)).toBe(true);
  expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  if(process.env.SR_INSTALL_SHOTS)await page.screenshot({animations:'disabled',path:process.env.SR_INSTALL_SHOTS+'/review-'+locale+'.png'});
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'detached'});
  expect(errors).toEqual([]);
},30000);

it('keeps removal available for a GitHub installation without a valid repository binding',async()=>{
  const {page,webOrigin,errors,requests}=await browser([],true,resolve('distribution/dist'));
  const plugin={id:'demo/legacy',source:'github',version:'1.0.0',enabled:true,installationRevision:'6ad10714-8454-4e7a-8009-c64e90a4ec26',
    error:'GITHUB_PLUGIN_ID_MISMATCH',instanceId:null,manifest:null};
  await page.route('**/api/v1/plugins',route=>route.fulfill({json:{success:true,data:{items:[plugin]}}}));
  await page.goto(webOrigin+'/#/plugins/'+plugin.id);
  await page.getByRole('alert').filter({hasText:'插件 ID 必须与 GitHub 仓库全名的小写形式一致。'}).waitFor();
  expect(await page.getByRole('button',{name:/重新安装|选择新版 ZIP|重试/}).count()).toBe(0);
  expect(await page.getByRole('switch').count()).toBe(0);
  if(process.env.SR_INSTALL_SHOTS)await page.screenshot({animations:'disabled',path:process.env.SR_INSTALL_SHOTS+'/legacy.png'});
  await page.getByRole('button',{name:'卸载插件',exact:true}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByText('卸载插件「demo/legacy」？').waitFor();
  await dialog.getByRole('button',{name:'取消'}).click();
  await dialog.waitFor({state:'detached'});
  expect(requests.some(r=>r.path.startsWith('/plugins/'+plugin.id+'/'))).toBe(false);
  expect(errors).toEqual([]);
},30000);
