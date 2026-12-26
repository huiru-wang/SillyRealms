import type {RunDataReader,RunDataWriter} from './run-data.js';
import type {HistoryWindow,RunRecorder,Usage,Json,JsonObject,FullEntry,Compaction,Checkpoint} from '../agent/history.js';

export type ThreadRef=Readonly<{sessionId:string;threadId:string}>;
export type Anchor={kind:'latest'}|{kind:'through';entryId:string|null};
export interface ThreadHistory extends HistoryWindow {runData(namespace:string):RunDataReader}
export interface WriteLease {
  readonly runId:string;
  readonly history:ThreadHistory;
  readonly record:RunRecorder;
  runData(namespace:string,provider:string,phase?:'variables'|'context'):RunDataWriter;
  hookData(namespace:string,provider:string,signal:AbortSignal):RunDataWriter;
  release():void;
}
export type Page={limit?:number;cursor?:string};
export type Row={id:string;seq:number;run_id:string;type:FullEntry['type'];role:string|null;status:string|null;
  timestamp:number;payload:string;ext_data:string;parent_id:string|null};
export type RunRow={id:string;agent_id:string;seq:number;status:'running'|'stopping'|'stopped'|'completed';
  stop_reason:string|null;usage:string;context_checkpoint_json:string|null;created_at:number;finished_at:number|null};
export type RawEntry=Pick<Row,'role'|'type'|'status'|'timestamp'> & {payload:object;ext_data?:object;id?:string};
export type {Usage,Json,JsonObject,Compaction,Checkpoint};

export function ensure(value:unknown,code='INVALID_RECORD'):asserts value {
  if(!value) throw Error(code);
}
export function id(value:string) {
  ensure(typeof value==='string' && value.length>0 && value.trim()===value,'INVALID_ID');
  return value;
}
export function encode(value:unknown):string {
  return JSON.stringify(value,(_key,v)=>{
    ensure(v!==undefined && (v===null || ['number','object','string','boolean'].includes(typeof v)) &&
      (typeof v!=='number' || Number.isFinite(v)),'INVALID_JSON');
    return v;
  });
}
export function zero():Usage {
  return {inputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0,totalTokens:0,complete:true};
}
export function sum(a:Usage,b:Usage):Usage {
  const result=zero();
  const add=(x:number,y:number)=>{
    ensure(Number.isSafeInteger(x)&&Number.isSafeInteger(y)&&y>=0&&x>=0&&Number.isSafeInteger(x+y),'INVALID_USAGE');
    return x+y;
  };
  ensure(typeof a.complete==='boolean'&&typeof b.complete==='boolean','INVALID_USAGE');
  return {...result,complete:a.complete&&b.complete,inputTokens:add(a.inputTokens,b.inputTokens),
    outputTokens:add(a.outputTokens,b.outputTokens),totalTokens:add(a.totalTokens,b.totalTokens),
    cacheReadTokens:add(a.cacheReadTokens,b.cacheReadTokens),cacheWriteTokens:add(a.cacheWriteTokens,b.cacheWriteTokens)};
}
export function pageSize(limit=5) {ensure(Number.isSafeInteger(limit)&&limit>0,'INVALID_PAGE');return limit;}
