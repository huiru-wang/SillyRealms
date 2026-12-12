// Run with: pnpm --filter @sillyrealms/desktop exec electron scripts/probe-composer.mjs
import {app, BrowserWindow, nativeImage} from 'electron';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const web=fileURLToPath(new URL('../../web/',import.meta.url));
const dir=mkdtempSync(join(tmpdir(),'sr-composer-probe-'));
app.setPath('userData',join(dir,'profile'));
app.whenReady().then(run).catch(error=>{console.error(error);app.exit(1);});

async function run(){
  let win, exitCode=0;
  try {
    await build({stdin:{resolveDir:web,loader:'tsx',contents:`
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {PlatformComposer} from './src/frame/PlatformComposer';
      import {CommandDirectory} from '../../packages/sr-sdk/src/stage/commands';
      import {SessionRuntime} from '../../packages/sr-sdk/src/stage/runtime';
      import {ErrorReporterContext} from '../../packages/sr-sdk/src/error-notification';
      import './src/i18n/instance';
      import './src/styles/tokens.css';
      import './src/frame.css';
      const commands=new CommandDirectory();
      window.addWorldCommand=()=>commands.register({kind:'world',id:'客栈'},
        {id:'choice',title:'行动建议',description:'查看建议',disabledReason:'场景未开始',execute(){}},()=>({}));
      commands.register({kind:'plugin',id:'sillyrealms/action-suggestions'},
        {id:'suggest',title:'行动建议',color:'#0F766E',usage:'输入额外要求（可选）',execute(){}},()=>({}));
      const runtime=new SessionRuntime(async()=>({items:[],hasMore:false,nextCursor:null,activeRunId:null,tipEntryId:null}));
      runtime.connection(true);
      createRoot(document.querySelector('#root')).render(<ErrorReporterContext.Provider value={console.error}>
        <PlatformComposer runtime={runtime} commands={commands} channel={new MessageChannel().port1}/>
      </ErrorReporterContext.Provider>);`},outfile:join(dir,'probe.js'),bundle:true,jsx:'automatic',
      define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'},loader:{'.module.css':'local-css'}});
    const theme=await readFile(new URL('../../../data/initial/interface-themes/neutral-gray/theme.css',import.meta.url),'utf8');
    await writeFile(join(dir,'index.html'),`<!doctype html><html class="theme-dark" lang="zh-CN"><meta charset=utf-8>
      <link rel="stylesheet" href="probe.css"><style>${theme}
      body{background:var(--canvas)}.sr-composer{background:var(--surface);pointer-events:auto}
      .cm-editor .cm-cursor{border-left-color:#f0f!important}
      .cm-editor .cm-cursorLayer{animation:none!important}
      </style><div id="root"></div><script src="probe.js"></script></html>`);
    win=new BrowserWindow({show:false,width:900,height:500,webPreferences:{offscreen:true,backgroundThrottling:false}});
    const wc=win.webContents;
    wc.on('console-message',event=>{if (event.level==='error') console.error(event.message);});
    await win.loadURL('about:blank');
    wc.debugger.attach('1.3');
    const bounded = (promise,label) => {
      let timer;
      const limit=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Timed out: '+label)),6000);});
      return Promise.race([promise,limit]).finally(()=>clearTimeout(timer));
    };
    const cdp=(method,params={})=>bounded(wc.debugger.sendCommand(method,params),method);
    const js=code=>bounded(wc.executeJavaScript(code),code);
    const key=async(key,code,text)=>{
      await cdp('Input.dispatchKeyEvent',{type:'keyDown',key,windowsVirtualKeyCode:code,text});
      await cdp('Input.dispatchKeyEvent',{type:'keyUp',key,windowsVirtualKeyCode:code});
    };
    const insert=text=>cdp('Input.insertText',{text});
    const frame=()=>js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
    const capture=async(name)=>{
      const {data}=await cdp('Page.captureScreenshot');
      const png=Buffer.from(data,'base64');
      if(process.env.SR_COMPOSER_SCREENSHOTS) await writeFile(join(process.env.SR_COMPOSER_SCREENSHOTS,name+'.png'),png);
      return nativeImage.createFromBuffer(png);
    };
    for(const width of [900,375]){
      await cdp('Emulation.setDeviceMetricsOverride',{width,height:500,deviceScaleFactor:1,mobile:false});
      const motion=width===375?'reduce':'no-preference';
      await cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:motion}]});
      await win.loadFile(join(dir,'index.html'));
      await js(`new Promise(resolve=>{function ready(){const input=document.querySelector('[role=combobox]');if(input){input.focus();resolve(true)}else requestAnimationFrame(ready)}ready()})`);
      await insert('/');
      await frame();
      assert.equal(await js("document.querySelectorAll('[role=option]').length"),1);
      assert.equal(await js("document.querySelector('[role=listbox] strong')===null"),true);
      assert.equal(await js("getComputedStyle(document.querySelector('[role=listbox]')).animationName==='none'"),motion==='reduce');
      assert.equal(await js("getComputedStyle(document.querySelector('[role=option]')).transitionDuration==='0s'"),motion==='reduce');
      await js("Promise.all(document.querySelector('[role=listbox]').getAnimations().map(a=>a.finished)).then(()=>true)");
      await capture('menu-'+width);
      await key('Enter',13,'\r');
      const geometry=()=>js(`(()=>{
        const input=document.querySelector('[role=combobox]');
        const chip=document.getElementById(input.getAttribute('aria-describedby'));
        const line=input.querySelector('.cm-line').getBoundingClientRect();
        return {left:line.left,after:chip && chip.parentElement.getBoundingClientRect().right,
          top:line.top,lineHeight:parseFloat(getComputedStyle(input).lineHeight),width:innerWidth};
      })()`);
      async function checkCaret(row,afterChip,label){
        await frame();
        const g=await geometry(),img=await capture(label+'-'+width);
        const size=img.getSize(), pixels=img.toBitmap(),scale=size.width/g.width;
        const x=Math.round((afterChip?g.after:g.left)*scale),y=Math.round((g.top+(row+.5)*g.lineHeight)*scale);
        let found=false;
        for(let dx=-1;dx<=1;dx++){
          const i=(y*size.width+x+dx)*4;
          if(pixels[i]>230 && pixels[i+1]<40 && pixels[i+2]>230)found=true;
        }
        assert.ok(found,`${label} at ${width}px: expected painted caret around (${x},${y})`);
      }
      await key('Enter',13,'\r');await checkCaret(1,false,'empty-line');
      await key('Enter',13,'\r');await key('Enter',13,'\r');await checkCaret(3,false,'third-break');
      for(let i=0;i<3;i++)await key('Backspace',8);
      await checkCaret(0,true,'joined-line');
      await insert('\n乙');await key('Home',36);await key('Backspace',8);
      await checkCaret(0,true,'joined-paste');
      await key('ArrowDown',40);
      assert.equal(await js("document.querySelector('[role=listbox]')===null"),true);
      await key('Home',36);await key('Backspace',8);
      assert.equal(await js("document.querySelector('[role=combobox]').innerText.trim()"),'乙');
      await js('window.addWorldCommand(); true');
      await insert('/');
      await frame();
      assert.equal(await js("document.querySelectorAll('[role=listbox] strong').length"),2);
      assert.deepEqual(await js("Array.from(document.querySelectorAll('[role=option]'),el=>el.textContent)"),
        ['行动建议sillyrealms/action-suggestions','行动建议客栈场景未开始']);
      assert.equal(await js("document.querySelectorAll('[role=option][aria-disabled=true]').length"),1);
      await key('Enter',13,'\r');
      await insert('字'.repeat(90));
      await frame();
      const wrapped=await js(`(()=>{
        const line=document.querySelector('.cm-line');
        const tail=line.lastChild;
        const range=document.createRange();
        range.selectNodeContents(tail);
        return Array.from(range.getClientRects(),r=>r.left-line.getBoundingClientRect().left);
      })()`);
      assert.ok(wrapped.length>1 && wrapped.slice(1).every(offset=>Math.abs(offset)<1),
        'wrapped text starts at the line edge');
      console.log(`Passed menu and caret checks at ${width}px`);
    }
  } catch(error) {
    console.error(error);exitCode=1;
  } finally {
    win?.webContents.debugger.detach();
    await rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100});
    app.exit(exitCode);
  }
}
