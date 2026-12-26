import type {Span} from '@sillyrealms/contracts/observation';
import type { JsonObject } from './values.js';

export type Usage = Readonly<{inputTokens:number;outputTokens:number;cacheReadTokens:number;cacheWriteTokens:number;totalTokens:number;complete:boolean}>;
export type GenerationOptions = Readonly<{maxOutputTokens?:number;temperature?:number;thinkingLevel?:'off'|'minimal'|'low'|'medium'|'high'|'xhigh'|'max'}>;
export type ToolCall={type:'toolCall';name:string;id:string;arguments:JsonObject;argumentsError?:string};
export type Text={type:'text';text:string};
export type Thinking={type:'thinking';thinking:string;redacted?:boolean};
export type Assistant={role:'assistant';content:(Text|Thinking|ToolCall)[];timestamp:number;
  stopReason:'stop'|'toolUse'|'length'|'error'|'aborted';api?:string;provider?:string;model?:string};
export type User={role:'user';content:string;timestamp:number};
export type ToolMessage={role:'toolResult';toolCallId:string;toolName:string;content:Text[];isError:boolean;timestamp:number;details?:JsonObject};
export type Message=Assistant|User|ToolMessage|{role:'system';content:string;timestamp:number};
export type Declaration=Readonly<{name:string;description:string;parameters:JsonObject}>;
export type ModelInfo=Readonly<{id:string;contextWindow:number;maxTokens:number;reasoning:boolean}>;
export type Phase='initial'|'continuation'|'compaction';
export type ModelRequest=Readonly<{
  executionId?:string;observation?:Span;
  // A direct follow-up can reuse the narrative serialization of its structured prefix.
  serialization?:'narrative';
  messages:readonly Message[];tools:readonly Declaration[];phase:Phase|'direct';signal:AbortSignal;
  options:GenerationOptions & {maxOutputTokens:number};maxRetries:0;
  onPartial:(snapshot:Assistant)=>void;
}>;
export type ModelResponse={message:Assistant;usage?:Usage;errorCode?:string};
export type BoundModel=ModelInfo & {provider?:string;request(request:ModelRequest):Promise<ModelResponse>};
export type Delta={kind:'text'|'thinking';offset:number;content:string};
export type DeltaObserver=(delta:Delta)=>void;
export type Diagnostic={event:string;[key:string]:unknown};
export type Reply={text:string;finishReason:'stop'|'length';usage:Usage;diagnostics:Diagnostic[]};
export function textOf(message:Assistant) {
  return message.content.filter(b=>b.type==='text').map(b=>b.text).join('');
}
