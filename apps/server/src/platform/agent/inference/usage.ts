import type { Usage, Assistant,DeltaObserver } from '../model.js';
import { textOf } from '../model.js';

export const emptyUsage=():Usage=>({inputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0,totalTokens:0,complete:true});
export function addUsage(a:Usage,b?:Usage):Usage {
  if(!b) return {...a,complete:false};
  const sum=(n:number,m:number)=>{
    if(m<0 || !Number.isSafeInteger(m) || !Number.isSafeInteger(n+m)) throw Error('INVALID_USAGE');
    return n+m;
  };
  return {inputTokens:sum(a.inputTokens,b.inputTokens),outputTokens:sum(a.outputTokens,b.outputTokens),
    cacheReadTokens:sum(a.cacheReadTokens,b.cacheReadTokens),cacheWriteTokens:sum(a.cacheWriteTokens,b.cacheWriteTokens),
    totalTokens:sum(a.totalTokens,b.totalTokens),complete:a.complete && b.complete};
}
export function deltas(onDelta?:DeltaObserver) {
  const offsets={text:0,thinking:0};
  return (message:Assistant)=>{
    if(!onDelta) return;
    for(const kind of ['thinking','text'] as const) {
      const value=kind==='text'?textOf(message):message.content.map(b=>b.type==='thinking'&&!b.redacted?b.thinking:'').join('');
      const offset=offsets[kind];
      if(value.length>offset) {
        offsets[kind]=value.length;
        try {onDelta({kind,offset,content:value.slice(offset)});} catch { /* detached observer */ }
      }
    }
  };
}
