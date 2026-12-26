import {resolve} from 'node:path';
import {expect,it} from 'vitest';
import {browser} from '../fixtures/browser.js';

it.each([
  {touch:false,width:1280,theme:'neutral-gray'},
  {touch:true,width:390,theme:'warm-white'},
  {touch:false,width:1024,theme:'cream-wild-pixel-classic'},
])('leaves modal controls alone until keyboard navigation or text entry at $width px',async({touch,width,theme})=>{
  const {page:host,webOrigin}=await browser([],true,resolve('distribution/dist'));
  const page=await host.context().browser()!.newPage({viewport:{width,height:844},hasTouch:touch});
  page.setDefaultTimeout(6000);
  const errors:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(id=>localStorage.setItem('sr:appearance',JSON.stringify({id})),theme);
  await page.goto(webOrigin+'/?page=models');
  const add=page.getByRole('button',{name:'添加模型',exact:true});
  const dialog=page.getByRole('dialog');
  const close=dialog.locator('header button');
  const cancel=dialog.getByRole('button',{name:'取消'});
  const provider=dialog.getByRole('button',{name:'服务商',exact:true});
  const search=dialog.getByRole('combobox',{name:'服务商',exact:true});
  const activate=touch?'tap':'click';
  const shot=async(name:string)=>{
    if(process.env.SR_FOCUS_SHOTS)await page.screenshot({path:process.env.SR_FOCUS_SHOTS+'/'+theme+'-'+name+'.png',animations:'disabled'});
  };
  await add[activate]();
  await dialog.waitFor();
  expect(await page.locator('html').getAttribute('data-theme-id')).toBe(theme);
  await expect.poll(()=>provider.isEnabled()).toBe(true);
  expect(await dialog.locator(':focus').count()).toBe(0);
  expect(await close.evaluate(el=>el.ownerDocument.defaultView!.getComputedStyle(el).outlineStyle)).toBe('none');
  await shot('open');
  await page.keyboard.press('Tab');
  expect(await close.evaluate(el=>el.matches(':focus-visible'))).toBe(true);
  expect(await close.evaluate(el=>el.ownerDocument.defaultView!.getComputedStyle(el).outlineStyle)).not.toBe('none');
  await page.keyboard.press('Shift+Tab');
  expect(await dialog.locator('footer button:focus-visible').count()).toBe(1);
  await page.keyboard.press('Tab');
  expect(await close.evaluate(el=>el.matches(':focus-visible'))).toBe(true);
  await shot('keyboard');
  await provider[activate]();
  await search.waitFor();
  expect(await search.evaluate(el=>el.matches(':focus'))).toBe(false);
  expect(await provider.evaluate(el=>el.matches(':focus-visible'))).toBe(false);
  await shot('select');
  await page.keyboard.press('o');
  await expect.poll(()=>search.inputValue()).toBe('o');
  expect(await search.evaluate(el=>el.matches(':focus'))).toBe(true);
  await page.keyboard.press('Escape');
  await search.waitFor({state:'hidden'});
  expect(await provider.evaluate(el=>el.matches(':focus'))).toBe(false);
  const name=dialog.getByLabel('连接名称');
  await name[activate]();
  expect(await name.evaluate(el=>{
    const style=el.ownerDocument.defaultView!.getComputedStyle(el);
    return [el.matches(':focus'),style.outlineStyle,style.boxShadow];
  })).toEqual([true,'none','none']);
  await cancel[activate]();
  await dialog.waitFor({state:'hidden'});
  expect(await add.evaluate(el=>el.matches(':focus'))).toBe(false);
  await add.press('Enter');
  await dialog.waitFor();
  expect(await dialog.locator(':focus').count()).toBe(0);
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  expect(await add.evaluate(el=>el.matches(':focus'))).toBe(false);
  expect(errors).toEqual([]);
},25000);
