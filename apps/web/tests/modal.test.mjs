import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {registerHooks} from 'node:module';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

const roots=[new URL('../src/',import.meta.url).href,new URL('../../../packages/',import.meta.url).href];
const isSource=url=>roots.some(root=>url.startsWith(root));
const loader=registerHooks({
  resolve(specifier,context,nextResolve){
    if(context.parentURL&&isSource(context.parentURL)&&specifier.startsWith('.')){
      const path=new URL(specifier,context.parentURL);
      if(!existsSync(path)){
        const stem=specifier.endsWith('.js')?specifier.slice(0,-3):!extname(specifier)?specifier:null;
        if(stem)for(const extension of ['.ts','.tsx']){
          const candidate=new URL(stem+extension,context.parentURL);
          if(existsSync(candidate))return nextResolve(candidate.href,context);
        }
      }
    }
    return nextResolve(specifier,context);
  },
  load(url,context,nextLoad){
    if(url.startsWith(new URL('../../../data/initial/interface-themes/',import.meta.url).href)){
      const source=readFileSync(new URL(url),'utf8');
      if(url.endsWith('/manifest.json') || url.endsWith('/theme.css?raw')){
        return {format:'module',source:'export default '+(url.endsWith('?raw')?JSON.stringify(source):source),shortCircuit:true};
      }
    }
    if(isSource(url)&&url.endsWith('.css'))return {format:'module',source:'export default new Proxy({}, {get:(_,key)=>key});',shortCircuit:true};
    if(isSource(url)&&url.endsWith('.tsx')){
      const {outputText}=ts.transpileModule(readFileSync(new URL(url),'utf8'),{
        fileName:fileURLToPath(url),compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
      });
      return {format:'module',source:outputText,shortCircuit:true};
    }
    return nextLoad(url,context);
  },
});
after(()=>loader.deregister());
const {Modal}=await import('../src/components/ui/Modal.tsx');

// Capture the real portal returned by the component. SSR deliberately does not
// execute DOM effects; interaction ownership is exercised in its separate test.
function capture(props){
  let portal;
  function Inspect(){portal=Modal(props);return null;}
  renderToStaticMarkup(React.createElement(Inspect));
  return portal;
}

test('hidden retained modals keep the portal and children but remove modal semantics and interaction',t=>{
  const before=globalThis.document,container={nodeType:1};
  globalThis.document={body:container};
  t.after(()=>{if(before===undefined)delete globalThis.document;else globalThis.document=before;});
  const frame=React.createElement('iframe',{title:'Role preview'}),props={title:'Role',children:frame,onClose:()=>{}};
  const opened=capture(props),hidden=capture({...props,open:false});
  assert.equal(opened.containerInfo,container);assert.equal(hidden.containerInfo,container);
  assert.equal(opened.children.props.hidden,false);assert.equal(opened.children.props.inert,false);
  assert.equal(hidden.children.props.hidden,true);assert.equal(hidden.children.props.inert,true);
  assert.equal(hidden.children.props['aria-hidden'],true);
  const openPanel=opened.children.props.children,hiddenPanel=hidden.children.props.children;
  assert.equal(openPanel.props.role,'dialog');assert.equal(openPanel.props['aria-modal'],true);
  assert.equal(hiddenPanel.props.role,undefined);assert.equal(hiddenPanel.props['aria-modal'],undefined);
  assert.equal(hiddenPanel.props.children[1].props.children,frame);
  assert.equal(openPanel.props.children[1].props.children,frame);
});

