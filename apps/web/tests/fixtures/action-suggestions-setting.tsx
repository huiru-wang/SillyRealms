import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {EditorView} from '@codemirror/view';
import {applyLocale} from '../../src/i18n/instance';
import {componentRoot} from '../../src/frame/ComponentRoot';

async function test() {
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  let saved:string|undefined='旧正文';
  const command=async(method:string,data:{value:string})=>{
    if(method==='plugin.kv.get')return {value:saved};
    if(method==='plugin.kv.set'){saved=data.value;return {};}
    if(method==='plugin.kv.delete'){saved=undefined;return {};}
    throw Error(method);
  };
  const root=createRoot(document.querySelector('#root')!);
  await act(async()=>root.render(componentRoot({kind:'component',entry:'Setting',modules:SETTING},command)));
  const view=(id:string)=>EditorView.findFromDOM(document.getElementById(id)!)!;
  const sample=view('suggestion-sample'), editor=view('suggestion-template');
  const raw=()=>editor.state.doc.toString();
  const marks=()=>Array.from(editor.contentDOM.querySelectorAll('mark'),m=>m.textContent);
  const button=(selector:string)=>document.querySelector<HTMLButtonElement>(selector)!;
  const click=async(selector:string)=>act(async()=>button(selector).click());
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
  check(raw()===saved && !marks().length && button('.prompt-save').disabled,'load saved template without an argument');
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
  await click('.prompt-save');
  check(saved===raw(),'persist markers');
  await act(async()=>{sample.dispatch({changes:{from:0,to:sample.state.doc.length}});});
  await act(async()=>applyLocale('en'));
  check(marks().every(m=>m==='Additional instructions') && button('.prompt-save').disabled,'empty sample follows locale without edits');
  await act(async()=>{editor.contentDOM.querySelector('mark')!.click();});
  check(document.activeElement===sample.contentDOM,'highlight transfers focus');
  await click('.prompt-reset');
  check(saved==='A{{args}}B{{args}}' && raw().startsWith('Suggest four possible next moves for <%- user.name %>') && raw().includes('4. Offer a natural scene change.') && raw().includes('{{args}}') && !button('.prompt-save').disabled,'stage default');
  await click('.prompt-save');
  check(saved===undefined && button('.prompt-save').disabled,'save default');
  await act(async()=>root.unmount());
}
test().then(()=>document.title='passed',e=>{document.title='failed';document.querySelector('#result')!.textContent=String(e.stack??e);});
