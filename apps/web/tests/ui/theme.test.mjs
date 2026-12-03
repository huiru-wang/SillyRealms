import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {resolveTheme,applyTheme,applyAppearance,COLOR_TOKENS,STORY_COLOR_MAP} from '../../src/styles/theme-colors.ts';
import {createThemeCatalog} from '../../src/styles/theme-catalog.ts';

function themeFiles(path) {
 const directory = new URL(path,import.meta.url);
 return readdirSync(directory).filter(file=>file.endsWith('.json')).sort().map(file=>({
  file,theme:JSON.parse(readFileSync(new URL(file,directory),'utf8'))
 }));
}
const basic = Object.fromEntries(themeFiles('../../src/styles/themes/basic/').map(({file,theme})=>[file,theme]));
const catalog = createThemeCatalog(basic);
// Exercise persisted IDs without making the Web build depend on the user's live theme files.
catalog.loadThemeFiles(['iris-ink','rock-gray','shell-rose','paper-walnut'].map((id,index)=>({
 file:id+'.json',theme:{...basic[index<2?'neutral-gray.json':'warm-white.json'],id}
})));
const {initializeTheme,builtinTheme,setTheme} = catalog;
const schemes = catalog.getThemeOptions().map(option=>option.definition);

test('both built-in palettes resolve complete contrast-checked contracts',()=>{
 for(const mode of ['light','dark']){const theme=resolveTheme(builtinTheme(mode));assert.equal(theme.mode,mode);assert.equal(Object.keys(theme.colors).length,COLOR_TOKENS.length);}
 assert.equal(STORY_COLOR_MAP.line,'reading-border');
});
test('base color changes derive actions, selections and reading surfaces',()=>{
 const original=resolveTheme(builtinTheme('light'));
 const changed=resolveTheme({...builtinTheme('light'),colors:{accent:'#325fa5',canvas:'#f9fafb'}});
 assert.equal(changed.colors['action-primary-bg'],'#325fa5');
 assert.equal(changed.colors['reading-bg'],'#f9fafb');
 assert.notEqual(changed.colors['selection-bg'],original.colors['selection-bg']);
 const explicit=resolveTheme({...builtinTheme('light'),colors:{accent:'#325fa5','selection-bg':'#eeeeee'}});
 assert.equal(explicit.colors['selection-bg'],'#eeeeee');
});
test('invalid payloads and insufficient contrast are rejected',()=>{
 for(const value of [null,[],{...builtinTheme('light'),version:2},{...builtinTheme('light'),css:'body{}'},
 {...builtinTheme('light'),colors:{unknown:'#fff'}},{...builtinTheme('light'),colors:{accent:'url(https://example.invalid)'}},
 {...builtinTheme('light'),colors:{text:'#f5f3f7'}},{...builtinTheme('light'),colors:{canvas:'rgba(255,255,255,.2)'}}])assert.throws(()=>resolveTheme(value));
});
test('failed themes and incomplete appearance messages cannot partially update DOM',()=>{
 const writes=new Map();const root={style:{setProperty:(key,value)=>writes.set(key,value)},dataset:{},dispatchEvent:()=>{}};
 applyTheme(builtinTheme('dark'),root);const before=Array.from(writes);
 assert.throws(()=>applyTheme({...builtinTheme('light'),colors:{text:'#f5f3f7'}},root));assert.deepEqual(Array.from(writes),before);
 const previous=globalThis.document;globalThis.document={documentElement:root};
 try{
  assert.equal(applyAppearance({version:1,mode:'light',colors:{'--canvas':'#fff'}}),false);assert.deepEqual(Array.from(writes),before);
  const theme=resolveTheme(builtinTheme('light'));const colors=Object.fromEntries(Object.entries(theme.colors).map(([key,value])=>['--'+key,value]));
  assert.equal(applyAppearance({version:1,mode:'light',colors}),true);assert.equal(root.dataset.theme,'light');assert.equal(writes.get('--reading-border'),theme.colors['reading-border']);
  assert.equal(applyAppearance({version:1,mode:'dark',colors:{...colors,'--canvas':'red;position:fixed'}}),false);assert.equal(root.dataset.theme,'light');
 }finally{globalThis.document=previous;}
});