test('large activation lists open both groups and put each lore ID above its title', async t => {
  const {ActivationGroups} = await import('../src/features/sessions/SessionContextActivation.tsx');
  const before = globalThis.location;
  globalThis.location = new URL('https://example.test/');
  t.after(() => { if (before === undefined) delete globalThis.location; else globalThis.location = before; });
  const lorebook = Array.from({length: 24}, (_, i) => ({id: 'lore-' + i, title: 'Entry ' + i, condition: {mode: 'always'}}));
  const characters = Array.from({length: 12}, (_, i) => ({id: 'person-' + i, name: 'Person ' + i, avatar: null}));
  function render(entries) {
    return renderToStaticMarkup(React.createElement(ActivationGroups, {result: {lorebook: entries, characters}, worldId: 'world'}));
  }
  const lore = render(lorebook);
  assert.match(lore, /<small>24<\/small>/);
  assert.match(lore, /<small>12<\/small>/);
  assert.equal((lore.match(/aria-expanded="true"/g) || []).length, 2);
  assert.equal((lore.match(/role="region"/g) || []).length, 2);
  assert.match(lore, /<code title="lore-23">lore-23<\/code><span title="Entry 23">Entry 23<\/span>/);
  assert.match(lore, /person-11/);
  assert.doesNotMatch(lore, /data-activity-icon/);
  const dynamic = render([
    {id: 'match', condition: {mode:'on_mention',keywords:['门']}},
    {id: 'lookup', condition: {mode:'on_demand',description:'人物出场时'}},
  ]);
  assert.deepEqual([...dynamic.matchAll(/data-activity-icon="([^"]+)"/g)].map(match => match[1]), ['spark', 'atom']);
  const people = render([]);
  assert.match(people, /person-11/);
  assert.equal((people.match(/<li>/g) || []).length, 12);
});

test('deleting a reading style clears its persisted choice and frame CSS only after a successful delete',async t=>{
  const {chooseReadingStyle, deleteReadingStyle, selectedStyle, connectReadingStyle} =
    await import('../src/styles/reading-style.ts');
  const values = new Map();
  for (const [key,value] of Object.entries({
    localStorage:{getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value)},
    document:{head:{append:node=>{node.isConnected=true;}},createElement:()=>({}),defaultView:{CSSScopeRule:class {}}}
  })) {
    const original=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>original?Object.defineProperty(globalThis,key,original):delete globalThis[key]);
  }
  const css='p{color:brown}', id='夜读';
  let rejectDelete=true;
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(url,'/api/v1/markdown-styles/'+encodeURIComponent(id));
    if (options.method==='DELETE'&&rejectDelete) {
      return Response.json({success:false,errorCode:'RESOURCE_CONFLICT',errorMessage:'conflict',data:null},{status:409});
    }
    return Response.json({success:true,errorCode:null,errorMessage:'',data:{id,name:id,version:'v1',source:css}});
  });
  const messages=[];
  t.after(connectReadingStyle({postMessage:message=>messages.push(message)}));
  await chooseReadingStyle(id);
  await assert.rejects(deleteReadingStyle(id));
  assert.equal(selectedStyle(),id);
  assert.equal(messages.at(-1).source,css);
  rejectDelete=false;
  await deleteReadingStyle(id);
  assert.equal(selectedStyle(),'default');
  assert.equal(values.get('sr.v34.reading-style'),'default');
  assert.equal(messages.at(-1).source,'');
});

