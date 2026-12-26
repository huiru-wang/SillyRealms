import type { CapabilitySelection } from './definition.js';
import type { HistoryReader,Reference,Target } from './history.js';
import type { Declaration,Diagnostic,ModelInfo } from './model.js';
import { cancellable,copyJson,type JsonObject } from './values.js';

export type Scope=Readonly<{
  executionId:string;mode:'run'|'execute';input:string;
  definition:Readonly<{id:string;name:string} & CapabilitySelection>;model:ModelInfo;
  target?:Target;history?:HistoryReader;signal:AbortSignal;
}>;
export type ContextContribution=Readonly<{content:string;retention:'temporary'|'history';ext_data?:JsonObject}>;
export type Body=Readonly<{key:string;prompt:string;path?:readonly (string|number)[]}>;
export type RenderBodies=(keys:readonly string[],signal:AbortSignal)=>Promise<readonly string[]>;
export type ToolResult=Readonly<{text:string;data?:JsonObject;summary?:string;references?:readonly Reference[]}>;
type Maybe<T>=T|Promise<T>;
export interface ToolCandidate extends Declaration {
  execute(args:JsonObject,signal:AbortSignal,callId:string):Maybe<ToolResult>;
  compact?():ToolResult;
  beforeCommit?(result:ToolResult):ToolResult;
  validateResult?(result:ToolResult,args:JsonObject):void;
  display?(result:ToolResult):{label:string;summary:string};
}
export interface CapabilityProvider {
  readonly id:string;
  current?():boolean;
  acceptContext?(index:number,fits:boolean):boolean;
  readonly contextRole?:string;
  readonly toolNames?:readonly string[];
  readonly bodies?:readonly Body[];
  variables?(scope:Scope):Maybe<JsonObject>;
  context?(scope:Scope,render?:RenderBodies,report?:(id:string,decision:string)=>void):Maybe<readonly ContextContribution[]>;
  tools?(scope:Scope):Maybe<readonly ToolCandidate[]>;
}
export function bind(scope:Scope,providers:readonly CapabilityProvider[],diagnostics:Diagnostic[],timeout=10000) {
  const byId=new Map<string,CapabilityProvider>();
  for(const p of providers) {
    if(!p.id || p.id.trim()!==p.id || byId.has(p.id) || ['constructor','prototype','__proto__'].includes(p.id))
      throw Error('INVALID_PROVIDER');
    byId.set(p.id,Object.freeze({id:p.id,...(p.contextRole && {contextRole:p.contextRole}),
      ...(p.current&&{current:p.current.bind(p)}),...(p.acceptContext&&{acceptContext:p.acceptContext.bind(p)}),...(p.bodies && {bodies:copyJson(p.bodies)}),...(p.toolNames && {toolNames:copyJson(p.toolNames)}),
      ...(p.variables && {variables:p.variables.bind(p)}),...(p.context && {context:p.context.bind(p)}),
      ...(p.tools && {tools:p.tools.bind(p)})}));
  }
  async function invoke<T>(provider:CapabilityProvider,method:'variables'|'context'|'tools',fn:(local:Scope)=>Maybe<T>) {
    scope.signal.throwIfAborted();
    if(!provider[method]||provider.current?.()===false) return;
    const start=performance.now();
    const expiry=AbortSignal.timeout(timeout);
    const signal=AbortSignal.any([scope.signal,expiry]);
    let status='ok';
    try {
      const value=await cancellable(signal,()=>fn(Object.freeze({...scope,signal})));
      if(provider.current?.()!==false)return value;
      status='revoked';
    }
    catch {
      status=expiry.aborted?'timeout':scope.signal.aborted?'cancelled':'failed';
      scope.signal.throwIfAborted();
    } finally {
      diagnostics.push({event:'provider',provider:provider.id,method,status,ms:performance.now()-start});
    }
  }
  return {byId,invoke,scope,diagnostics};
}
export type Bound=ReturnType<typeof bind>;
