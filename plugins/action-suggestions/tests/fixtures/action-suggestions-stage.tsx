import {pluginDataBridge} from '../../../../apps/web/tests/fixtures/plugin-data-bridge';
import '../../../../apps/web/src/styles/tokens.css';
import {EditorView} from '@codemirror/view';
import {undo,redo} from '@codemirror/commands';
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {stageRoot} from '../../../../apps/web/src/frame/StageRoot';
import {FrameStartup} from '../../../../apps/web/src/frame-startup';
import {applyLocale} from '../../../../apps/web/src/i18n/instance';
import {ErrorReporterContext} from '../../../../packages/sr-sdk/src/error-notification';

async function test() {
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  const bridge=pluginDataBridge('s');
  let token:string;
  const empty={code:{},errors:{},instances:{},extensions:[],pluginOwners:{}};
  const notices:string[]=[],calls:any[]=[],sends:string[]=[];
  const fourSuggestions = ['问掌柜。','去后厨。','收拾行李。','次日去码头。'];
  let answer = ['```json', JSON.stringify(fourSuggestions, null, 2), '```'].join('\n');
  let next:((signal:AbortSignal)=>Promise<void>)|undefined;
  const config = {agentId:'personal',apiModelConfigId:'model',thinkingLevel:'low',fontSize:16,openingId:'start'};
  const page={items:[{id:'opening',threadId:'main',status:'completed',messages:[]}],hasMore:false,nextCursor:null,activeRunId:null,tipEntryId:null};
  async function command(method:string,data:any,signal?:AbortSignal,accepted?:(id:string)=>void) {
    if (method==='session.calibrate'||method==='runs.query') return page;
    if (method==='plugin.data.get') return bridge.command(method,data);
    if (method==='agent.execute') {
      calls.push(data);await next?.(signal!);
      return {text:answer,finishReason:'stop'};
    }
    if (method==='agent.run') {
      check(data.scope===token && data.request.threadId==='main' && !data.request.agentId,'formal send uses component scope and session preset');
      sends.push(data.request.input);
      accepted?.('new-run');
      stage.receive({type:'event',event:{event:'run.created',data:{threadId:'main',runId:'new-run',messages:[]}}});
      return {runId:'new-run',status:'completed'};
    }
    throw Error(method);
  }
  const world=CUSTOM ? 'exports.default = function World() { return null; };' : `
    const {SR,useSRCommand,useSRSession}=require('@sillyrealms/sdk');
    exports.default=function World(){
      const session=useSRSession();
      useSRCommand({id:'notes',title:'笔记',usage:'旧命令提示',execute:({rawArgs})=>session.setDraft('笔记 '+rawArgs)});
      return React.createElement(SR.WorldStory);
    };`;
  const {port1,port2}=new MessageChannel();
  const stage=stageRoot({main:'World',world:INN,modules:{...empty,code:{World:world}},imports:[],
    rules:[],assetBaseUrl:null,debug:false},true,new FrameStartup(),port1,command,config);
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
    editor().dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...options})); await Promise.resolve(); await bridge.settle();
  });
  const submit=()=>key('Enter',{ctrlKey:true});
  const select=(from:number,to=from)=>view().dispatch({selection:{anchor:start()+from,head:start()+to}});
  const click=async(el:HTMLElement)=>act(async()=>{el.click();await Promise.resolve();await bridge.settle();});
  const pick=()=>click(document.querySelector('[role=option]')!);
  const byText=(s:string)=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent===s)!;
  const enable=async(on:boolean)=>act(async()=>{
    const modules=on?PLUGIN:empty;
    const componentScopes=bridge.scopes.bind(modules,true);
    token=componentScopes['sillyrealms/action-suggestions/ActionSuggestions'];
    stage.receive({type:'plugins',modules,componentScopes});
  });
  const check=(ok:unknown,msg:string)=>{if(!ok)throw Error(msg+' '+JSON.stringify(notices));};
  if (CUSTOM) {
    await enable(true);
    await input('/suggest');
    check(!document.querySelector('[role=option]'),'no hidden command when the story slot is missing');
    await input('');
    answer='我看看门外。';
    for (const name of ['run.created','run.completed']) {
      await act(async()=>stage.receive({type:'event',event:{event:name,data:{threadId:'main',runId:'custom',timestamp:1}}}));
      await act(async()=>bridge.settle());
      await act(async()=>bridge.settle());
    }
    check(calls.length===1 && editor().getAttribute('aria-placeholder')===answer,'floating prediction works without WorldStory');
    await act(async()=>root.unmount());bridge.close();stage.close();port1.close();port2.close();
    return;
  }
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
  await input('/行动建议');await enable(true);
  check(document.querySelector('[role=option]')?.textContent?.includes('根据当前剧情生成可选行动'),'command description');
  await pick();await act(async()=>applyLocale('en'));
  check(chip()?.textContent==='Action suggestions'&&chip()?.parentElement?.querySelector('.sr-composer-placeholder')?.textContent==='Optional instructions','localized chip');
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
  select(0);await key('Backspace');await input('/Action su');await pick();check(chip()&&value()==='','partial title');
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
  check(value()==='next draft'&&calls[0].request.input==='A快进$&{{args}}B快进$&{{args}}','literal substitution and draft preservation');
  check(calls[0].request.agentId==='personal'&&calls[0].request.threadId==='main'&&calls[0].request.options.maxOutputTokens===512&&!('context' in calls[0].request)&&calls[0].scope===token,'bound command');
  check(document.querySelectorAll('.suggestion-results li').length===4 && byText('次日去码头。'),'all four suggestions are visible');
  await click(byText('问掌柜。'));check(value()==='问掌柜。'&&!sends.length,'fill without sending');
  answer = JSON.stringify(fourSuggestions);
  await input('/Action suggestions');await submit();check(calls.at(-1).request.input==='AB','no arguments');
  await bridge.command('plugin.data.delete',{token,input:ADDRESS});
  await input('/suggest');await submit();
  check(calls.at(-1).request.input.startsWith('Suggest four possible next moves for the player character'),'use packaged default after deletion');
  next=()=>new Promise(resolve=>{release=resolve;});
  const height=document.querySelector('.suggestion-card')!.getBoundingClientRect().height;
  await input('/suggest');await submit();
  const status=()=>document.querySelector<HTMLElement>('.suggestion-card [role=status]');
  check(!value()&&status()?.textContent==='Generating action suggestions…'&&!byText('问掌柜。'),'loading replaces results');
  check(Math.abs(document.querySelector('.suggestion-card')!.getBoundingClientRect().height-height)<=1&&getComputedStyle(status()!).justifyContent==='center','stable loading layout');
  check(!Array.from(document.querySelectorAll('button')).some(b=>b.textContent?.includes('Cancel command')),'no cancel button');
  await input('/suggest retry');const started=calls.length;await submit();
  check(calls.length===started&&value()==='/suggest retry','busy command refused');
  await input('keep my draft');await act(async()=>applyLocale('ja'));check(status()?.textContent==='行動の候補を生成中…','live language');
  answer='invalid';await act(async()=>release());next=undefined;
  check(byText('问掌柜。')&&!status()&&value()==='keep my draft'&&notices.some(n=>n.includes('形式が正しく')),'restore results on error');
  await act(async()=>applyLocale('en'));await click(document.querySelector('[aria-label="Send now: 去后厨。"]')!);
  check(sends.join('')==='去后厨。'&&!byText('问掌柜。')&&value()==='keep my draft','direct send');
  await input('/suggest while busy');await submit();check(value()==='/suggest while busy','disabled command');
  await act(async()=>stage.receive({type:'event',event:{event:'run.completed',data:{threadId:'main',runId:'new-run',timestamp:0,tipEntryId:'new-tip'}}}));
  let aborted=false;
  next=signal=>new Promise(resolve=>signal.addEventListener('abort',()=>{aborted=true;resolve();},{once:true}));
  await input('/suggest');await submit();await enable(false);check(aborted,'abort on unmount');
  await input('/sug');check(!document.querySelector('[role=option]'),'unregister');
  await enable(true);await pick();await enable(false);await enable(true);const count=calls.length;
  await submit();check(calls.length===count&&chip(),'stale binding');
  select(0);await key('Backspace');await input('');
  next=undefined;
  const event=async(event:string,runId:string,timestamp=1,threadId='main')=>{
    await act(async()=>{
      stage.receive({type:'event',event:{event,data:{threadId,runId,messages:[],tipEntryId:'tip-'+timestamp,timestamp}}});
      await bridge.settle();
    });
    await act(async()=>bridge.settle());
    // After the model resolves the component checks the setting revision again.
    await act(async()=>bridge.settle());
  };
  const complete=async(id:string,timestamp=1)=>{
    await event('run.created',id,timestamp);
    await event('run.completed',id,timestamp);
  };
  const hint=()=>editor().querySelector('.sr-composer-placeholder')?.textContent;
  const normal=hint();
  const settings=(enabled:boolean,prompt?:string)=>bridge.command('plugin.data.set',{
    token,input:{...ADDRESS,key:'composerPredictions',value:{enabled,...(prompt?{prompt}:{})}},
  });
  await complete('disabled');
  check(calls.length===count && hint()===normal,'prediction off by default');
  await settings(true);
  await event('run.created','stopped');await event('run.stopped','stopped');
  check(calls.length===count,'no prediction on stop');
  answer='我向掌柜打听渡口的位置。';
  await complete('turn');
  await event('run.completed','turn');
  check(calls.length===count+1 && calls.at(-1).request.agentId==='personal' && calls.at(-1).request.threadId==='main' && calls.at(-1).request.options.maxOutputTokens===256 &&
    calls.at(-1).request.input.includes('first person') && !calls.at(-1).trace,'one component call per completion');
  check(hint()===answer && !value() && editor().getAttribute('aria-placeholder')===answer,'only a placeholder');
  for (const name of ['run.created','run.completed','run.stopped','message.deleted']) await event(name,'other',1,'side');
  check(hint()===answer && calls.length===count+1,'side threads never affect the main prediction');
  const hintOpacity=getComputedStyle(editor().querySelector('.cm-placeholder')!).opacity;
  check(hintOpacity===getComputedStyle(document.documentElement).getPropertyValue('--composer-placeholder-opacity').trim() &&
    getComputedStyle(editor()).opacity==='1','only the placeholder is muted');
  await key(' ',{isComposing:true});await key(' ',{ctrlKey:true});await key(' ',{shiftKey:true});
  const spaceInput=()=>editor().dispatchEvent(new InputEvent('beforeinput',{inputType:'insertText',data:' ',bubbles:true,cancelable:true}));
  await act(async()=>{check(spaceInput(),'modified space leaves native insertion alone');});
  check(!value()&&hint()===answer,'IME and modified space are ignored');
  await key(' ');
  check(value()===answer && view().state.selection.main.head===answer.length && sends.length===1,'accept into draft without sending');
  await act(async()=>{undo(view());});
  check(!value() && hint()===answer,'undo restores the same prediction');
  await act(async()=>{redo(view());});
  check(value()===answer && !hint(),'redo fills the draft and hides the prediction');
  await input('');
  check(hint()===answer,'clearing an accepted draft restores the prediction');
  await input('手动输入');
  check(!hint() && value()==='手动输入','typing hides the prediction');
  await input('');
  check(hint()===answer,'clearing typed text restores the prediction');
  await key(' ');
  check(value()===answer && calls.length===count+1 && sends.length===1,'accept again without another model call or send');
  await input('');
  await settings(true,'Only one move');
  await complete('turn',2);
  check(calls.length===count+2 && calls.at(-1).request.input==='Only one move' && hint()===answer,'same run regenerated, new prompt');
  await act(async()=>{check(!spaceInput(),'soft space consumed');});
  check(value()===answer,'soft keyboard space');
  await input('my draft');
  answer='我看看柜台上的账本。';
  await complete('occupied');await key(' ');
  check(calls.length===count+3 && value()==='my draft' && !hint(),'never overwrite existing text');
  await input('');
  check(hint()===answer && calls.length===count+3,'reveal the latest prediction received behind an existing draft');
  answer='one\ntwo';await complete('bad');
  check(hint()===normal,'reject multiple lines');
  answer='我打开信封。';
  next=()=>new Promise(resolve=>{release=resolve;});
  await complete('delayed');
  await settings(false);
  await act(async()=>release());
  await act(async()=>bridge.settle());
  check(hint()===normal,'disable during generation discards result');
  await settings(true);
  aborted=false;
  next=signal=>new Promise(resolve=>signal.addEventListener('abort',()=>{aborted=true;resolve();},{once:true}));
  await complete('old');await event('run.created','fresh');
  check(aborted && hint()===normal,'abort previous prediction on new turn');
  next=undefined;
  await event('run.completed','fresh');
  check(hint()===answer,'fresh result');
  await event('run.completed','old',3);
  check(hint()===answer,'late completion from a different turn does not withdraw the current result');
  const configure=async(value:unknown)=>act(async()=>stage.receive({type:'session-config',value}));
  await configure({...config,fontSize:18});
  check(hint()===answer,'font size does not invalidate a prediction');
  await configure({...config,thinkingLevel:'high'});
  check(hint()===normal,'thinking level change withdraws prediction');
  await configure(null);
  const previous=calls.length;
  await complete('no-config');
  await configure(config);
  await act(async()=>bridge.settle());
  check(calls.length===previous && hint()===normal,'a missing configuration skips a completion permanently');
  await complete('final');
  check(hint()===answer,'a new completion can offer a new candidate');
  await enable(false);
  check(hint()===normal && sends.length===1,'unmount withdraws prediction');
  await act(async()=>root.unmount());bridge.close();stage.close();port1.close();port2.close();
}
test().then(()=>document.title='passed',e=>{document.title='failed';document.querySelector('#result')!.textContent=String(e.stack??e);});
