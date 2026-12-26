// Execution producers only know this optional, synchronous notification surface.
export type Mode='run'|'execute'|'complete';
export type Participant={id:string;name:string;version?:string;componentId?:string};
export type Source=Participant & {kind:'platform'|'world'|'plugin'|'unknown'};
export type Status='running'|'completed'|'failed'|'cancelled'|'stopped';
export type NodeStatus=Status|'partialFailure';
export type Totals=Readonly<{inputTokens:number;outputTokens:number;cacheReadTokens:number;cacheWriteTokens:number;totalTokens:number;complete:boolean}>;
export type Phase='initialize'|'context'|'accept'|'tools'|'budget'|'compact'|'model'|'assistant'|'tool'|'toolResult'|'settle'|'hook'|'implementation';
export type Parent={parentRunId:string;parentNodeId:string};
export type Meta={childExecutionId?:string;name?:string;participant?:Participant;count?:number;phase?:string;index?:number;model?:string;usage?:Totals;entryId?:string;error?:string};
export interface Span {
  readonly nodeId:string;
  link?(executionId:string):void;
  put(part:string,value:unknown):void;
  end(status?:Exclude<NodeStatus,'running'>,meta?:Meta):void;
  fail(error:unknown,cancelled?:boolean):void;
}
export interface Observation {
  begin(kind:Phase,meta?:Meta,parent?:Span):Span;
  update(info:{agentId?:string;agentName?:string;threadId?:string;modelId?:string;usage?:Totals}):void;
  finish(status:Exclude<Status,'running'>,reason?:string,error?:unknown):void;
}
export type Execution={executionId:string;observer?:Observation;initial?:Span};
