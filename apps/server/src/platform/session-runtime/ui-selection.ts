import type {Selection,UIChange} from '@sillyrealms/contracts/session';
import {keyOf,type Directory,type Key} from '@sillyrealms/contracts/stage';

export function mergeUI(current:Selection,ui:Directory,removed:Set<string>):Selection{
  function merge(rows:Selection['components'],field:'slots'|'messageRules'){
    const incoming=new Map<string,Key>();
    for(const [providerId,source] of Object.entries(ui)){
      for(const {id} of source?.[field]??[]){
        const key={providerId,id};
        incoming.set(keyOf(key),key);
      }
    }
    const kept=rows.filter(row=>incoming.delete(keyOf(row))||
      !Object.hasOwn(ui,row.providerId)&&!removed.has(row.providerId));
    for(const key of incoming.values())kept.push({...key,enabled:true});
    return kept;
  }
  return {components:merge(current.components,'slots'),messageRules:merge(current.messageRules,'messageRules')};
}

export function applyUI(current:Selection,change:UIChange):Selection{
  if(change.op==='rules.order'){
    const byId=new Map(current.messageRules.map(row=>[keyOf(row),row]));
    if(change.order.length!==byId.size)throw Error('INVALID_REQUEST');
    const messageRules=change.order.map(key=>{
      const id=keyOf(key),row=byId.get(id);
      if(!row)throw Error('INVALID_REQUEST');
      byId.delete(id);
      return row;
    });
    return {...current,messageRules};
  }
  const field=change.op==='component.enabled'?'components':'messageRules';
  const target=keyOf(change.target),rows=current[field],index=rows.findIndex(row=>keyOf(row)===target);
  if(index<0)throw Error('INVALID_REQUEST');
  return {...current,[field]:rows.with(index,{...rows[index]!,enabled:change.enabled})};
}