test('file themes resolve and persisted legacy and custom choices restore',()=>{
 const writes=new Map(),dataset={};
 const root={dataset,style:{setProperty:(k,v)=>writes.set(k,v)},dispatchEvent(){}};
 const previous=globalThis.document,storage=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
 const values=new Map();
 const definitionKey='sr-studio-theme-definition';
 globalThis.document={documentElement:root};
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)}});
 try{
  assert.equal(builtinTheme('dark').id,'neutral-gray');
  assert.equal(builtinTheme('light').id,'warm-white');
  for(const scheme of schemes){
   setTheme(scheme);
   assert.equal(values.get(definitionKey),JSON.stringify(scheme.id));
   dataset.themeId='';
   initializeTheme();
   assert.equal(dataset.themeId,scheme.id);
   assert.equal(writes.get('--reading-bg'),scheme.colors.canvas);
   assert.equal(writes.get('--action-primary-bg'),scheme.colors.accent);
  }
  for(const [id,name,expected] of [
   ['graphite','石墨灰','neutral-gray'],['slate','夜岩蓝','rock-gray'],['umber','烟褐','neutral-gray'],
   ['parchment','砂纸','paper-walnut'],['mist','雾银','warm-white'],['porcelain','瓷白','warm-white'],
   ['deep-sea','深海','rock-gray'],['pine','松针','neutral-gray'],['linen','亚麻','paper-walnut'],
   ['glacier','冰川','warm-white'],['mauve','藕灰','shell-rose'],
  ]){
   const mode=['neutral-gray','rock-gray'].includes(expected)?'dark':'light';
   const scheme=schemes.find(item=>item.id===expected)??builtinTheme(mode);
   values.set('sr-studio-theme',mode);
   values.set(definitionKey,JSON.stringify({version:1,id,name,baseMode:scheme.baseMode,colors:{}}));
   initializeTheme();
   assert.equal(dataset.themeId,scheme.id);
   assert.equal(writes.get('--canvas'),scheme.colors.canvas);
   values.set(definitionKey,JSON.stringify(id));
   initializeTheme();assert.equal(dataset.themeId,scheme.id);
  }
  values.set(definitionKey,JSON.stringify({version:1,id:'light',name:'浅色',baseMode:'light'}));
  initializeTheme();assert.equal(dataset.themeId,'warm-white');
  values.set(definitionKey,JSON.stringify('removed')); values.set('sr-studio-theme','light');
  initializeTheme();assert.equal(dataset.themeId,'warm-white');
  setTheme({version:1,id:'mine',name:'My light',baseMode:'light',colors:{canvas:'#fafafa'}});
  initializeTheme();assert.equal(dataset.themeId,'mine');assert.equal(writes.get('--canvas'),'#fafafa');
 }finally{globalThis.document=previous;if(storage)Object.defineProperty(globalThis,'localStorage',storage);else delete globalThis.localStorage;}
});

test('reloading data themes isolates invalid files, protects basic IDs and removes stale choices',t=>{
 const warn=t.mock.method(console,'warn',()=>{});
 const source=basic['neutral-gray.json'];
 const extra={...source,id:'new',names:{'zh-CN':'新增',en:'New',ja:'追加'}};
 const catalog=createThemeCatalog(basic);
 catalog.loadThemeFiles([source,{...extra,colors:{...source.colors,ink:source.colors.canvas}},extra]
  .map((theme,i)=>({file:i+'.json',theme})));
 assert.equal(warn.mock.callCount(),2);
 assert.equal(catalog.getThemeOptions().length,3);
 assert.deepEqual(catalog.getThemeOptions().at(-1).names,extra.names);
 catalog.loadThemeFiles([]);
 assert.equal(catalog.getThemeOptions().length,2);
});
