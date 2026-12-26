import {it,expect} from 'vitest';
import {resolve} from 'node:path';
import type {Locator} from 'playwright';
import {browser} from '../fixtures/browser.js';

const source = '## 出发前\n“**今天**，*去哪里*？”\n> 带上 ~~旧图~~ `指南针` 和 [地图](https://example.com)';
const rendered = ['出发前','“今天，去哪里？”','带上 旧图 指南针 和 地图'];
const lines = (input:Locator)=>input.locator('.cm-line').allTextContents();
async function typography(root:Locator) {
  return root.evaluate(el=>{
    const style=(selector:string)=>el.ownerDocument.defaultView!.getComputedStyle(el.querySelector(selector)!);
    return {
      strong:style('strong').fontWeight,em:style('em').fontStyle,del:style('del').textDecorationLine,
      heading:style('h2').fontWeight,quote:style('blockquote').borderInlineStartColor,
      dialogue:style('[data-md-part="quote-text"]').color,code:style('code').fontFamily,link:style('a').color,
    };
  });
}

for(const narrow of [false,true]){
  it('shares message Markdown styles and sends original source on '+(narrow?'mobile dark':'desktop light'),async()=>{
    const {setup,enter,call,page,frame,errors}=await browser(['ok'],true,resolve('distribution/dist'));
    const {sessionId,runs}=await setup();
    if(narrow)await page.setViewportSize({width:390,height:760});
    await page.addInitScript(id=>localStorage.setItem('sr:appearance',JSON.stringify({id})),narrow?'neutral-gray':'warm-white');
    await enter(sessionId);
    const input=frame.getByLabel('输入消息');
    await frame.locator(narrow?'html[data-theme="dark"]':'html[data-theme="light"]').waitFor();
    await input.fill('第一行');
    await input.press('Enter');
    await page.keyboard.insertText('第二行');
    const heights=()=>input.locator('.cm-line').evaluateAll(rows=>rows.map(el=>el.clientHeight));
    await expect.poll(heights).toEqual([24,24]);
    await input.fill(source);
    await expect.poll(()=>lines(input)).toEqual(rendered);
    const before=await typography(input);
    // Hidden markers must not inherit Markdown image margins on caret buffers.
    expect(await heights()).toEqual([24,24,24]);
    expect(before).toMatchObject({strong:'600',em:'italic',del:'line-through'});
    expect(await input.locator('a').getAttribute('href')).toBeNull();
    if(process.env.SR_MARKDOWN_SHOTS)await page.screenshot({path:process.env.SR_MARKDOWN_SHOTS+'/'+(narrow?'mobile':'desktop')+'.png'});
    await input.locator('strong').click();
    await expect.poll(()=>lines(input)).toEqual([rendered[0],'“**今天**，去哪里？”',rendered[2]]);
    await input.blur();
    await expect.poll(()=>lines(input)).toEqual(rendered);
    await page.reload();
    await expect.poll(()=>lines(input)).toEqual(rendered);
    await input.press('Control+Enter');
    await frame.getByText('Okay').waitFor();
    expect((await call(runs)).items[0].messages[0].content).toBe(source);
    expect(await typography(frame.locator('.sr-message.user .sr-markdown'))).toEqual(before);
    expect(errors).toEqual([]);
  },25000);
}

it('edits raw markers, preserves undo and skips commands, literal HTML, images, tables and code blocks',async()=>{
  const {setup,enter,frame,page,errors}=await browser([],false);
  const {sessionId}=await setup();
  await enter(sessionId);
  const input=frame.getByLabel('输入消息');
  await input.fill('/suggest **原文**');
  expect(await input.locator('strong').count()).toBe(0);
  const literal='![**图片**](https://example.com/x)\n\n<div>**HTML**</div>\n\n| **表格** |\n| --- |\n\n```\n“**代码**”\n```';
  await input.fill(literal);
  await expect.poll(()=>lines(input)).toEqual(literal.split('\n'));
  expect(await input.locator('strong,img,[data-md-part]').count()).toBe(0);
  await input.fill('**你好**');
  await expect.poll(()=>lines(input)).toEqual(['你好']);
  await input.press('ArrowLeft');
  await expect.poll(()=>lines(input)).toEqual(['**你好**']);
  await input.press('ArrowLeft');
  await page.keyboard.insertText('呀');
  await input.press('End');
  await expect.poll(()=>lines(input)).toEqual(['你好呀']);
  await input.press(process.platform==='darwin'?'Meta+z':'Control+z');
  await input.blur();
  await expect.poll(()=>lines(input)).toEqual(['你好']);
  expect(errors).toEqual([]);
},25000);

it('uses the selected user reading CSS and preserves Chinese composition without sending markers early',async()=>{
  const {setup,enter,page,frame,root,options,model,errors}=await browser(['ok'],false);
  const {sessionId}=await setup();
  const form=new FormData();
  form.set('file',new Blob(['.sr-markdown[data-md-role="user"] strong { color: #ae5035; }']),'ink.css');
  const imported=await fetch(root+'/markdown-styles/import',{method:'POST',body:form,headers:{origin:options.webOrigin}});
  expect(imported.status).toBe(201);
  await page.addInitScript(()=>localStorage.setItem('sr:appearance',JSON.stringify({style:'ink'})));
  await enter(sessionId);
  const input=frame.getByLabel('输入消息');
  await input.focus();
  await input.dispatchEvent('compositionstart');
  await page.keyboard.insertText('**遇见春天**');
  await input.press('Control+Enter');
  await input.dispatchEvent('compositionend');
  const color=(target:Locator)=>target.evaluate(el=>el.ownerDocument.defaultView!.getComputedStyle(el).color);
  expect(await color(input.locator('strong'))).toBe('rgb(174, 80, 53)');
  expect(model.requests).toHaveLength(0);
  await input.press('Control+Enter');
  await frame.getByText('Okay').waitFor();
  expect(await color(frame.locator('.sr-message.user strong'))).toBe('rgb(174, 80, 53)');
  expect(errors).toEqual([]);
},25000);
