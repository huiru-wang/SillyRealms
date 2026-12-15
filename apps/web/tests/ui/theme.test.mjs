import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {contrast,resolveTheme,applyTheme,applyAppearance,readAppearance,COLOR_TOKENS,STORY_COLOR_MAP} from '../../src/styles/theme-colors.ts';
import {readThemeDirectory} from '@sillyrealms/sdk/theme-directory';
import {createThemeCatalog} from '../../src/styles/theme-catalog.ts';

const directory=new URL('../../../../data/initial/interface-themes/',import.meta.url);
const basic=Object.fromEntries(readdirSync(directory).map(id=>[id,{
 manifest:JSON.parse(readFileSync(new URL(id+'/manifest.json',directory),'utf8')),
 css:readFileSync(new URL(id+'/theme.css',directory),'utf8')
}]));
const legacy=JSON.parse(readFileSync(new URL('../../../../scripts/fixtures/legacy-interface-theme.json',import.meta.url),'utf8'));
const catalog = createThemeCatalog(basic);
assert.deepEqual(catalog.getThemeOptions().map(option=>option.names['zh-CN']), ['暗色','亮色']);
catalog.loadThemeFiles([{file:'imported.json',theme:legacy}]);
const {initializeTheme,builtinTheme,setTheme} = catalog;
const schemes = catalog.getThemeOptions().map(option=>option.definition);

