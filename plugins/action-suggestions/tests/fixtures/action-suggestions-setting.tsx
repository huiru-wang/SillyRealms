import {pluginDataBridge} from '../../../../apps/web/tests/fixtures/plugin-data-bridge';
import '../../../../apps/web/src/styles/tokens.css';
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {EditorView} from '@codemirror/view';
import {applyLocale} from '../../../../apps/web/src/i18n/instance';
import {componentRoot} from '../../../../apps/web/src/frame/ComponentRoot';

async function test() {
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  const bridge=pluginDataBridge(null);
  const {command}=bridge;
  const componentScopes=bridge.scopes.bind(SETTING);
  const root=createRoot(document.querySelector('#root')!);
  await act(async()=>root.render(componentRoot({kind:'component',entry:'Setting',modules:SETTING,componentScopes},command)));
  await act(async()=>bridge.settle());
  const saved=async()=>(await command('plugin.data.get',{token:componentScopes.Setting,input:ADDRESS})).item?.value;
  const view=(id:string)=>EditorView.findFromDOM(document.getElementById(id)!)!;
  const sample=view('suggestion-sample'), editor=view('suggestion-template');
  const raw=()=>editor.state.doc.toString();
  const marks=()=>Array.from(editor.contentDOM.querySelectorAll('mark'),m=>m.textContent);
  const button=(selector:string)=>document.querySelector<HTMLButtonElement>(selector)!;
  const click=async(selector:string)=>act(async()=>{button(selector).click();await bridge.settle();});
  const key=async(key:string)=>act(async()=>{editor.focus();editor.contentDOM.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));});
  function check(condition:unknown,message:string){if(!condition)throw Error(message);}
  const toolbar=document.querySelector<HTMLElement>('.prompt-toolbar')!;
  const controls=Array.from(toolbar.querySelectorAll('button'));
  check(toolbar.inert && controls.length===4 && controls.every(b=>b.disabled),'sample toolbar is display only');
  const [collapse,model,mic,send]=controls.map(b=>b.getBoundingClientRect());
  check(collapse.left<model.left && model.right<=mic.left && mic.right<=send.left &&
    collapse.top>=sample.contentDOM.getBoundingClientRect().bottom,'toolbar sits below the editor in stage order');
  await act(async()=>{controls.forEach(b=>b.click());});
  check(sample.state.doc.length>0 && button('.prompt-save').disabled,'mock actions leave the sample and template untouched');
  check(raw()===await saved() && !marks().length && button('.prompt-save').disabled,'load saved template without an argument');
  await act(async()=>{editor.focus();editor.contentDOM.dispatchEvent(new KeyboardEvent('keydown',{
    key:'z',metaKey:/Mac/.test(navigator.platform),ctrlKey:!/Mac/.test(navigator.platform),bubbles:true,cancelable:true}));});
  check(raw()==='旧正文' && button('.prompt-save').disabled,'loading a persisted template is not an undo step');
  editor.dispatch({selection:{anchor:editor.state.doc.length}});
  await click('.prompt-insert');
  check(raw()==='旧正文{{args}}','insert at last caret');
  await key('Backspace');
  check(raw()==='旧正文{{args}}','protect marker from backward delete');
  editor.dispatch({selection:{anchor:3}});
  await key('Delete');
  check(raw()==='旧正文{{args}}','protect marker from forward delete');
  await act(async()=>{editor.dispatch({changes:{from:0,to:editor.state.doc.length,insert:'A{{args}}B'},userEvent:'input.paste'});});
  check(raw()==='A{{args}}B{{args}}','replace across a protected marker');
  await act(async()=>{sample.dispatch({changes:{from:0,to:sample.state.doc.length,insert:'相同正文\n$&{{args}}'}});});
  check(marks().length===2 && marks().every(m=>m==='相同正文\n$&{{args}}'),'multiple literal multiline substitutions');
  await command('plugin.data.set',{token:componentScopes.Setting,input:{...ADDRESS,value:'其他页面的模板'}});
  await click('.prompt-save');
  check(await saved()==='其他页面的模板' && document.querySelector('[role=alert] button'),'concurrent edit requires reload');
  const draft=raw();
  await click('[role=alert] button');
  await act(async()=>bridge.settle());
  check(raw()===draft && !button('.prompt-save').disabled,'reloading keeps the draft');
  await click('.prompt-save');
  check(await saved()===raw(),'persist markers');
  await act(async()=>{sample.dispatch({changes:{from:0,to:sample.state.doc.length}});});
  await act(async()=>applyLocale('en'));
  check(marks().every(m=>m==='Additional instructions') && button('.prompt-save').disabled,'empty sample follows locale without edits');
  await act(async()=>{editor.contentDOM.querySelector('mark')!.click();});
  check(document.activeElement===sample.contentDOM,'highlight transfers focus');
  await click('.prompt-reset');
  check(await saved()==='A{{args}}B{{args}}' && raw().startsWith('Suggest four possible next moves for the player character') && raw().includes('4. Offer a natural scene change.') && raw().includes('{{args}}') && !button('.prompt-save').disabled,'stage default');
  await click('.prompt-save');
  check(await saved()===undefined && button('.prompt-save').disabled,'save default');
  await act(async()=>{const marker=raw().indexOf('{{args}}'); editor.dispatch({changes:[{from:0,to:marker,insert:'A'},{from:marker+8,to:editor.state.doc.length,insert:'B{{args}}'}]});});
  await click('.prompt-save');
  check(await saved()==='A{{args}}B{{args}}','persist template for the stage');
  const toggle='[role=switch]';
  const prediction=async()=>(await command('plugin.data.get',{token:componentScopes.Setting,input:{...ADDRESS,key:'composerPredictions'}})).item?.value;
  await click('[aria-controls="prediction-settings"]');
  check(document.getElementById('manual-settings')!.hidden && button(toggle).getAttribute('aria-checked')==='false','separate mode, off by default');
  for(const [locale,title,enable,keyName,accept] of [
    ['zh-CN','输入预测','开启输入预测','空格键','接收建议'],
    ['ja','入力予測','入力予測を有効にする','スペースキー','候補を使う'],
    ['en','Composer Predictions','Enable Composer Predictions','Space','Accept suggestion'],
  ] as const) {
    await act(async()=>applyLocale(locale));
    check(button('[aria-controls="prediction-settings"]').textContent===title &&
      document.querySelector('#prediction-settings h2')?.textContent===title &&
      button(toggle).getAttribute('aria-label')===enable &&
      document.getElementById('prediction-how')?.textContent?.includes(keyName) &&
      button('.prediction-example button').textContent===accept,'localized prediction controls and Space instructions '+locale);
  }
  const demo=document.querySelector<HTMLTextAreaElement>('#prediction-sample')!;
  check(getComputedStyle(demo,'::placeholder').opacity===getComputedStyle(document.documentElement)
    .getPropertyValue('--composer-placeholder-opacity').trim() && getComputedStyle(demo).opacity==='1','demo uses composer placeholder opacity only');
  await act(async()=>{demo.focus();demo.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true,cancelable:true}));});
  check(demo.value===demo.placeholder && !await prediction(),'local demo accepts space without saving');
  await click('.prediction-example button');
  check(!demo.value && demo.matches(':placeholder-shown'),'reset restores the same visible prediction');
  await click('.prediction-example button');
  check(demo.value===demo.placeholder && !await prediction(),'accept the same demo again without saving');
  const template=document.querySelector<HTMLTextAreaElement>('#prediction-template')!;
  check(template.value.includes('the player character') && template.value.includes('first person'),'prediction default');
  await act(async()=>{
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(template,'Just one action');
    template.dispatchEvent(new Event('input',{bubbles:true}));
  });
  await click(toggle);
  check((await prediction()).enabled===true && !(await prediction()).prompt && template.value==='Just one action','switch saves independently');
  await click('#prediction-settings .prompt-save');
  await click(toggle);
  check((await prediction()).enabled===false && (await prediction()).prompt==='Just one action','disable preserves custom prompt');
  await click('#prediction-settings .prompt-reset');
  await click('#prediction-settings .prompt-save');
  check(!await prediction() && await saved()==='A{{args}}B{{args}}','reset affects only prediction settings');
  await act(async()=>root.unmount());bridge.close();
}
test().then(()=>document.title='passed',e=>{document.title='failed';document.querySelector('#result')!.textContent=String(e.stack??e);});
