// The disposable workspaces need the two distribution worlds and a matching settings plugin.
import {chromium} from 'playwright';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
const [before,after,dir,profiles='desktop-dark,desktop-light,mobile-dark,mobile-light']=process.argv.slice(2);
if(!before||!after||!dir)throw Error('Specify reference origin, current origin and screenshot directory');
let failed=false;
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
async function compare(origin,name,profile){
 const mobile=profile.includes('mobile'),light=profile.includes('light'),old=name==='old';
 const folder=join(dir,profile,name);await mkdir(folder,{recursive:true});
 const page=await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1360,height:860},isMobile:mobile,hasTouch:mobile,locale:'zh-CN'});
 const errors=[],pages={};
 page.setDefaultTimeout(3900);
 page.on('pageerror',e=>errors.push(e.message));
 page.on('response',r=>{if(r.status()>=400)errors.push([r.status(),r.url()]);});
 page.on('console',m=>{if(m.type()==='error'&&!m.text().includes('Failed to load resource'))errors.push(m.text().slice(0,170));});
 await page.addInitScript(({old,id})=>location.protocol==='http:'&&localStorage.setItem(old?'sr.v34.theme':'sr:appearance',JSON.stringify(old?id:{id})),{old,id:light?'warm-white':'neutral-gray'});
 async function shot(key,delay=360){
   await page.waitForTimeout(delay);
   const text=(await page.locator('body').innerText()).replaceAll('\n',' ');
   pages[key]=[text,await page.evaluate(()=>document.documentElement.dataset.theme),await Promise.all(page.frames().slice(1).map(f=>f.locator('body').innerText({timeout:1000}).catch(()=>'')))];
   console.log(profile,name,key,text.slice(-56),pages[key][1],pages[key][2].map(t=>t.slice(0,24)));
   await page.screenshot({path:join(folder,key+'.png'),animations:'disabled',caret:'hide'});
 }
 async function go(key){await page.goto('about:blank');await page.goto(origin+(old?'/':'/#/')+key);await page.locator('.sr-world-card,main h1').first().waitFor({timeout:1800}).catch(()=>{});}
 async function test(task){try{await task();}catch(e){console.log('FAILED',name,profile,e.message.slice(0,180));errors.push(e.message.slice(0,200));}}
 async function click(selector){await page.locator(selector).first().click();}
 await test(async()=>{
   await go('worlds');await shot('library');
   if(old)await page.getByRole('button',{name:'管理',exact:true}).click();
   else await page.locator('[data-library-tag] button').first().press('F2');
   await shot('tags');
   await go('worlds');
   await page.locator('.sr-world-card').filter({hasText:'小饭馆'}).click();
   await page.locator('[data-world-content]').waitFor();
   await page.frameLocator('iframe').first().locator('.inn-intro').waitFor();
   await page.getByLabel('世界卡更多操作').click();await shot('world-menu');
   await page.getByRole('menu').getByText('编辑名称与标签').click();await shot('world-edit');
   await page.keyboard.press('Escape');await page.waitForTimeout(340);
   for(const [label,key] of [['版本','versions'],['删除世界卡','world-delete']]){
     await page.getByLabel('世界卡更多操作').click();await page.getByRole('menu').getByText(label,{exact:true}).click();
     await page.getByRole('dialog').waitFor();await shot(key);await page.keyboard.press('Escape');await page.waitForTimeout(340);
   }
   for(const tab of ['overview','characters','lore','state','configuration','openings']){
     await click('[data-world-section="'+tab+'"]');await shot(tab,tab==='overview'?1300:520);
     if(tab==='lore'){await click('[data-lore-entry] button');await shot('lore-item');}
   }
   await click('[data-action="create-session"]');await shot('create');
   if(!old){await page.getByRole('dialog').getByRole('textbox',{name:'会话标题'}).focus();await shot('create-title');}
   if(process.env.CREATE==='yes'){
     await click('[role=dialog] button[data-variant=primary]');await page.locator('[data-session-detail]').waitFor();
     await shot('session',2000);
     const stage=page.frameLocator('iframe');
     if(mobile)await stage.getByRole('button',{name:old?'开篇小记':'展开右侧栏',exact:true}).click();
     await stage.getByRole('button',{name:'角色',exact:true}).first().click();await shot('sidebar-characters');
     await stage.getByRole('button',{name:'堂口',exact:true}).first().click();
     if(mobile)await stage.locator(old?'.stage-sheet-close':'.world-close:not([hidden])').click();
     await page.getByRole('button',{name:/^预设 ·/}).click();await shot('session-presets');
     await page.keyboard.press('Escape');await page.waitForTimeout(350);

     await page.getByRole('button',{name:old?'会话设置':'会话面板',exact:true}).click();if(!old)await page.locator('#tab-settings').click();await shot('session-settings');
     await page.keyboard.press('Escape');await page.waitForTimeout(360);
     const frame=page.frameLocator('iframe');
     if(old){
       await page.getByRole('button',{name:'主线用量'}).click();await shot('usage');
       await page.keyboard.press('Escape');await page.mouse.move(0,0);await page.waitForTimeout(400);
     }else for(const id of ['usage','status']){
       await frame.getByLabel('命令',{exact:true}).click();
       await frame.getByRole('option',{name:id==='usage'?/^用量/:/^会话状态/}).click();
       await frame.locator('[data-session-info] [aria-busy=false]').waitFor();await shot(id);
       await page.keyboard.press('Escape');await frame.locator('[data-session-info]').waitFor({state:'detached'});
     }
     await frame.getByLabel('收起输入框').click();await shot('collapsed');
     await frame.getByLabel('展开输入框').click();
     await frame.getByLabel('命令',{exact:true}).click();await shot('commands');
   }
 });
 await test(async()=>{
   await go('worlds');await page.locator('.sr-world-card').filter({hasText:'教妹妹开车'}).click();
   await page.locator('[data-world-content]').waitFor();
   await page.frameLocator('iframe').first().locator('.lesson-cover').waitFor();await shot('driving',1600);
 });
 for(const key of ['models','presets','plugins','settings'])await test(async()=>{
   await go(key);await shot(key);
   if(key==='models'){await click('main button[data-variant=primary]');await shot('add-model');await page.getByLabel('服务商',{exact:true}).first().click();await shot('provider-list');}
   if(key==='plugins'){
     if(!old){
       const {data}=await (await page.request.get(origin+'/api/v1/plugins')).json();
       const plugin=data.items.find(item=>item.enabled&&!item.error&&item.manifest?.settings);
       if(!plugin)throw Error('Install the reference settings plugin before comparing pages');
       await click('[data-plugin-list] a[href="#/plugins/'+plugin.id+'"]');
     }else if(mobile)await click('[data-plugin-list] a');
     await page.getByText('插件设置',{exact:true}).first().click();await shot('plugin-setting',1550);
   }
   if(key==='presets'){
     if(mobile)await page.getByText('标准叙事',{exact:true}).first().click();
     await page.getByLabel('更多操作',{exact:true}).click();await shot('preset-menu');
     await page.keyboard.press('Escape');await page.waitForTimeout(300);
     await click('[data-row] button[aria-haspopup=menu]');await shot('instruction-menu');
     await page.keyboard.press('Escape');await page.waitForTimeout(300);

     await page.getByText('main',{exact:true}).first().click();await shot('instruction',610);
     if(!old){
       await page.keyboard.press('Escape');await page.waitForTimeout(400);
       await click('h3 button[aria-expanded]');await shot('capabilities');
       await click('[data-provider="sillyrealms/world"] button[aria-expanded][aria-label="世界引擎"]');await shot('capability-plugins');
       await page.getByRole('button',{name:'查看模板变量的说明'}).first().click();await shot('capability-selection');
       await click('[data-provider="sillyrealms/world"] button[aria-expanded][aria-label="世界引擎"]');await shot('capability-summary');
     }
   }
   if(key==='settings'){await click('#settings-theme');await shot('theme');await page.keyboard.press('Escape');await page.waitForTimeout(300);
     if(mobile){await page.getByLabel('打开导航').first().click();await shot('drawer');}
   }
 });
 if(!old)await test(async()=>{
   await go('worlds');
   await page.getByRole('button',{name:'搜索世界'}).click();
   await page.getByRole('searchbox').fill('小饭馆');await shot('world-search');
   const sidebar=page.locator('#sr-sidebar');
   if(await sidebar.getAttribute('inert')!==null)await page.getByLabel('打开导航').first().click();
   const group=sidebar.getByRole('button',{name:/小饭馆/});
   if(await group.getAttribute('aria-expanded')!=='true')await group.click();
   const row=sidebar.locator('.sr-session-row').first();
   for(const [label,key] of [['重命名','rename-save'],['删除','delete-save']]){
     if(!mobile)await row.hover();
     await row.locator('button[aria-haspopup=menu]').click();
     await page.getByRole('menu').getByText(label,{exact:true}).click();await shot(key);
     await page.keyboard.press('Escape');await page.waitForTimeout(330);
   }
 });
 if(errors.length)failed=true;
 console.log('ERRORS',profile,name,JSON.stringify(errors).slice(0,530));await writeFile(join(folder,'report.json'),JSON.stringify({errors,pages},null,2));await page.close();
}
try{
 for(const profile of profiles.split(','))await Promise.all([compare(before,'old',profile),compare(after,'new',profile)]);
}finally{await browser.close();}

if(failed)process.exitCode=1;
