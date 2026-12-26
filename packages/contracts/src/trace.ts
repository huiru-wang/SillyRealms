import type {Parent,Mode,Source,Meta,Status,NodeStatus,Totals,Phase} from './observation.js';
export type TraceStart=Partial<Parent>&{sessionId:string;executionId:string;mode:Mode;source:Source;supported:readonly string[]};
export type Summary=Partial<Parent>&{
  executionId:string;sessionId:string;mode:Mode;source:Source;threadId:string|null;
  agentId:string|null;agentName:string|null;modelId:string|null;startedAt:number;endedAt:number|null;
  status:Status;reason:string|null;usage:Totals|null;revision:number;pendingNodes:number;incomplete:boolean;
};
export type NodeInfo={nodeId:string;parentId:string|null;kind:Phase;seq:number;startedAt:number;endedAt:number|null;status:NodeStatus;meta:Meta};
export type Sources={items:{source:Source;count:number}[];incomplete:boolean};
export type Page<T>={items:T[];cursor:number|null};
export type ExecutionPage=Page<Summary>&{watermark:number};
export type Timeline=Page<NodeInfo>&{execution:Summary;supported:string[];triggered:string[]};
export type NodeDetail={node:NodeInfo;children:NodeInfo[];parts:string[];chunks:Record<string,number>};
export type Chunk={content:string;through:number;cursor:number|null};
export type Changed={executionId:string;revision:number;sessionId:string;incomplete:boolean;created:boolean};
