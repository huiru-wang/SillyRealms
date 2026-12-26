import {openDatabase} from '../../infra/sqlite/connection.js';
import type {TraceStart,Summary,Changed} from '@sillyrealms/contracts/trace';
import {directory} from './lifecycle.js';
import {query} from './query.js';
import {recorder,type Write} from './recorder.js';
import {store,type Store} from './store.js';

export function createTrace(root:string,notify:(event:Changed)=>void){
  let location:ReturnType<typeof directory>|undefined;
  try{location=directory(root);}catch{console.error({code:'TRACE_DIRECTORY_UNAVAILABLE'});}
  let db:ReturnType<typeof openDatabase>|undefined;
  let writer:Store|undefined;
  let reader:ReturnType<typeof query>|undefined;
  const lost=new Map<string,Set<string>>();
  const failed=(sid:string,id?:string)=>id?!!lost.get(sid)?.has(id):lost.has(sid);
  function open(){
    if(reader)return reader;
    if(!location||closed)throw Error('TRACE_UNAVAILABLE');
    location.create();
    db=openDatabase({root:location.path,file:'trace.sqlite'});
    writer=store(db);
    return reader=query(db,failed);
  }
  const batches=new Map<Summary,Write[]>();
  let timer:ReturnType<typeof setTimeout>|undefined,closed=false;
  function flush(){
    timer=undefined;
    for(const [item,jobs] of batches){
      const created=item.revision===0;
      item.revision++;
      try{
        open();
        db!.transaction(()=>{
          for(const write of jobs)write(writer!);
          writer!.update(item);
        });
      }catch{
        const ids=lost.get(item.sessionId)??new Set<string>();
        if(!ids.has(item.executionId))console.error({code:'TRACE_WRITE_FAILED',executionId:item.executionId});
        ids.add(item.executionId);
        lost.set(item.sessionId,ids);
        item.incomplete=true;
      }
      const {sessionId,executionId,revision,incomplete}=item;
      try{notify({sessionId,executionId,revision,incomplete,created});}catch{/* Observers can disconnect. */}
    }
    batches.clear();
  }
  return {
    start(start:TraceStart){
      return recorder(start,(item,action)=>{
        if(closed)return;
        let jobs=batches.get(item);
        if(!jobs)batches.set(item,jobs=[]);
        if(action)jobs.push(action);
        timer??=setTimeout(flush,40);
      });
    },
    read:open,
    close(){
      closed=true;
      clearTimeout(timer);batches.clear();
      try{db?.close();location?.remove();}catch{console.error({code:'TRACE_CLEANUP_FAILED'});}
    },
  };
}
export type Trace=ReturnType<typeof createTrace>;
