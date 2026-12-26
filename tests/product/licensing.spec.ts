import {resolve} from 'node:path';
import {expect,it} from 'vitest';
import {browser} from '../fixtures/browser.js';

it.each([
  {locale:'zh-CN',title:'软件许可与第三方声明',width:1280,id:'warm-white'},
  {locale:'en',title:'Software licenses and notices',width:390,id:'neutral-gray'},
  {locale:'ja',title:'ソフトウェアライセンスと表記',width:340,id:'warm-white'},
])('shows the community license and bundled notices on demand in $locale',async({locale,title,width,id})=>{
  const {page,call,webOrigin,errors}=await browser([],true,resolve('distribution/dist'));
  await call('/app-settings','PATCH',{locale});
  await page.setViewportSize({width,height:820});
  await page.addInitScript(theme=>localStorage.setItem('sr:appearance',JSON.stringify({id:theme})),id);
  let requests=0;
  page.on('request',r=>{if(r.url()===webOrigin+'/assets/licenses.txt')requests++;});
  await page.goto(webOrigin+'/#/settings');
  const trigger=page.getByRole('button',{name:title,exact:true});
  await trigger.waitFor();
  expect(requests).toBe(0);
  await trigger.click();
  const dialog=page.getByRole('dialog',{name:title});
  const article=dialog.locator('article');
  await article.waitFor();
  expect(await article.locator('h3').first().textContent()).toContain('SRCL-1.0');
  expect(await article.innerText()).toContain('明确书面授权');
  const text=article.locator('pre');
  expect(await text.isVisible()).toBe(false);
  await article.locator('summary').click();
  await text.waitFor();
  const contents=await text.textContent();
  for(const marker of ['Apache License','packages/contracts','packages/sr-sdk','packages/sr-plugin-sdk','THIRD-PARTY-NOTICES.md','react@']){
    expect(contents).toContain(marker);
  }
  expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  expect(await text.evaluate(el=>el.scrollWidth<=el.clientWidth&&el.scrollHeight>el.clientHeight)).toBe(true);
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  await trigger.click();
  await article.waitFor();
  expect(requests).toBe(1);
  expect(errors).toEqual([]);
});
