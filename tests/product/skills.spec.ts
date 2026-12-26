import {it,expect} from 'vitest';
import {browser} from '../fixtures/browser.js';
import {demo} from '../fixtures/extensions/skill-demo.mjs';

it('confirms a bundled preset once, edits in place and shows every skill including disabled selections',async()=>{
  const {page,call,requests,webOrigin,errors}=await browser([]);
  await page.goto(webOrigin+'/?page=plugins');
  const file={name:'shop.zip',mimeType:'application/zip',buffer:await demo()};
  async function upload(){
    await page.getByRole('button',{name:'安装插件',exact:true}).click();
    await dialog.getByRole('button',{name:'本地 ZIP'}).click();
    await dialog.locator('input[type=file]').setInputFiles(file);
    await dialog.getByRole('button',{name:'下一步'}).click();
  }
  const dialog=page.getByRole('dialog');
  await upload();
  await dialog.getByText('安装或更新预设').waitFor();
  await dialog.getByText('取消',{exact:true}).click();
  expect((await call('/plugins')).items).toMatchObject([{id:'sillyrealms/world'}]);
  await upload();
  await dialog.getByRole('button',{name:'确认安装',exact:true}).click();
  const id='plugin:studio/shop#story',path='/agent-definitions/items/'+encodeURIComponent(id);
  await expect.poll(async()=>(await call('/plugins')).items.length).toBe(2);
  expect(requests.filter(r=>r.path==='/plugins/inspect')).toHaveLength(2);
  expect(requests.filter(r=>r.path==='/plugins/install')).toHaveLength(1);
  expect(requests.filter(r=>r.path.includes('/agent-definitions/items/'))).toHaveLength(0);
  await page.goto(webOrigin+'/?page=presets&id='+encodeURIComponent(id));
  async function expand(){
    await page.locator('h3 button[aria-expanded]').click();
    await page.locator('[data-provider="studio/shop"]').getByRole('button',{name:'Skill Demo',exact:true}).click();
  }
  await expand();
  const builtin=page.locator('[data-provider="sillyrealms/world"]');
  expect(await builtin.getByRole('switch').isEnabled()).toBe(true);
  const price=page.getByLabel('studio/shop Skill menu-pricing');
  await price.uncheck();
  await page.getByLabel('studio/shop Skill receipt').uncheck();
  await page.getByText('仅显式调用').waitFor();
  await page.getByText('保存',{exact:true}).click();
  await expect.poll(async()=>(await call(path)).definition.plugins['studio/shop']).toEqual({disabledSkills:['menu-pricing','receipt']});
  expect((await call(path)).requiredProviders).toEqual(['sillyrealms/world','studio/shop']);
  await page.reload();
  await expand();
  await price.waitFor();
  expect(await price.isChecked()).toBe(false);
  expect(await page.locator('[data-provider="studio/shop"]').getByRole('checkbox').count()).toBe(2);
  expect(await page.getByText(/read_skill|run_skill_script|sr\.skills/).count()).toBe(0);
  expect((await call(path)).source).toBe('studio/shop');
  expect(errors).toEqual([]);
},40000);