test('both built-in palettes resolve complete contrast-checked contracts',()=>{
 for(const mode of ['light','dark']){const theme=resolveTheme(builtinTheme(mode));assert.equal(theme.mode,mode);assert.equal(Object.keys(theme.colors).length,COLOR_TOKENS.length);}
 assert.equal(STORY_COLOR_MAP.line,'reading-border');
});
test('default themes keep secondary text, control edges and focus legible across states',()=>{
 for(const mode of ['dark','light']){
  const {colors}=resolveTheme(builtinTheme(mode));
  const check=(foreground,background,minimum)=>{
   const ratio=contrast(colors[foreground],colors[background]);
   assert.ok(ratio>=minimum,mode+' '+foreground+' / '+background+': '+ratio.toFixed(2)+' < '+minimum);
  };
  check('text-muted','surface-hover',5.5);
  for(const state of ['surface-active','selection-bg'])check('text-muted',state,4.75);
  for(const surface of ['surface','canvas']){
   check('control-border',surface,3);
   check('focus',surface,3);
  }
  check('selection-border','selection-bg',3);
  assert.notEqual(colors.focus,colors.accent);
  assert.notEqual(colors['selection-bg'],colors['surface-active']);
 }
});
test('directory themes inherit their own mode and explicit overrides win without changing legacy files',()=>{
 const local=createThemeCatalog(basic);
 const modes=['dark','light'];
 const items=modes.map(mode=>{
  const file='partial-'+mode;
  const manifest={...basic[builtinTheme(mode).id].manifest,id:file};
  const css='.theme-'+mode+' {--accent:'+(mode==='dark'?'#C4BCF7':'#514086')+'}';
  return {file,theme:{manifest,css}};
 });
 local.loadThemeFiles([...items,{file:'legacy.json',theme:legacy}]);
 const [dark,light,old]=local.getThemeOptions().slice(2);
 for(const {definition} of [dark,light]){
  const base=builtinTheme(definition.baseMode);
  const {colors}=resolveTheme(definition);
  assert.equal(colors['control-border'],base.colors['control-border']);
  assert.equal(colors['shadow-color'],resolveTheme(base).colors['shadow-color']);
  assert.equal(colors['action-primary-bg'],definition.baseMode==='dark'?'#C4BCF7':'#514086');
  assert.equal(colors['selection-bg'],base.colors['selection-bg']);
 }
 assert.equal(old.definition.colors.canvas,legacy.colors.canvas);
 assert.equal(old.definition.colors['control-border'],undefined);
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

test('file themes resolve and current stored and custom choices restore',()=>{
 const writes=new Map(),dataset={};
 const root={dataset,style:{setProperty:(k,v)=>writes.set(k,v)},dispatchEvent(){}};
 const previous=globalThis.document,storage=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
 const values=new Map();
 const definitionKey='sr.v34.theme';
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
  values.delete(definitionKey);
  values.set('sr-studio-theme-definition',JSON.stringify('warm-white'));
  values.set('sr-studio-theme','light');
  initializeTheme();assert.equal(dataset.themeId,'neutral-gray');
  setTheme({version:1,id:'mine',name:'My light',baseMode:'light',colors:{canvas:'#fafafa'}});
  initializeTheme();assert.equal(dataset.themeId,'mine');assert.equal(writes.get('--canvas'),'#fafafa');
 }finally{globalThis.document=previous;if(storage)Object.defineProperty(globalThis,'localStorage',storage);else delete globalThis.localStorage;}
});

test('reloading data themes isolates invalid files, protects basic IDs and removes stale choices',t=>{
 const warn=t.mock.method(console,'warn',()=>{});
 const source={...legacy,id:'neutral-gray'};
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

test('independent light and dark themes restore by ID and scope and clear their frame styles',t=>{
 const catalog=createThemeCatalog(basic);
 const packages=['light','dark'].map(mode=>{
   const file='cream-wild-pixel-'+mode;
   const base=basic[mode==='dark'?'neutral-gray':'warm-white'];
   const css=base.css+`
     [data-model-list] .sr-workspace-item{border-color:var(--stroke)}
     [data-preset-list] .sr-workspace-item[aria-current="page"]{border-color:var(--accent)}
     [data-plugin-list] .sr-workspace-item[aria-current="page"]{border-color:var(--accent)}
     .sr-composer{border-color:var(--stroke)}`;
   return {file,theme:{manifest:{...base.manifest,id:file},css}};
 });
 catalog.loadThemeFiles(packages);
 const [light,dark]=catalog.getThemeOptions().slice(2);
 assert.notEqual(light.definition.id,dark.definition.id);
 assert.equal(light.definition.baseMode,'light');
 assert.equal(dark.definition.baseMode,'dark');
 function surface(){
   const colors=new Map(),children=new Set(),classes=new Set();
   const doc={head:{append(node){children.add(node);node.isConnected=true;}},
     createElement:()=>({remove(){children.delete(this);this.isConnected=false;}})};
   const root={ownerDocument:doc,style:{setProperty:(key,value)=>colors.set(key,value)},
     classList:{toggle:(key,on)=>on?classes.add(key):classes.delete(key)},dataset:{},dispatchEvent(){}};
   doc.documentElement=root;
   return {doc,colors,classes,sheet:()=>[...children][0]?.textContent};
 }
 const host=surface(),frame=surface(),values=new Map();
 for(const [key,value] of Object.entries({
   document:host.doc,getComputedStyle:()=>({getPropertyValue:key=>host.colors.get(key)}),
   localStorage:{getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)}
 })){
   const previous=Object.getOwnPropertyDescriptor(globalThis,key);
   Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
   t.after(()=>previous?Object.defineProperty(globalThis,key,previous):delete globalThis[key]);
 }
 for(const {definition} of [dark,light]){
   values.set('sr.v34.theme',JSON.stringify(definition.id));
   values.set('sr-studio-theme',definition.baseMode);
   catalog.initializeTheme();
   assert.equal(host.doc.documentElement.dataset.themeId,definition.id);
   catalog.setTheme(definition);
   assert.equal(values.get('sr.v34.theme'),JSON.stringify(definition.id));
   values.set('sr-studio-theme',definition.baseMode==='light'?'dark':'light');
   catalog.initializeTheme();
   assert.equal(host.doc.documentElement.dataset.theme,definition.baseMode);
   assert.equal(host.classes.has('theme-'+definition.baseMode),true);
   assert.equal(host.colors.get('--canvas'),definition.colors.canvas);
   assert.match(host.sheet(),/\[data-model-list\] \.sr-workspace-item\{/);
   assert.match(host.sheet(),/\[data-preset-list\] \.sr-workspace-item\[aria-current="page"\]/);
   assert.ok(host.sheet().includes('[data-plugin-list] .sr-workspace-item[aria-current="page"]'));
   const appearance=readAppearance();
   globalThis.document=frame.doc;
   assert.equal(applyAppearance(appearance),true);
   assert.match(frame.sheet(),/\.sr-composer:where\(\.frame-composer/);
   const installed=frame.sheet();
   assert.equal(applyAppearance({...appearance,sheet:'.sr-button{background-color:url(https://example.invalid)}'}),false);
   assert.equal(frame.sheet(),installed);
   const scoped={...appearance,sheet:'.theme-'+definition.baseMode+' .sr-button{color:#fff}'};
   assert.equal(applyAppearance(scoped),true);
   assert.equal(applyAppearance({...scoped, mode:definition.baseMode==='light'?'dark':'light'}),false);
   assert.equal(frame.doc.documentElement.dataset.theme,definition.baseMode);
   globalThis.document=host.doc;
 }
 catalog.forgetTheme(light.definition.id);
 assert.equal(host.doc.documentElement.dataset.themeId,'warm-white');
 assert.equal(values.get('sr.v34.theme'),JSON.stringify('warm-white'));
 assert.equal(catalog.getThemeOptions().length,3);
 assert.ok(catalog.getThemeOptions().includes(dark));
 catalog.initializeTheme();
 assert.equal(host.sheet(),undefined);
 const reset=readAppearance();
 globalThis.document=frame.doc;
 assert.equal(applyAppearance(reset),true);
 assert.equal(frame.sheet(),undefined);
});

test('directory themes validate localized names, contrast, allowed components and bounded rule expansion',()=>{
 const metadata=basic['warm-white'].manifest;
 for(const [manifest,css] of [
   [{...metadata,name:{en:'Only English'}},'.theme-light{}'],
   [metadata,'.theme-light{--text:#ffffff;--surface:#ffffff}'],
   [metadata,'@import "external.css"'],[metadata,'.unknown{color:#fff}'],
   [metadata,'.sr-dialog{position:fixed}'],[metadata,'body{--unregistered:#fff}'],
   [metadata,Array(500).fill('.sr-dialog').join(',')+'{'+Array(300).fill('color:#fff').join(';')+'}']
 ])assert.throws(()=>readThemeDirectory({manifest,css}));
});

test('themes can combine an action or a list context with the public status of a control',()=>{
 const manifest=basic['warm-white'].manifest;
 const css=[
   '.sr-button[data-action="test-connection"][data-status="success"]{color:var(--success)}',
   '[data-model-list] .sr-badge[data-status="default"]{border-color:var(--accent)}',
 ].join('\n');
 assert.equal(readThemeDirectory({manifest,css}).sheet,css);
 assert.throws(()=>readThemeDirectory({manifest,css:'.sr-button[title="success"]{color:#fff}'}));
});

test('a package has one fixed appearance even when it only defines global rules',()=>{
 const manifest=basic['warm-white'].manifest;
 assert.equal(readThemeDirectory({manifest,css:'body {--radius-item: 0}'}).definition.baseMode,'light');
 for(const css of [
   '.theme-light {} .theme-dark {}',
   '.theme-dark, .theme-light { --radius-item: 0 }',
   '.theme-dark { --radius-item: 0 } .theme-light .sr-button { color: #fff }',
 ])assert.throws(()=>readThemeDirectory({manifest,css}),/每个主题只允许一种外观/);
});

test('the author selector table matches the SDK and its CSS examples are accepted', async () => {
 const {themeTargets,themeClass} = await import('@sillyrealms/sdk/theme-contract');
 const {parseThemeStyle} = await import('@sillyrealms/sdk/theme-style');
 const docs = readFileSync(new URL('../../../../docs/design/UI-SPEC.md',import.meta.url),'utf8');
 const table = docs.split('| 位置 | 公开组件选择器 |')[1].split('\n\n')[0];
 const documented = Array.from(table.matchAll(/`\.(sr-[a-z-]+)`/g), match => match[1]).sort();
 assert.deepEqual(documented,Object.keys(themeTargets).map(themeClass).sort());
 for (const [,css] of docs.matchAll(/```css\n([\s\S]*?)```/g)) parseThemeStyle(css);
});

test('scene rules and bounded material values survive normalization and frame revalidation', async () => {
 const {parseThemeStyle} = await import('@sillyrealms/sdk/theme-style');
 const source = `.theme-dark {--composer-material:glass;--radius-composer:0}
 body {--composer-material:solid;--radius-composer:32px}
 .sr-command-option[aria-selected="true"],.sr-composer-button[aria-pressed="true"]{color:var(--text)}
 .sr-session-toolbar,.sr-world-content,.sr-preset-section{border-radius:2px}
 [data-world-viewport] .sr-button[aria-current="page"]{color:var(--accent)}`;
 const normalized = parseThemeStyle(source).sheet;
 const host = parseThemeStyle(normalized,false,'dark'), frame = parseThemeStyle(normalized,true,'dark');
 assert.equal(host.sheet,normalized);
 assert.equal(parseThemeStyle('[data-world-viewport]\t.sr-button{color:#fff}',true).sheet,'');
 assert.equal(host.material,'solid');
 assert.equal(frame.material,'solid');
 assert.match(frame.sheet,/\.sr-command-option\[aria-selected="true"\]:where\(\[data-sr-composer-surface\] \*\)/);
 assert.doesNotMatch(frame.sheet,/sr-session-toolbar|sr-world-content|sr-preset-section|data-world-viewport/);
 for (const rule of ['body{--composer-material:inherit}','body{--radius-composer:33px}',
   'body{--radius-composer:-1px}', '.sr-command-menu{backdrop-filter:blur(4px)}',
   '.sr-composer-editor::placeholder{color:#fff}']) assert.throws(()=>parseThemeStyle(rule));
});
