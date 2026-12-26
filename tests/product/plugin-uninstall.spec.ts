import {resolve} from 'node:path';
import type {Locator} from 'playwright';
import {expect,it} from 'vitest';
import {browser} from '../fixtures/browser.js';
import {installZip,manifest,pack} from '../fixtures/plugins/index.js';

async function checkAlignment(box:Locator){
  const offsets=await box.evaluate(input=>{
    const target=(attr:string)=>input.ownerDocument.getElementById(input.getAttribute(attr)!)!;
    const label=target('aria-labelledby'),hint=target('aria-describedby').getBoundingClientRect();
    const text=label.getBoundingClientRect(),control=input.getBoundingClientRect();
    const line=Number.parseFloat(input.ownerDocument.defaultView!.getComputedStyle(label).lineHeight);
    return {indent:Math.abs(text.left-hint.left),center:Math.abs(control.top+control.height/2-text.top-line/2)};
  });
  expect(offsets.indent).toBeLessThan(1);
  expect(offsets.center).toBeLessThan(1);
}

it('confirms removal, warns before reusing data, and refuses to act on a replaced installation',async()=>{
  const {page,call,webOrigin,requests,errors}=await browser([],true,resolve('distribution/dist'));
  await page.setViewportSize({width:1280,height:850});
  const zip=await pack();
  const path='/plugins/'+manifest.id;
  const key={scope:'settings',scopeId:'',key:'theme'};
  await installZip(call,zip);
  await call(path+'/data/set','POST',{...key,value:'private theme'});
  await page.goto(webOrigin+'/#/plugins/sillyrealms/world');
  const open=page.getByRole('button',{name:'卸载插件',exact:true});
  const dialog=page.getByRole('dialog');
  const confirm=dialog.getByRole('button',{name:'确认卸载'});
  const checkbox=dialog.getByRole('checkbox',{name:'同时删除插件设置及私有数据'});
  const entry=page.locator('[data-plugin-list]').getByText(manifest.id,{exact:true});
  await entry.waitFor();
  expect(await open.count()).toBe(0);
  await entry.click();
  await open.click();
  await dialog.getByText('卸载插件「Demo」？').waitFor();
  expect(await checkbox.isChecked()).toBe(false);
  await checkbox.check();
  await dialog.getByText('删除的数据无法恢复。').waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'detached'});
  expect(requests.filter(r=>r.path===path+'/uninstall')).toHaveLength(0);
  await open.click();
  expect(await checkbox.isChecked()).toBe(false);
  await installZip(call,zip);
  await confirm.click();
  await dialog.getByRole('alert').getByText('此插件已被替换，请重新查看后再卸载。').waitFor();
  await dialog.getByRole('button',{name:'取消'}).click();
  expect(await call(path+'/data/get','POST',key)).toMatchObject({value:'private theme'});
  await open.click();
  await expect.poll(()=>dialog.evaluate(el=>el.ownerDocument.defaultView!.getComputedStyle(el).opacity)).toBe('1');
  await checkAlignment(checkbox);
  if(process.env.SR_UNINSTALL_SHOTS)await page.screenshot({animations:'disabled',path:process.env.SR_UNINSTALL_SHOTS+'/uninstall.png'});
  await confirm.click();
  await dialog.waitFor({state:'detached'});
  await entry.waitFor({state:'detached'});
  expect(page.url()).toBe(webOrigin+'/#/plugins');
  await page.getByRole('button',{name:'安装插件',exact:true}).click();
  await dialog.getByRole('button',{name:'本地 ZIP'}).click();
  await dialog.locator('input[type=file]').setInputFiles({name:'demo.zip',mimeType:'application/zip',buffer:await pack({...manifest,version:'2.1.0'})});
  await dialog.getByRole('button',{name:'下一步'}).click();
  await dialog.getByText('此插件可访问同 ID 插件留下的设置和私有数据。').waitFor();
  await dialog.getByText(/仅安装可信插件.*读写会话.*付费模型/).waitFor();
  expect(await dialog.getByText('private theme').count()).toBe(0);
  if(process.env.SR_UNINSTALL_SHOTS)await page.screenshot({animations:'disabled',path:process.env.SR_UNINSTALL_SHOTS+'/retained.png'});
  for(const width of [1280,375]){
    await page.setViewportSize({width,height:850});
    const offsets=await dialog.locator('dt').evaluateAll(labels=>labels.map(label=>
      Math.abs(label.getBoundingClientRect().top-label.nextElementSibling!.getBoundingClientRect().top)));
    expect(await dialog.locator('dt').allTextContents()).toEqual(['版本','能力','安装或更新预设']);
    expect(await dialog.locator('dd').first().textContent()).toBe('v2.1.0');
    expect(await dialog.innerText()).not.toContain('v'+manifest.version);
    expect(await dialog.locator('strong + [data-source=local]').count()).toBe(1);
    expect(await dialog.locator('dd [data-kind]').evaluateAll(tags=>tags.map(tag=>tag.getAttribute('data-kind'))))
      .toEqual(['variables','context','tool','hook','component','preset','settings']);
    expect(Math.max(...offsets)).toBeLessThan(1);
    expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
    if(width===375&&process.env.SR_UNINSTALL_SHOTS)await page.screenshot({animations:'disabled',path:process.env.SR_UNINSTALL_SHOTS+'/retained-mobile.png'});
  }
  await dialog.getByRole('button',{name:'确认安装'}).click();
  await open.waitFor();
  expect(await call(path+'/data/get','POST',key)).toMatchObject({value:'private theme'});
  expect(errors).toEqual([]);
},30000);

