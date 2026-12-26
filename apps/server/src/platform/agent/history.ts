import type { ToolRef } from './definition.js';
import type { Assistant,Diagnostic,ToolMessage,Usage,User } from './model.js';
import type { JsonObject } from './values.js';

export type Reference=Readonly<{source:string;ref_id:string}>;
export type EntryPosition={entryId:string;seq:number};
export type Target=Readonly<{threadId:string;throughEntryId:string|null}>;
export type ContextEntry={type:'context';role:string;payload:{message:User};ext_data:JsonObject};
export type RangeInfo={coveredThroughEntryId:string|null;firstKeptEntryId:string|null;retainedInputEntryId?:string};
export type Compaction=RangeInfo & {summary:string;estimatedInput:number;usage:Usage};
export type Summary=Compaction & {entryId:string};
export type HistoryEntry=EntryPosition & {runId:string} & (
  ContextEntry | {type:'message';role:'user'|'assistant'|'toolResult';payload:{message:User|Assistant|ToolMessage;references?:readonly Reference[]};
    status:'streaming'|'complete'|'partial'|null;ext_data:JsonObject}
);
export type FullEntry=HistoryEntry | EntryPosition & {runId:string;type:'compaction';role:null;payload:Compaction};
export type PageOptions={view:'effective'|'full';cursor?:string;limit?:number};
export type Visible={runId:string;entryId:string;role:'assistant'|'user';content:string;timestamp:number};
export interface HistoryReader {
  recent(turns:number):readonly Visible[];
  run(id:string):{status:string;stopReason:string|null;messages:readonly Visible[]};
  page(options:PageOptions):{items:readonly FullEntry[];cursor?:string;summary?:Summary};
}
export interface HistoryWindow {
  readonly target:Target;
  readonly reader:HistoryReader;
  effective():{summary?:Summary;pages:Iterable<readonly HistoryEntry[]>};
}
export type Admission={executionId:string;agentId:string;target:Target;contextProviders?:readonly string[];contexts:ContextEntry[];input:User};
export type Receipt={runId:string;contextIds:string[];userEntryId:string;tipEntryId:string};
export type AssistantSnapshot={messageId:string;message:Assistant;status:'streaming'|'complete'|'partial';calls:readonly {id:string;modelName:string;toolRef:ToolRef}[]};
export type ToolStatus='success'|'failed'|'interrupted';
export type ToolRecord={assistantEntryId:string;order:number;toolRef:ToolRef;status:ToolStatus;message:ToolMessage;
  display?:{label:string;summary:string};references?:readonly Reference[]};
export type Checkpoint={compactionId:string|null;throughEntryId:string;diagnostics:JsonObject};
export type Outcome={usage:Usage;diagnostics:Diagnostic[]} & ({status:'completed';stopReason:null}|{status:'stopped';stopReason:string});
export type Committed={entryId:string} & ({role:'user';status:'complete'}|{role:'assistant';status:'complete'|'partial'}|{role:'toolResult';status:ToolStatus});
export type Settlement=Outcome & {runId:string;throughEntryId:string;throughSeq:number;committed:Committed[]};
export interface RunRecorder {
  accept(input:Admission):Receipt;
  assistant(snapshot:AssistantSnapshot):EntryPosition;
  toolResult(result:ToolRecord):EntryPosition & {inserted:boolean};
  compaction(cut:Compaction):EntryPosition;
  progress(usage:Usage,checkpoint?:Checkpoint):void;
  settle(outcome:Outcome):Settlement;
}

export type {Usage,Assistant,Diagnostic,User,ToolMessage} from './model.js';
export type {Json,JsonObject} from './values.js';
