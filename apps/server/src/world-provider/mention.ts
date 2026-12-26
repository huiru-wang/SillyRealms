import {worldProviderId} from '@sillyrealms/contracts/plugin';
import {escapeUTF8} from 'entities';
import type {HistoryReader} from '../platform/agent/history.js';
import type {CapabilityProvider,ContextContribution} from '../platform/agent/provider.js';
import {format,key,type Material} from './materials.js';

function filterExisting(history:HistoryReader,fresh:Map<string,Material>){
  let cursor:string|undefined;
  while(fresh.size){
    const page=history.page({view:'effective',...(cursor && {cursor})});
    for(const entry of page.items){
      if(entry.type==='context'&&entry.role==='world'){
        const {type,ref_id}=entry.ext_data;
        if((type==='lorebook'||type==='character')&&typeof ref_id==='string'&&ref_id.trim())fresh.delete(type+':'+ref_id);
      }
      if(entry.type==='message'&&entry.role==='toolResult'&&entry.payload.message.role==='toolResult'&&!entry.payload.message.isError)
        for(const ref of entry.payload.references??[]) if(ref.source===worldProviderId)fresh.delete(ref.ref_id);
      if(!fresh.size)return;
    }
    cursor=page.cursor;
    if(!cursor)break;
  }
}
export function mention(entries:Material[]):NonNullable<CapabilityProvider['context']>{
  return async({history,input,signal},render,report)=>{
    if(!entries.length)return [];
    signal.throwIfAborted();
    const texts=[input,...(history?.recent(2)??[]).map(m=>m.content)];
    const hits=new Map<string,boolean>();
    function hit(word:string){
      if(!hits.has(word)) hits.set(word,!!word.trim()&&texts.some(t=>t.includes(word)));
      return hits.get(word)!;
    }
    const fresh=new Map<string,Material>();
    for(const item of entries){
      const rule=item.load;
      const id=key(item);
      const words=rule?.keywords;
      if(rule?.exclude_keywords?.some(hit)){report?.(id,'excluded');continue;}
      if(!words?.length||!(rule?.keyword_logic==='all'?words.every(hit):words.some(hit))){report?.(id,'miss');continue;}
      if(!fresh.has(id))fresh.set(id,item);
    }
    const keys=[...fresh.keys()];
    if(history)filterExisting(history,fresh);
    for(const id of keys)if(!fresh.has(id))report?.(id,'duplicate');
    if(!fresh.size)return [];
    if(!render)throw Error('RENDER_REQUIRED');
    const values=await render([...fresh.keys()],signal);
    signal.throwIfAborted();
    const result:ContextContribution[]=[];
    let i=0;
    for(const [id,item] of fresh) {
      const body=values[i++]!;
      if(!body.trim()){report?.(id,'empty');continue;}
      report?.(id,'included');
      result.push({retention:'history',ext_data:{source:worldProviderId,type:item.kind,ref_id:item.id},
        content:'<material kind="'+item.kind+'" id="'+escapeUTF8(item.id)+'">\n'+escapeUTF8(format(item,body))+'\n</material>'});
    }
    return result;
  };
}
