import type {AssistantMessage,Message,Models} from '@earendil-works/pi-ai';
import type {Assistant,ModelRequest,ModelResponse} from '../../agent/model.js';
import {supportsMidConversationSystemMessages,type ChatModel} from '../catalog.js';
import {AppError} from '../errors.js';
import {hasInputUsageReport,normalizeUsage} from './usage.js';
import {providerErrorCode} from './provider-error.js';
import {effectiveAgentOptions,checkAgentPayload} from './options.js';
import type {ModelProxy} from './transport.js';

const literal=(request:ModelRequest)=>request.phase==='direct'&&request.serialization!=='narrative';
function messagesFor(model:ChatModel,request:ModelRequest):Message[] {
  const messages:Message[]=[];
  const cost={input:0,output:0,cacheRead:0,cacheWrite:0};
  for(const m of request.messages) {
    if(m.role==='assistant') {
      messages.push({...m,api:m.api??'replay',model:m.model??'history',provider:m.provider??'sr',
        usage:{...cost,totalTokens:0,cost:{...cost,total:0}}});
    } else if(m.role==='system' && messages.length && !supportsMidConversationSystemMessages(model)) {
      const first=messages[0]!;
      if(literal(request)||messages.length!==1||first.role!=='system') throw new AppError('MODEL_CAPABILITY_UNSUPPORTED');
      first.content+='\n\n'+m.content;
    } else messages.push({...m});
  }
  return messages;
}
function verifyPayload(model:ChatModel,request:ModelRequest,raw:unknown) {
  if(model.api!=='openai-completions') return;
  const payload=raw as {messages?:{role:string}[];tools?:{function?:{name:string}}[]};
  const actual=payload.tools?.map(t=>t.function?.name)??[];
  const requested=request.tools.map(t=>t.name);
  if(requested.length!==actual.length || requested.some((name,i)=>name!==actual[i]))
    throw new AppError('MODEL_CAPABILITY_UNSUPPORTED');
  if(literal(request)) {
    const messages=payload.messages;
    if(!messages || messages.length!==request.messages.length ||
      messages.some((m,i)=>(m.role==='developer'?'system':m.role)!==request.messages[i]?.role))
      throw new AppError('MODEL_CAPABILITY_UNSUPPORTED');
  }
}
function snapshot(m:AssistantMessage):Assistant {
  const {role,model,api,provider,content,timestamp,stopReason,responseId,responseModel}=m;
  return {role,model,api,provider,content:JSON.parse(JSON.stringify(content)),timestamp,
    ...(responseId && {responseId}),...(responseModel && {responseModel}),
    stopReason:stopReason==='pending'||stopReason==='deferred'?'error':stopReason};
}
export async function requestPi(sdk:Pick<Models,'streamSimple'>,model:ChatModel,key:string,proxy:ModelProxy|undefined,
  request:ModelRequest):Promise<ModelResponse>{
  const {signal,options}=request;
  signal.throwIfAborted();
  const messages=messagesFor(model,request);
  const effective=effectiveAgentOptions(model,{...options,maxOutputTokens:options.maxOutputTokens});
  request.observation?.put('parameters',{model:model.id,provider:model.provider,api:model.api,effective});
  let reported=false,code:string|undefined;
  let callbackFailure:unknown;
  try {
    const stream=sdk.streamSimple(model,{messages,tools:[...request.tools]},{
      ...proxy?.piOptions(model.api),signal,apiKey:key,maxRetries:0,maxTokens:effective.maxOutputTokens,
      ...(effective.temperature!==undefined && {temperature:effective.temperature}),
      ...(effective.thinkingLevel!=='off' && {reasoning:effective.thinkingLevel}),
      onPayload(payload){
        request.observation?.put('request',payload);
        try {checkAgentPayload(model.api,payload,effective);verifyPayload(model,request,payload);}
        catch(error) {code='MODEL_CAPABILITY_UNSUPPORTED';throw error;}
      },
      onProviderStreamEvent(raw) {
        request.observation?.put('response',raw);
        reported ||= hasInputUsageReport(raw);
        if(providerErrorCode(raw)==='PROVIDER_CONTEXT_WINDOW_EXCEEDED') code='PROVIDER_CONTEXT_WINDOW_EXCEEDED';
      },
      onResponse(response){
        request.observation?.put('http',{status:response.status});
        if(response.status===429) code='PROVIDER_QUOTA';
        else if(response.status>=400) code='PROVIDER_REJECTED';
      },
    });
    const blocks=new Map<number,string>();
    for await(const event of stream) {
      signal.throwIfAborted();
      if(event.type==='text_delta'||event.type==='thinking_delta') {
        const block=event.partial.content[event.contentIndex];
        if(block?.type==='thinking'&&block.redacted) continue;
        // Pi can mutate partial while the previous delta is still queued.
        const text=(blocks.get(event.contentIndex)??'')+event.delta;
        blocks.set(event.contentIndex,text);
        const current=snapshot(event.partial);
        current.content=current.content.slice(0,event.contentIndex+1);
        const part=current.content[event.contentIndex];
        if(part?.type==='thinking')part.thinking=text;
        if(part?.type==='text')part.text=text;
        try {request.onPartial(current);} catch(error) {callbackFailure=error;throw error;}
      }
    }
    const final=await stream.result();
    signal.throwIfAborted();
    const message=snapshot(final);
    const usage=normalizeUsage(final.usage,reported);
    const invalid=message.stopReason==='stop' && !message.content.some(b=>b.type==='text'&&b.text.trim());
    if(invalid){message.stopReason='error';code='MODEL_OUTPUT_INVALID';}
    const errorCode=message.stopReason==='aborted'?'RUN_STOPPED':message.stopReason==='error'?
      proxy?.failure?.code??code??providerErrorCode(final):undefined;
    return {message,...(usage&&{usage:{...usage,complete:true}}),...(errorCode && {errorCode})};
  } catch(error) {
    if(callbackFailure) throw callbackFailure;
    throw new AppError(signal.aborted?'RUN_STOPPED':proxy?.failure?.code??code??providerErrorCode(error));
  }
}
