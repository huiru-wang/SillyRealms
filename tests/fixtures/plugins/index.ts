import {ZipFile,createPlugins,createPluginRuntime,pluginSchema,createSessionRuntime} from '@sillyrealms/server/testing';
import {buffer} from 'node:stream/consumers';
import {onTestFinished} from 'vitest';
import {environment} from '../session-sources.js';
import {standard} from '../model-credentials.js';

export const id='demo/test';
export const manifest={specVersion:"0.1",id,version:'1.0.0',name:'Demo',settings:'components/Setting.tsx',
  ui:{components:[{id:'Demo',path:'components/Scene.tsx'}],
    slots:[{id:'demo',name:'Demo',slot:'header',component:'Demo'}]},
  agent:{id:'story',path:'agents/story.json'},
  runtime:{entry:'quickjs',path:'runtime/main.js',provider:{variables:['name'],context:true,tools:[
    {name:'note',title:'记录',description:'Save note',arguments:{}},{name:'other',title:'其他',description:'Other tool',arguments:{}}]},
    hooks:['Stop']}};
export const script=`({
  provider:{
    async variables(scope,ctx){
      const values=await ctx.history.recent(2);
      if(typeof process!=='undefined'||typeof require!=='undefined'||typeof fetch!=='undefined'||ctx.pluginData.set||ctx.agent||ctx.events)throw Error();
      return {name:ctx.runtimeConfig.provider.other?.public??('test-'+values.length)};
    },
    context(scope,ctx) {
      if(ctx.pluginData.delete||ctx.agent||ctx.events||scope.providerId!=='demo/test')throw Error();
      return [{retention:'history',content:'data-'+scope.input,ext_data:{reason:'example'}}];
    },
    tools:{
      async note(args,scope,ctx){
        const target={scope:'notes',scopeId:ctx.sessionId};
        const addr={...target,key:'k'};
        if(ctx.agent||ctx.events||ctx.mode!==scope.mode)throw Error();
        if(ctx.mode==='execute'){
          if(ctx.pluginData.set||ctx.pluginData.delete)throw Error();
          return {text:'readonly-'+(await ctx.pluginData.list(target)).items.length};
        }
        const prior=await ctx.pluginData.get(addr);
        const item=await ctx.pluginData.set({...addr,value:scope.input});
        const rows=await ctx.pluginData.list(target);
        if(rows.items[0].version!==item.version)throw Error();
        if(scope.input==='fail')throw Error('after commit');
        if(scope.input==='delete')await ctx.pluginData.delete(addr);
        return {text:'saved-'+(prior?.version??0),summary:'已保存',references:[{source:scope.input==='fake'?'world':scope.providerId,ref_id:'item'}]};
      },
      other(){throw Error('not selected')}
    }
  },
  hooks:{Stop(input,ctx){if(ctx.agent||!ctx.pluginData.set||!ctx.runData.set||ctx.history||ctx.sessionId!==input.sessionId)throw Error();return {deny:true};}}
})`;
export function pack(meta:unknown=manifest,code=script,files:Record<string,string>={}){
  const zip=new ZipFile();
  const body=buffer(zip.outputStream);
  for(const [file,text] of Object.entries({'manifest.json':JSON.stringify(meta),'runtime/main.js':code,
    'agents/story.json':JSON.stringify({...standard,id:'story',plugins:{[id]:{disabledTools:['other']}}}),
    'components/Scene.tsx':"import Widget from './Widget';export default Widget;",
    'components/Setting.tsx':"import Widget from './Widget';export default Widget;",
    'components/Widget.tsx':'export default ()=>null;',...files}))zip.addBuffer(Buffer.from(text),file);
  zip.end();
  return body;
}
export async function mounted(afterInstall?:()=>void,registration:Parameters<typeof createPlugins>[3]={}){
  const env=await environment();
  const {db,presets,deps,runtime,definition,services}=env;
  db.exec(pluginSchema);
  const attach=(r:ReturnType<typeof createSessionRuntime>)=>createPlugins(db,deps.root,createPluginRuntime(r,(...args)=>{presets.install(...args);afterInstall?.();}),registration);
  const plugins=attach(runtime);
  env.catalog.extensions=plugins.extensions;
  env.catalog.displayOrder=services.displayOrder=plugins.displayOrder;
  const resolve=services.resolve;
  services.resolve=(...args)=>{
    for(const p of plugins.extensions())if(p.enabled&&p.hooks.length)env.extraHooks.add(p.id);
    return resolve(...args);
  };
  services.uiStatus=plugins.uiStatus;
  // As in the host, stop outstanding work before waiting for retired workers to drain.
  onTestFinished(async()=>{await runtime.close();await plugins.close();});
  definition.instructions=[{id:'node',content:'<%- providers["demo/test"].name %>'}];
  definition.providers=[id];
  definition.tools=[{provider:id,name:'note'}];
  definition.context={maxContextTokens:90000,maxOutputTokens:128};
  const original=services.bindText;
  services.bindText=async(...args)=>({...await original(...args),contextWindow:100000});
  return {...env,plugins,attach};
}

export const quest='demo/quest',peer='demo/peer';
export function mismatchedPack(id:string){
  return pack({specVersion:"0.1",id,version:'1.0.2',name:id,runtime:{entry:'quickjs',path:'runtime/main.js',
    hooks:['run.completed']}},'({hooks:{completed(){}}})');
}
export function completedPack(id:string,body:string,provider?:{variables?:string;context?:string},version='1.0.0'){
  const declaration=provider&&{...provider.variables&&{variables:['name']},...provider.context&&{context:true}};
  const code=provider?'provider:{'+Object.values(provider).join(',')+'},':'';
  return pack({id,name:id,specVersion:"0.1",version,runtime:{entry:'quickjs',path:'runtime/main.js',
    provider:declaration,hooks:['run.completed']}},'({'+code+'hooks:{async "run.completed"(input,ctx){'+body+'}}})');
}

export const storyId='plugin:demo/quest#story';
export function storyPack(body:string,providers=[quest],instructions=['Start']){
  return pack({id:quest,name:'Quest',version:'1.0.0',specVersion:"0.1",agent:manifest.agent,
    runtime:{entry:'quickjs',path:'runtime/main.js',hooks:['run.completed'],provider:{context:true}}},
    '({provider:{context(){return [{retention:"temporary",content:"temporary hint"}]}},hooks:{async "run.completed"(input,ctx){'+body+'}}})',
    {'agents/story.json':JSON.stringify({...standard,id:'story',instructions:instructions.map((content,i)=>({id:'i'+i,content})),plugins:providers.includes(peer)?{}:{[peer]:{enabled:false}},
      context:{maxContextTokens:20000,maxOutputTokens:128}})});
}

export async function installZip(call:(path:string,method:string,payload:unknown)=>Promise<{installId:string}>,zip:Uint8Array){
  const {installId}=await call('/plugins/inspect','POST',zip);
  await call('/plugins/install','POST',{installId});
}
