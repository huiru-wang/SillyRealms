import {resolve} from 'node:path';
import {expect,it} from 'vitest';
import {browser,shippedCommandCount} from '../fixtures/browser.js';

for (const theme of ['warm-white','neutral-gray']) {
  it('keeps inn readable on desktop and mobile in '+theme,async()=>{
    const {frame,page,call,enter,errors}=await browser([],true,resolve('distribution/dist'));
    await page.addInitScript(id=>localStorage.setItem('sr:appearance',JSON.stringify({id})),theme);

    const {sessionId}=await call('/world-sessions','POST',{worldId:'sr-world-xiaofanguan',openingId:'morning-service',userCharacterId:'keeper'});
    for(const [width,height,expanded] of [[1360,860,true],[390,844,false]] as const){
      await page.setViewportSize({width,height});
      await enter(sessionId);
      const edge=frame.getByRole('button',{name:expanded?'收起右侧栏':'展开右侧栏'});
      await edge.waitFor();
      const ledger=frame.getByText('饭馆账本',{exact:true});
      await ledger.waitFor({state:'attached'});
      expect(await ledger.isVisible()).toBe(expanded);
      expect(await edge.evaluate(el=>{
        const style=el.ownerDocument.defaultView!.getComputedStyle(el);
        return [style.borderWidth,style.backgroundColor,style.boxShadow];
      })).toEqual(['0px','rgba(0, 0, 0, 0)','none']);
      await frame.locator('.sr-story').waitFor();
      const paragraph=frame.locator('.sr-message.assistant p').first();
      await paragraph.waitFor();
      const type=await paragraph.evaluate(el=>{
        const style=el.ownerDocument.defaultView!.getComputedStyle(el);
        return {weight:style.fontWeight,leading:parseFloat(style.lineHeight)/parseFloat(style.fontSize),
          smoothing:style.getPropertyValue('-webkit-font-smoothing')};
      });
      expect(type.weight).toBe('400');
      expect(type.leading).toBeCloseTo(1.75);
      if(process.platform==='darwin')expect(type.smoothing).toBe('antialiased');
      await expect.poll(()=>frame.getByLabel('命令',{exact:true}).getAttribute('data-command-count')).toBe(String(shippedCommandCount));
      expect(await frame.locator('html').getAttribute('data-theme-id')).toBe(theme);
      expect(await frame.locator('body').evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
      if(process.env.SR_STAGE_SHOTS)await page.screenshot({path:resolve(process.env.SR_STAGE_SHOTS,theme+'-'+width+'.png'),animations:'disabled',caret:'hide'});
    }
    expect(errors).toEqual([]);
  },45000);
}
