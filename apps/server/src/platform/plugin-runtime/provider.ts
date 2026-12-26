import {z} from 'zod';
import type {Script} from '../../infra/script/index.js';
import type {PluginDataAPI,ToolDeclaration} from '@sillyrealms/contracts/plugin';
import type {Target} from '@sillyrealms/contracts/session';
import type {JsonObject} from '@sillyrealms/contracts/stage';
import type {Package} from '../plugins/index.js';
import type {Scope,CapabilityProvider,ToolCandidate,ToolResult,ContextContribution} from '../agent/provider.js';
import type {Source,CompletedHook} from '../session-runtime/extension.js';
import {ports,runDataPorts,hookPorts} from './ports.js';

function projection(providerId:string,{executionId,mode,input,target,definition,model}:Scope){
  return {providerId,executionId,mode,input,target,definition,model};
}
function parameters(tool:ToolDeclaration){
  const entries=Object.entries(tool.arguments??{});
  return {type:'object',additionalProperties:false,required:entries.map(([k])=>k),
    properties:Object.fromEntries(entries.map(([k,type])=>[k,{type}]))};
}
const object=z.record(z.string(),z.json());
export function source(bundle:Package,script:Script|undefined,pluginData:PluginDataAPI,resourceVersion:string):Source {
  const {id,name,runtime,version,ui}=bundle.manifest;
  const declaration=runtime?.provider;
  const tools=declaration?.tools??[];
  const completed=runtime?.hooks?.includes('run.completed');
  const finish:CompletedHook=(input,ctx)=>script!.callIndependent({
    path:['hooks','run.completed'],args:[input],context:{sessionId:ctx.sessionId},
    signal:ctx.signal,captureError:!!ctx.span,strictPortArgs:true,ports:{
      ...hookPorts(pluginData,ctx),
      'agent.complete':ctx.agent.complete as (raw:unknown)=>Promise<unknown>,
    },
  });
  async function components(target:Target,requested:Parameters<NonNullable<Source['components']>>[1],signal:AbortSignal){
    signal.throwIfAborted();
    if(!target.sessionId)throw Error('SESSION_REQUIRED');
    return bundle.components(requested);
  }
  const bind:NonNullable<Source['bind']>=(target,binding)=>{
    function invoke(scope:Scope,method:'variables'|'context') {
      const context=method==='context';
      const api=ports(pluginData,scope.history,false);
      const data=context?binding.runData:binding.variablesRunData;
      if(data) Object.assign(api,runDataPorts(data,scope.signal));
      return script!.call({path:['provider',method],signal:scope.signal,context:{...target,mode:binding.mode},
        args:[projection(id,scope)],ports:api});
    }
    const provider:CapabilityProvider={id,contextRole:name,
      ...(binding.need.skillNames?.length&&{current:()=>!binding.instanceSignal?.aborted}),
      ...(binding.need.includeVariables&&declaration?.variables?.length&&{async variables(scope:Scope){
        const value=object.parse(await invoke(scope,'variables'));
        if(Object.keys(value).some(k=>!declaration.variables!.includes(k)))throw Error('UNDECLARED_VARIABLE');
        return value;
      }}),
      ...(binding.need.includeContext&&declaration?.context&&{async context(scope:Scope){
        return await invoke(scope,'context') as ContextContribution[];
      }}),
      tools(scope){
        return tools.filter(t=>binding.need.toolNames.includes(t.name)).map((tool):ToolCandidate=>({
          name:tool.name,description:tool.description,parameters:parameters(tool),
          async execute(args:JsonObject,signal:AbortSignal){
            const output=await script!.call({path:['provider','tools',tool.name],args:[args,projection(id,scope)],signal,
              context:{...target,mode:binding.mode},ports:ports(pluginData,scope.history,binding.mode==='run')}) as ToolResult;
            if(output.references?.some(ref=>ref.source!==id))throw Error('INVALID_REFERENCE');
            return output;
          },
          display(value){return {label:tool.title,summary:value.summary??''};},
        }));
      }};
    const skills=bundle.skills.filter(s=>binding.need.skillNames?.includes(s.name))
      .map(s=>({...s,provider:id,view:bundle.view,instance:resourceVersion}));
    return {skills,revision:version,
      ...declaration&&(binding.need.includeVariables||binding.need.includeContext||binding.need.toolNames.length)&&{provider},
      ...completed&&binding.mode==='run'&&{hooks:{'run.completed':finish}}};
  };
  return {id,title:name,kind:'plugin',tools,runDataNamespace:'plugin/'+id,available:()=>true,...(ui&&{
    readUI:()=>({ui:{kind:'plugin' as const,name,version:resourceVersion,components:ui.components??[],slots:ui.slots??[],messageRules:ui.messageRules??[]}}),
    components,resourceVersion:()=>resourceVersion}),...((declaration||completed||bundle.skills.length)&&{bind})};
}
