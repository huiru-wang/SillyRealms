import {demo} from '../fixtures/extensions/skill-demo.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createRequire} from 'node:module';
import {_electron} from 'playwright';
import {webOrigin,stageOrigin} from '@sillyrealms/contracts/native';

test('desktop starts without project data, mounts the stage and releases both ports',{timeout:75000},async t=>{
  const data=await realpath(await mkdtemp(join(tmpdir(),"sr-electron-")));
  t.after(()=>rm(data,{recursive:true,force:true}));
  const packaged=process.env.SR_TEST_DESKTOP;
  const electron=packaged??createRequire(resolve('apps/desktop/package.json'))('electron');
  const app=await _electron.launch({executablePath:electron,cwd:data,timeout:20000,
    args:['--user-data-dir='+data,...packaged?[]:[resolve('apps/desktop/dist/app')]]});
  try{
    assert.equal(await app.evaluate(({app})=>app.getName()),'SillyRealms');
    assert.equal(await app.evaluate(({app})=>app.getPath('userData')),data);
    const page=await app.firstWindow({timeout:20000});
    page.setDefaultTimeout(12000);
    await page.locator('.sr-world-card').filter({hasText:'小饭馆'}).click();
    await page.locator('[data-world-section=openings]').click();
    await page.locator('[data-action=create-session]').click();
    await page.getByRole('dialog').getByText('创建会话',{exact:true}).last().click();
    const frame=page.frameLocator('iframe');
    await frame.getByLabel('输入消息').fill('明天再来');
    assert.ok(await page.evaluate(()=>!!window.SRDesktopSpeech));
    assert.equal(await frame.locator('body').evaluate(()=>typeof window.SRDesktopSpeech),'undefined');
    assert.equal((await fetch(webOrigin+'/api/v1/deployment')).status,403);
    assert.equal(await page.evaluate(async()=> (await fetch('/api/v1/worlds')).status),200);
    assert.equal(await frame.locator('body').evaluate(async()=> (await fetch('/api/v1/worlds')).status),404);
    const installed=await page.evaluate(async bytes=>{
      const preview=await fetch('/api/v1/plugins/inspect',{method:'POST',headers:{'content-type':'application/zip'},body:new Uint8Array(bytes)});
      if(!preview.ok)throw Error('inspect '+preview.status);
      const {data:{installId}}=await preview.json();
      const response=await fetch('/api/v1/plugins/install',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({installId})});
      if(!response.ok)throw Error('install '+response.status);
      return (await (await fetch('/api/v1/agent-definitions/extensions')).json()).data.providers;
    },Array.from(await demo()));
    assert.deepEqual(installed.find(p=>p.id==='studio/shop').skills.map(s=>s.name),['menu-pricing','receipt']);
    assert.equal(await app.evaluate(({BrowserWindow})=>{
      const web=BrowserWindow.getAllWindows()[0].webContents;
      return web.session.getPermissionCheckHandler?.()??web.getLastWebPreferences().sandbox;
    }),true);
  }finally{await app.close();}
  for(const url of [webOrigin,stageOrigin])await assert.rejects(fetch(url));
});
