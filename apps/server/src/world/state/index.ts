import {z} from 'zod';
import {StateValidationError} from '../content/state-validation.js';
import type {WorldStore} from '../store/index.js';
import type {StateWriteResult,StateEvent,StateQueryRow} from './types.js';
import {parseStatePath,prepareStatePatch,readSnapshotPath} from './paths.js';

const target=z.strictObject({scope:z.enum(['global','session'])});
const queryRequest=z.strictObject({target,paths:z.array(z.string()).optional()});
const changeRequest=z.strictObject({target,updates:z.array(z.strictObject({path:z.string(),value:z.json()}))});
type Target=string|{worldId:string};
type Notify=(target:{worldId:string;sessionId?:string},event:StateEvent)=>unknown;
export function createState({saves,transaction}:Pick<WorldStore,'saves'|'transaction'>,notify?:Notify) {
  function query(sessionId:Target,request:unknown):StateQueryRow[]{
    const {target:{scope},paths}=queryRequest.parse(request);
    const parsed=paths?.map(p=>parseStatePath(p,scope));
    const {snapshot}=saves.state(sessionId,scope,parsed?.map(p=>p[0]));
    if(!paths||!parsed) return Object.entries(snapshot).map(([path,value])=>({path,value}));
    return paths.map((path,i)=>{
      const value=readSnapshotPath(snapshot,parsed[i]!,()=>{throw new StateValidationError('INVALID_STATE_PATH',scope,path);});
      return value===undefined?{path}:{path,value};
    });
  }
  function update(sessionId:Target,request:unknown):StateWriteResult[] {
    const {target:{scope},updates}=changeRequest.parse(request);
    saves.resolve(sessionId,scope);
    return updates.map((change):StateWriteResult=>{
      const {path,value}=change;
      try {
        const worldId=transaction(()=>{
          const [root]=parseStatePath(path,scope);
          const {snapshot,worldId}=saves.state(sessionId,scope,[root]);
          const patch=prepareStatePatch(snapshot,saves.definition(worldId,scope,root),scope,change);
          if(!patch.changed) return null;
          saves.write(sessionId,worldId,scope,root,patch.snapshot[root]!);
          return worldId;
        });
        if(worldId && notify) {
          const failed=()=>console.error({code:'STATE_OBSERVER_FAILED'});
          try {void Promise.resolve(notify({worldId,...typeof sessionId==='string'&&{sessionId}},{event:'state.changed',data:{scope,path,value}})).catch(failed);}catch{failed();}
        }
        return {path,scope,success:true,errorCode:null,errorMessage:''};
      } catch(error) {
        if(!(error instanceof StateValidationError)) throw error;
        return {path,scope,success:false,errorCode:error.code,errorMessage:error.message,stateScope:error.scope,statePath:error.path,
          ...(error.rulePath && {rulePath:error.rulePath})};
      }
    });
  }
  return {query,update};
}

export function stateNotifications(store:Pick<WorldStore,'saves'>,deliver:(id:string,name:string,data:StateEvent['data'])=>void):Notify {
  return ({sessionId,worldId},event)=>{
    const targets=event.data.scope==='global'?store.saves.ids(worldId):sessionId?[sessionId]:[];
    for(const id of targets)deliver(id,event.event,event.data);
  };
}
