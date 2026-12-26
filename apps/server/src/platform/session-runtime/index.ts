import {entry} from './execution.js';
import type {Execution} from '@sillyrealms/contracts/observation';
import type {Target,SessionBase,Prepared} from '@sillyrealms/contracts/session';
import {mergeUI} from './ui-selection.js';
import type {ComponentDeclaration} from '@sillyrealms/contracts/stage';
import type {RunObserver} from '../agent/execute.js';
import type {Patch} from '../sessions/index.js';
import {snapshot,registry} from './hooks.js';
import {collectUI,components} from './ui.js';
import {temporaryCalls,type RunRequest,type Services} from './invoke.js';
import {patch,mainThreadId} from './selection.js';
import {completionTasks} from './run-completed.js';
import {tasks,publish} from './run.js';

export type {Services,RunRequest,TemporaryRequest,DirectRequest} from './invoke.js';
export type {Source,LifecycleHooks,HookInputs} from './extension.js';
export {mainThreadId} from './selection.js';

export function createSessionRuntime(s:Services) {
  const background=completionTasks(s);
  const reg=registry(s.publishProvider,background.drain),active=tasks(s,reg,background);
  // A session handle can outlive many tasks. Capture one immutable target per operation.
  function sessionTasks(sessionId:string,authorize:()=>void=()=>{}){
    const taskTarget=():Target=>Object.freeze({sessionId,runtimeConfig:s.sessions.get(sessionId).runtimeConfig});
    return {
      run:async(input:RunRequest,observer:RunObserver,signal=new AbortController().signal,execution?:Execution)=>active.run(taskTarget(),input,observer,signal,authorize,execution),
      ...temporaryCalls(s,reg,taskTarget),
      stop:(threadId:string,runId:string)=>active.stop(sessionId,threadId,runId),
    };
  }
  function change(sessionId:string,body:Patch) {
    return patch(s.sessions,{requireAvailable:s.requireAvailable,requireText:s.requireText,
      defaultModel:s.defaultModel,changed:()=>publish(s,'session.configuration.updated',{sessionId})},sessionId,body);
  }
  function getSessionRuntime(sessionId:string,authorize:()=>void=()=>{}) {
    authorize();
    const session=s.sessions.get(sessionId);
    const target:Target=Object.freeze({sessionId,runtimeConfig:session.runtimeConfig});
    const main={sessionId,threadId:mainThreadId};
    function describe(current=session):SessionBase{
        const {runtimeConfig}=current;
        const tip=s.threads.tip(main);
        let effectiveAgentId:string|null=runtimeConfig.agentId;
        try {s.requireAvailable(effectiveAgentId);} catch(error) {
          if(!(error instanceof Error)||error.message!=='PRESET_MISSING') throw error;
          effectiveAgentId=null;
        }
        return snapshot({sessionId,title:current.title,runtimeConfig,effectiveAgentId,
          main:{threadId:mainThreadId,tipEntryId:tip?.entryId??null,latestRunId:tip?.runId??null,activeRun:s.threads.active(main)}});
    }
    return Object.freeze({
      target,
      describe:()=>describe(),
      async prepare(signal=new AbortController().signal,enter=false):Promise<Prepared>{
        const {ui,uiErrors}=await collectUI(reg,target,signal,s.displayOrder);
        const saved=target.runtimeConfig.ui;
        const ids=new Set([...saved.components,...saved.messageRules].map(row=>row.providerId));
        const status=s.uiStatus?.(ids,new Set([...Object.keys(ui),...uiErrors.map(e=>e.providerId)]));
        for(const providerId of status?.failed??[])uiErrors.push({providerId,kind:'source',code:'UI_SOURCE_FAILED'});
        const removed=status?.removed??new Set<string>();
        signal.throwIfAborted();
        let current=s.sessions.updateUI(sessionId,old=>mergeUI(old,ui,removed));
        // A non-null selection is backed by the sessions.model_ref foreign key.
        if(enter&&current.runtimeConfig.apiModelConfigId===null)
          current=change(sessionId,{onlyIfModelUnset:true});
        const {observationEnabled,storyAfterExpanded,storyRunAsideExpanded}=current;
        return snapshot({...describe(current),ui,uiErrors,observationEnabled,storyAfterExpanded,storyRunAsideExpanded});
      },
      components:(id:string,requested:readonly ComponentDeclaration[],signal=new AbortController().signal,version?:string)=>
        components(reg,target,id,requested,signal,version),
      ...sessionTasks(sessionId,authorize),
    });
  }
  return {getSessionRuntime,sessionTasks,invoke:entry(s.capture),register:reg.register,prepareRegistration:reg.prepareRegistration,hasExtension:(id:string)=>!!reg.lookup(id),
    extensionInUse:(id:string)=>reg.inUse(id,background.hasPending),
    async close(){await Promise.all([background.close(),active.close()]);reg.close();},...temporaryCalls(s,reg),
    patch:change,
    createThread(sessionId:string,threadId:string){
      const target={sessionId,threadId};
      s.threads.create(target);
      publish(s,'thread.created',target);
    },
    deleteTail(sessionId:string,threadId:string){
      const result=s.sessions.transaction(()=>{
        const deleted=s.threads.deleteTail({sessionId,threadId});
        s.sessions.touch(sessionId);
        return deleted;
      });
      publish(s,'run.deleted',{sessionId,...result,timestamp:Date.now()});
      return result;
    },
    removeThread(sessionId:string,threadId:string){
      if(threadId===mainThreadId) throw Error('MAIN_THREAD_REQUIRED');
      const target={sessionId,threadId};
      s.threads.remove(target);
      publish(s,'thread.deleted',target);
    },
  };
}
export type SessionRuntime=ReturnType<ReturnType<typeof createSessionRuntime>['getSessionRuntime']>;
