import {z} from 'zod';
import {createScript} from '../../infra/script/index.js';
import type {Host,Package} from '../plugins/index.js';
import type {Source,LifecycleHooks,HostHookContext} from '../session-runtime/extension.js';
import {hookPorts} from './ports.js';
import {source} from './provider.js';

type Registry={
  hasExtension(id:string):boolean;
  extensionInUse(id:string):boolean;
  prepareRegistration(id:string,hooks:{hooks?:LifecycleHooks;source?:Source;participant?:{id:string;name:string;version:string}},replacing:boolean):()=>()=>Promise<void>;
};
const keys=z.array(z.string());
const signature=z.strictObject({provider:keys,tools:keys,hooks:keys});
function equal(a:string[],b:string[]){
  if(a.length!==b.length||!a.every(item=>b.includes(item)))throw Error('PLUGIN_DECLARATION_MISMATCH');
}
async function inspect({manifest:{runtime,id:bundleId},script}:Package,signal:AbortSignal) {
  if(!runtime)return;
  if(!script?.trim())throw Error('SCRIPT_MISSING');
  const vm=createScript(script);
  try{
    const result=signature.parse(await vm.call({path:[],signal}));
    if(result.provider.includes('ui'))throw Object.assign(Error('PLUGIN_DECLARATION_MISMATCH'),{packageField:bundleId+'.provider.ui'});
    const declaration=runtime.provider;
    equal(result.provider,[
      ...declaration?.variables?.length?['variables']:[],...declaration?.context?['context']:[]]);
    equal(result.tools,declaration?.tools?.map(t=>t.name)??[]);
    equal(result.hooks,runtime.hooks??[]);
    if(!result.hooks.length&&!result.tools.length&&!result.provider.length)throw Error('EMPTY_PLUGIN_RUNTIME');
  }finally{await vm.close();}
}

export function createPluginRuntime(registry:Registry,installPreset:Host['installPreset']):Host {
  const owned=new Set<string>();
  return {
    installPreset,
    inUse:registry.extensionInUse,
    async inspect(bundle,signal) {
      const {id}=bundle.manifest;
      await inspect(bundle,signal);
      if(!owned.has(id)&&registry.hasExtension(id))throw Error('PLUGIN_ID_CONFLICT');
    },
    prepareAttachment(bundle,data,instance){
      const {id,runtime,ui,name,version}=bundle.manifest;
      if(!runtime&&!ui&&!bundle.skills.length)return;
      const notifications=runtime?.hooks?.filter(key=>key!=='run.completed');
      const completed=runtime?.hooks?.includes('run.completed');
      const worker=runtime?.provider||completed?createScript(bundle.script!):undefined;
      const observer=notifications?.length?createScript(bundle.script!):undefined;
      const hooks:LifecycleHooks={};
      for(const key of notifications??[]){
        const handle:NonNullable<LifecycleHooks[typeof key]>=(input:unknown,ctx:HostHookContext)=>
          observer!.call({path:['hooks',key],args:[input],signal:ctx.signal,captureError:ctx.captureError,context:{sessionId:ctx.sessionId},
            strictPortArgs:true,ports:hookPorts(data,ctx)});
        Object.assign(hooks,{[key]:handle});
      }
      const register=registry.prepareRegistration(id,{
        ...observer&&{hooks},...(observer||completed)&&{participant:{id,name,version}},
        source:source(bundle,worker,data,instance)
      },owned.has(id));
      return ()=>{
        const off=register();
        owned.add(id);
        return async()=>{
          const pending=off();
          owned.delete(id);
          await pending;
          await Promise.all([worker?.close(),observer?.close()]);
        };
      };
    },
  };
}
