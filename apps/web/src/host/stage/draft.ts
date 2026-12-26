import type {Draft,Recovery} from '@sillyrealms/contracts/frame';
export function drafts(sessionId:string){
  const key='sr:draft:'+sessionId;
  const recoveryKey='sr:recovery:'+sessionId;
  function recoveries():Recovery[]{
    const items:unknown=JSON.parse(sessionStorage.getItem(recoveryKey)??'[]');
    if(!Array.isArray(items)||items.some(v=>typeof v?.id!=='string'||typeof v.text!=='string'))throw Error('INVALID_RECOVERY');
    return items;
  }
  function save(item:Recovery){
    sessionStorage.setItem(recoveryKey,JSON.stringify([...recoveries(),item]));
  }
  function clear({id,revision}:{id:string;revision?:number|undefined}){
    if(revision!==undefined&&JSON.parse(sessionStorage.getItem(key)??'null')?.revision!==revision)
      throw Error('DRAFT_STORAGE_UNAVAILABLE');
    const kept=recoveries().filter(item=>item.id!==id);
    if(kept.length)sessionStorage.setItem(recoveryKey,JSON.stringify(kept));
    else sessionStorage.removeItem(recoveryKey);
  }
  let value:Draft={text:'',revision:0};
  try{
    const raw=JSON.parse(sessionStorage.getItem(key)??'null');
    if(typeof raw?.text==='string'&&Number.isSafeInteger(raw.revision))value=raw;
  }catch{ /* storage unavailable */ }
  return {save,clear,recoveries(){
    try{return recoveries();}catch{return [];}
  },read:()=>value,write({text,revision}:Draft){
    if(revision<=value.revision)return;
    value={text,revision};
    try{sessionStorage.setItem(key,JSON.stringify(value));}catch{console.warn('DRAFT_STORAGE_UNAVAILABLE');}
  }};
}