it.each([
  {locale:'en',width:390,theme:'neutral-gray',button:'Uninstall plugin',confirm:'Uninstall',warning:'Deleted data cannot be recovered.'},
  {locale:'ja',width:340,theme:'warm-white',button:'プラグインをアンインストール',confirm:'アンインストール',warning:'削除したデータは復元できません。'},
])('deletes private data from a disabled plugin only after opt-in at $width px',async({locale,width,theme,button,confirm,warning})=>{
  const {page,call,webOrigin,errors}=await browser([],true,resolve('distribution/dist'));
  const zip=await pack({...manifest,name:'Memory'.repeat(15)});
  const path='/plugins/'+manifest.id;
  await installZip(call,zip);
  await call(path+'/data/set','POST',{scope:'settings',scopeId:'',key:'a',value:true});
  await call(path+'/enabled','PATCH',{enabled:false});
  await call('/app-settings','PATCH',{locale});
  await page.setViewportSize({width,height:800});
  await page.addInitScript(id=>localStorage.setItem('sr:appearance',JSON.stringify({id})),theme);
  await page.goto(webOrigin+'/#'+path);
  await page.getByRole('button',{name:button,exact:true}).click();
  const dialog=page.getByRole('dialog');
  const box=dialog.getByRole('checkbox');
  await box.focus();
  await page.keyboard.press('Space');
  await dialog.getByText(warning).waitFor();
  await expect.poll(()=>dialog.evaluate(el=>el.ownerDocument.defaultView!.getComputedStyle(el).opacity)).toBe('1');
  await checkAlignment(box);
  expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  if(process.env.SR_UNINSTALL_SHOTS)await page.screenshot({animations:'disabled',path:process.env.SR_UNINSTALL_SHOTS+'/uninstall-'+locale+'.png'});
  await dialog.getByRole('button',{name:confirm,exact:true}).click();
  await dialog.waitFor({state:'detached'});
  await page.locator('[data-plugin-list]').waitFor();
  const preview=await call('/plugins/inspect','POST',zip);
  expect(preview).toMatchObject({operation:'install',retainedData:false});
  expect(errors).toEqual([]);
},30000);