test('an imported option opens its own delete confirmation without selecting it', async () => {
  const {SelectField} = await import('../src/components/ui/SelectField.tsx');
  const {Select} = await import('../src/components/ui/Select.tsx');
  const {ConfirmDeleteDialog} = await import('../src/components/ui/ConfirmDeleteDialog.tsx');
  const options = ['default','first','second'].map(id=>React.createElement('option',{value:id,key:id},id));
  for (const interaction of ['click','keyboard']) {
    let step=0, confirmation;
    const changes=[], deletions=[];
    function key(handler, value) {
      handler({key:value,nativeEvent:{},currentTarget:{},preventDefault(){},isDefaultPrevented:()=>false});
    }
    function Inspect() {
      const field=SelectField({label:'Reading style',value:'first',children:options,
        getDeleteConfirmation:id=>id==='default'?undefined:{
          title:'Delete '+id,message:id,onConfirm:async()=>{deletions.push(id);}
        }});
      const [,picker,dialog]=field.props.children;
      const rendered=Select(picker.props);
      const [trigger,,native,popup]=rendered.props.children;
      native.props.ref.current={value:'first',dispatchEvent(){changes.push(this.value);}};
      if (step===0) {
        step++;
        trigger.props.onClick({detail:interaction==='click'?1:0});
      } else if (step===1) {
        const rows=popup.props.children[1].props.children;
        assert.equal(rows[0].props.children[1],undefined);
        assert.equal(rows[2].props.children[0].props['aria-selected'],false);
        step++;
        if (interaction==='click') {
          const button=rows[2].props.children[1].props.children;
          assert.equal(button.props['aria-label'],'Delete second');
          button.props.onClick();
        } else key(trigger.props.onKeyDown,'ArrowDown');
      } else if (interaction==='keyboard' && step===2) {
        step++;
        key(trigger.props.onKeyDown,'ArrowRight');
      } else if (interaction==='keyboard' && step===3) {
        step++;
        assert.match(trigger.props['aria-activedescendant'],/-option-2-action$/);
        key(trigger.props.onKeyDown,'Enter');
      } else {
        assert.equal(trigger.props['aria-expanded'],false);
        assert.equal(dialog.type,ConfirmDeleteDialog);
        confirmation=dialog.props;
      }
      return null;
    }
    renderToStaticMarkup(React.createElement(Inspect));
    assert.equal(confirmation.message,'second');
    assert.deepEqual(changes,[]);
    assert.deepEqual(deletions,[]);
    await confirmation.onConfirm();
    assert.deepEqual(deletions,['second']);
  }
});


test('import selects the theme and its optional reading CSS independently on the current client',async t=>{
  const {importInterfaceTheme}=await import('../src/styles/load-themes.ts');
  const {importReadingStyle,selectedStyle,connectReadingStyle,chooseReadingStyle}=await import('../src/styles/reading-style.ts');
  const values=new Map();
  const doc={head:{append:node=>{node.isConnected=true;}},createElement:()=>({}),defaultView:{CSSScopeRule:class {}}};
  doc.documentElement={ownerDocument:doc,style:{setProperty(){}},dataset:{},dispatchEvent(){}};
  for(const [key,value] of Object.entries({
    document:doc,localStorage:{getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value)}
  })){
    const original=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>original?Object.defineProperty(globalThis,key,original):delete globalThis[key]);
  }
  let bundled=true;
  const standalone={id:'separate',name:'Separate',version:'1',source:'p{color:red}'};
  const companion={id:'theme-test',name:'theme-test',version:'2',source:'p{color:blue}'};
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(options.method,'POST');
    let data=standalone;
    if(url==='/api/v1/themes/import'){
      const id=bundled?'test':'plain';
      const manifest={id,name:{'zh-CN':id,en:id,ja:id},version:'1.0.0',author:'SR'};
      data={id,items:[{file:id,theme:{manifest,css:'.theme-light {--radius-item:0}'}}],...(bundled&&{readingStyle:companion})};
    } else assert.equal(url,'/api/v1/markdown-styles/import');
    return Response.json({success:true,errorCode:null,errorMessage:'',data});
  });
  const messages=[];
  t.after(connectReadingStyle({postMessage:message=>messages.push(message)}));
  await importInterfaceTheme(new File(['zip'],'bundle.zip'));
  assert.equal(values.get('sr.v34.theme'),'"test"');
  assert.equal(values.get('sr.v34.reading-style'),companion.id);
  assert.equal(selectedStyle(),companion.id);
  assert.equal(messages.at(-1).source,companion.source);
  bundled=false;
  await importInterfaceTheme(new File(['zip'],'plain.zip'));
  assert.equal(values.get('sr.v34.theme'),'"plain"');
  assert.equal(selectedStyle(),companion.id);
  await importReadingStyle(new File([standalone.source],'Separate.css'));
  assert.equal(values.get('sr.v34.theme'),'"plain"');
  assert.equal(values.get('sr.v34.reading-style'),standalone.id);
  assert.equal(messages.at(-1).source,standalone.source);
  await chooseReadingStyle('default');
});
