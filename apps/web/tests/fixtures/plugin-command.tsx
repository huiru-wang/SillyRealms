import {EditorView} from '@codemirror/view';
import {undo,redo} from '@codemirror/commands';
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {stageRoot} from '../../src/frame/StageRoot';
import {FrameStartup} from '../../src/frame-startup';
import {applyLocale} from '../../src/i18n/instance';
import {ErrorReporterContext} from '../../../../packages/sr-sdk/src/error-notification';

async function test() {
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  const empty={code:{},errors:{},instances:{},extensions:[],pluginOwners:{}};
  const notices:string[]=[],calls:any[]=[],sends:string[]=[];
  const moduleId = 'test/commands/Panel';
  const plugin = {...empty, code:{[moduleId]:`
    const {useSRCommand} = require('@sillyrealms/sdk');
    exports.default = function Panel() {
      useSRCommand({id:'suggest', title:{default:'测试命令',translations:{en:'Test command'}},
        description:'命令说明',placeholder:{default:'参数',translations:{en:'Optional instructions'}},
        execute:({rawArgs,agent}) => agent.execute({agentId:'suggest',input:rawArgs===''?'default suggestions':rawArgs,options:{maxOutputTokens:64}})});
      return null;
    };`}, instances:{'test/commands':'test-install'}, pluginOwners:{[moduleId]:'test/commands'},
    extensions:[{id:'panel',owner:'test/commands',component:'Panel',module:moduleId,slot:'story.after'}]};
  let next:((signal:AbortSignal)=>Promise<void>)|undefined;
  const page={items:[],hasMore:false,nextCursor:null,activeRunId:null,tipEntryId:null};
  async function command(method:string,data:any,signal?:AbortSignal) {
    if (method==='session.calibrate'||method==='runs.query') return page;
    if (method==='agent.execute') {
      calls.push(data);await next?.(signal!);
      return {text:'done',finishReason:'stop'};
    }
    if (method==='agent.run') { sends.push(data.request.input);return {runId:'new-run'}; }
    throw Error(method);
  }
  const world=`
    const {SR,useSRCommand,useSRSession}=require('@sillyrealms/sdk');
    exports.default=function World(){
      const session=useSRSession();
      useSRCommand({id:'notes',title:'笔记',usage:'旧命令提示',execute:({rawArgs})=>session.setDraft('笔记 '+rawArgs)});
      return React.createElement(SR.WorldStory);
    };`;
  const {port1,port2}=new MessageChannel();
  const stage=stageRoot({main:'World',world:INN,modules:{...empty,code:{World:world}},imports:[],
    rules:[],assetBaseUrl:null,debug:false},true,new FrameStartup(),port1,command,null);
  const root=createRoot(document.querySelector('#root')!);
  await act(async()=>root.render(<ErrorReporterContext.Provider value={s=>notices.push(s)}>{stage.element}</ErrorReporterContext.Provider>));
  const editor=()=>document.querySelector<HTMLElement>('[role=combobox]')!;
  const view=()=>EditorView.findFromDOM(editor())!;
  const chip=()=>document.getElementById(editor().getAttribute('aria-describedby')??'');
  const start=()=>chip()?view().state.doc.line(1).text.indexOf(' ')+1:0;
  const value=()=>view().state.doc.sliceString(start());
  const input=async(text:string)=>act(async()=>{
    const from=start();view().dispatch({changes:{from,to:view().state.doc.length,insert:text},selection:{anchor:from+text.length}});
  });
  const key=async(key:string,options:KeyboardEventInit={})=>act(async()=>{
    editor().dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...options}));
  });
  const submit=()=>key('Enter',{ctrlKey:true});
  const select=(from:number,to=from)=>view().dispatch({selection:{anchor:start()+from,head:start()+to}});
  const click=async(el:HTMLElement)=>act(async()=>el.click());
  const pick=()=>click(document.querySelector('[role=option]')!);
  const enable=async(on:boolean)=>act(async()=>stage.receive({type:'plugins',modules:on?plugin:empty,
    componentScopes:on?{[moduleId]:'component-token'}:{}}));
  const check=(ok:unknown,msg:string)=>{if(!ok)throw Error(msg+' '+JSON.stringify(notices));};
  const badge=()=>document.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!;
  await click(badge());
  check(value()==='/' && badge().getAttribute('aria-controls')===document.querySelector('[role=listbox]')?.id && view().hasFocus,'command shortcut');
  await key('Escape');await click(badge());
  check(value()==='/' && document.querySelector('[role=listbox]'),'reopen after Escape');
  await input('正文\n第二行');await click(badge());await pick();
  check(chip() && value()==='正文\n第二行','shortcut preserves multiline draft');
  await click(badge());await pick();
  check(chip() && value()==='正文\n第二行','switch bound command');
  select(0);await key('Backspace');await input('//原样发送');await click(badge());await pick();
  check(chip() && value()==='//原样发送','preserve escaped slash argument');
  select(0);await key('Backspace');await input('');
  await input('/');check(document.querySelectorAll('[role=option]').length===1,'world command only');
  await pick();check(chip()?.parentElement?.querySelector('.sr-composer-placeholder')?.textContent==='旧命令提示','legacy usage');
  await key('Backspace');await input('/notes $&');await submit();
  check(value()==='笔记 $&'&&!calls.length&&!sends.length,'local command writes draft');
  await input('文本中间 /notes');check(!document.querySelector('[role=listbox]'),'mid-text slash');
  await input('/missing');await submit();check(value()==='/missing'&&!sends.length,'unknown command');
  await input('/测试命令');await enable(true);
  check(document.querySelector('[role=option]')?.textContent?.includes('命令说明'),'command description');
  await pick();await act(async()=>applyLocale('en'));
  check(chip()?.textContent==='Test command'&&chip()?.parentElement?.querySelector('.sr-composer-placeholder')?.textContent==='Optional instructions','localized chip');
  const original='保留参数\n\n第二段';
  await input(original);select(1);await key('Backspace');check(value()===original.slice(1)&&chip(),'delete argument text');
  await input(original);select(0,2);await key('Backspace');check(value()===original.slice(2)&&chip(),'delete selected text');
  await input(original);select(0);await key('Backspace',{isComposing:true});check(chip(),'IME preserves chip');
  await click(chip()!);await key('ArrowDown');check(!document.querySelector('[role=listbox]'),'chip keeps menu closed');
  select(0);await key('Backspace');check(!chip()&&value()===original&&document.activeElement===editor(),'atomic deletion');
  await act(async()=>{undo(view());});check(chip()&&value()===original,'undo');
  await act(async()=>{redo(view());});check(!chip()&&value()===original,'redo');
  await input('/'+original);check(document.querySelectorAll('[role=option]').length===2,'reopen before prose');
  await input('/sug'+original);select(4);await pick();check(chip()&&value()===original,'reselect with arguments');
  await input('\n\n\n');select(0);await key('Backspace');await input('/'+value());await pick();check(value()==='\n\n\n','preserve blank lines');
  select(0);await key('Backspace');await input('/Test co');await pick();check(chip()&&value()==='','partial title');
  await key('Backspace');await input('/sug  第一句\n第二句');await pick();check(value()===' 第一句\n第二句','preserve whitespace');
  select(0);await key('Backspace');await input('/suggest');await pick();
  await act(async()=>editor().dispatchEvent(new InputEvent('beforeinput',{inputType:'deleteContentBackward',cancelable:true,bubbles:true})));
  check(!chip()&&!value(),'soft keyboard deletion');
  await input('/suggest');await pick();await input('快进$&{{args}}');
  let release!:()=>void;
  next=()=>new Promise(resolve=>{release=resolve;});
  await click(document.querySelector('button[aria-label="Send message"]')!);
  check(!chip()&&!value(),'clear accepted command');await input('next draft');
  await act(async()=>release());next=undefined;
  check(value()==='next draft'&&calls[0].request.input==='快进$&{{args}}','raw arguments and draft preservation');
  check(calls[0].request.agentId==='suggest'&&calls[0].scope==='component-token','bound command');
  await input('/Test command');await submit();check(calls.at(-1).request.input==='default suggestions','no arguments');
  next=()=>new Promise(resolve=>{release=resolve;});
  await input('/suggest');await submit();
  await input('/suggest retry');const started=calls.length;await submit();
  check(calls.length===started&&value()==='/suggest retry','busy command refused');
  await act(async()=>release());
  let aborted=false;
  next=signal=>new Promise(resolve=>signal.addEventListener('abort',()=>{aborted=true;resolve();},{once:true}));
  await input('/suggest');await submit();await enable(false);check(aborted,'abort on unmount');
  await input('/sug');check(!document.querySelector('[role=option]'),'unregister');
  await enable(true);await pick();await enable(false);await enable(true);const count=calls.length;
  await submit();check(calls.length===count&&chip(),'stale binding');
  await act(async()=>root.unmount());stage.close();port1.close();port2.close();
}
test().then(()=>document.title='passed',e=>{document.title='failed';document.querySelector('#result')!.textContent=String(e.stack??e);});
