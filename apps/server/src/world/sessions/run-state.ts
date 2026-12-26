import {worldProviderId} from '@sillyrealms/contracts/plugin';
import type {Content} from '../content/card.js';
import type {RunDataReader,RunDataWriter,Threads} from '../../platform/threads/index.js';
import {z} from 'zod';
import type {WorldStore} from '../store/index.js';
import {fieldsOf,patchRun,snapshot} from '../state/run.js';
import {initial} from '../state/initial.js';

const namespace='world',key='state';
type Schema=NonNullable<Content['state']>;
export function seedState(threads:Pick<Threads,'runData'>,sessionId:string,runId:string,schema:Content['state']){
  if(schema?.run?.length)threads.runData({sessionId,threadId:'main'},runId,namespace).set(key,{values:initial(schema,'run')},0);
}
const target=z.strictObject({scope:z.literal('run'),threadId:z.literal('main').optional()});
const runId=z.string().min(1).refine(id=>id.trim()===id);
const queryRequest=z.strictObject({target:target.extend({runId:runId.optional()}),paths:z.array(z.string()).optional()});
const updates=z.array(z.strictObject({path:z.string(),value:z.unknown().refine(v=>v!==undefined)}));
const editRequest=z.strictObject({target:target.extend({runId,expectedVersion:z.int().positive()}),updates});
type Notice={provider:typeof worldProviderId;event:'state.changed';data:{sessionId:string;threadId:'main';runId:string;timestamp:number;
  payload:{scope:'run';version:number}}};
type Store=Pick<Threads,'readRunData'|'runData'|'requireIdleTail'>;
export function createRunState({worlds,saves,transaction}:WorldStore,threads:Store,publish?:(notice:Notice)=>void){
  function query(sessionId:string,input:unknown){
    const {target,paths}=queryRequest.parse(input);
    saves.owner(sessionId);
    if(paths?.length===0)return [];
    const row=threads.readRunData({sessionId,threadId:'main'},namespace,key,target.runId);
    return fieldsOf(row?snapshot(row.value):{},paths).map(field=>({...field,runId:row?.runId??null,version:row?.version??null}));
  }
  function commit(worldId:string,sessionId:string,revision:number,expectedVersion:number,
    row:{version:number;value:unknown},writer:Pick<RunDataWriter,'set'>,changes:z.output<typeof updates>){
    if(saves.owner(sessionId)!==worldId||worlds.revision(worldId)!==revision)throw Error('WORLD_CONFLICT');
    if(row.version!==expectedVersion)throw Error('VERSION_CONFLICT');
    const values=snapshot(row.value);
    const next=patchRun(values,changes,id=>saves.definition(worldId,'run',id).run?.[0]);
    if(next===values)return {changed:false,version:row.version};
    return {changed:true,version:writer.set(key,{values:next},row.version).version};
  }
  function update(sessionId:string,input:unknown){
    const {target:{runId,expectedVersion},updates}=editRequest.parse(input);
    const t={sessionId,threadId:'main' as const};
    const worldId=saves.owner(sessionId),revision=worlds.revision(worldId);
    const {version}=transaction(()=>{
      const row=threads.readRunData(t,namespace,key,runId);
      if(!row)throw Error('STATE_NOT_FOUND');
      threads.requireIdleTail(t,runId);
      return commit(worldId,sessionId,revision,expectedVersion,row,threads.runData(t,runId,namespace),updates);
    },({changed,version})=>{
      if(!changed)return;
      const failed=()=>console.error({code:'STATE_OBSERVER_FAILED',runId});
      try{void Promise.resolve(publish?.({provider:worldProviderId,event:'state.changed',data:{...t,runId,timestamp:Date.now(),payload:{scope:'run',version}}})).catch(failed);}
      catch{failed();}
    });
    return updates.map(({path})=>({scope:'run' as const,path,runId,version,success:true,errorCode:null,errorMessage:''}));
  }
  function open(sessionId:string,worldId:string,revision:number,data:RunDataWriter,fields:NonNullable<Schema['run']>){
    if(saves.owner(sessionId)!==worldId||worlds.revision(worldId)!==revision)throw Error('WORLD_CONFLICT');
    const current=data.get(key);
    if(!current)throw Error('STATE_NOT_FOUND');
    const values=snapshot(current.value,fields);
    return {values,apply(changes:unknown){
      const parsed=updates.parse(changes);
      return transaction(()=>{
        const row=data.get(key);
        if(!row)throw Error('STATE_NOT_FOUND');
        return commit(worldId,sessionId,revision,current.version,row,data,parsed);
      });
    }};
  }
  return {namespace,query,update,open,inherit(data:RunDataReader|RunDataWriter,fields:NonNullable<Schema['run']>){
    const row=data.page({key,limit:1}).items[0];
    if(!row)throw Error('STATE_NOT_FOUND');
    const values=snapshot(row.value,fields);
    if('set' in data)data.set(key,{values},0);
    return values;
  }};
}
