import {it,expect} from 'vitest';
import {parseManifest,compareVersion} from './manifest.js';
const base={id:'test/static',name:'Demo',specVersion:"0.1",version:'1.0.0'};
const parts={id:'shared',name:{default:'Bag',translations:{ja:'バッグ'}}};
const slot={...parts,component:'Bag',slot:'sidebar.right'};
const rule={...parts,description:'Inventory',roles:['assistant'],pattern:'hi',replacement:{type:'html',text:'Hello'}};
const ui={components:[{id:'Bag',path:'components/Bag.tsx'}],slots:[slot],messageRules:[rule]};
it('accepts static, text-only and mixed declarations and rejects the entire invalid manifest',()=>{
  expect(parseManifest({...base,ui}).ui).toEqual(ui);
  const described={...ui,slots:[{...slot,description:'Inventory'}]};
  expect(()=>parseManifest({...base,ui:described})).toThrow(expect.objectContaining({packageField:'test/static.manifest.json.ui.slots.0.description'}));
  expect(parseManifest({...base,ui:{messageRules:[rule]}}).runtime).toBeUndefined();
  for(const invalid of [{}, {stage:'Bag'}, {composer:[]},{viewData:{}},{components:ui.components},
    {slots:[slot,slot]},{messageRules:[rule,rule]},
    ...[{component:'Other'},{meta:{}},{name:'  '},{id:' x'},{slot:'world.sidebar'},{icon:'i'},
      {description:{default:'Demo',translations:{ja:'例'}}}].map(x=>({slots:[{...slot,...x}]})),
    ...[{pattern:'['},{flags:'gg'},{flags:'y'},{roles:[]},{roles:['user','user']},
      {replacement:{type:'component',component:'Other'}}].map(x=>({messageRules:[rule,{...rule,id:'b',...x}]}))])
    expect(()=>parseManifest({...base,ui:'slots' in invalid||'messageRules' in invalid?{...ui,...invalid}:invalid})).toThrow();
});

it('declares the exact completed hook key only once in protocol 0.1',()=>{
  const parse=(...hooks:string[])=>parseManifest({...base,runtime:{entry:'quickjs',path:'runtime/main.js',hooks}});
  expect(parse('run.completed').runtime?.hooks).toEqual(['run.completed']);
  for(const key of ['run/completed','RunCompleted','run.completed\n'])expect(()=>parse(key)).toThrow();
  expect(()=>parse('run.completed','run.completed')).toThrow();
});

it('enforces the protocol type, SemVer identifiers, host boundaries and precedence without rounding',()=>{
  const valid={...base,settings:'components/Settings.tsx'};
  for(const specVersion of [8,'8',0.1,'0.2',null])expect(()=>parseManifest({...valid,specVersion})).toThrow();
  for(const value of ['v1.2.0','1.0','01.0.0','1.0.0-01','1.0.0+.','1.0.0-x..y','1.0.0-β']){
    expect(()=>parseManifest({...valid,version:value})).toThrow();
    expect(()=>parseManifest({...valid,minHostVersion:value})).toThrow();
  }
  for(const minHostVersion of ['0.1.0','0.1.0-rc.1','0.1.0+build.1'])
    expect(parseManifest({...valid,minHostVersion}).minHostVersion).toBe(minHostVersion);
  expect(()=>parseManifest({...valid,minHostVersion:'0.1.1-beta'})).toThrow('HOST_VERSION_UNSUPPORTED');
  const versions=['1.0.0-alpha','1.0.0-alpha.1','1.0.0-alpha.beta','1.0.0-beta.2','1.0.0-beta.11',
    '1.0.0-rc.1','1.0.0','1.9.0','1.10.0','9007199254740992.0.0','9007199254740993.0.0'];
  for(const [i,v] of versions.entries()){
    expect(parseManifest({...valid,version:v}).version).toBe(v);
    if(i)expect(compareVersion(v,versions[i-1]!)).toBeGreaterThan(0);
  }
  expect(compareVersion('1.0.0+build.01','1.0.0+2')).toBe(0);
});
