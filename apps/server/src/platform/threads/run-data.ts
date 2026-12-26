import {encode,ensure,id,pageSize,type Json,type Page} from './types.js';
import type {Store} from './store/index.js';

export function reader(s:Store,through:number,prefix:string,check:()=>void,namespace:string) {
  id(namespace);
  return {
    get(key:string,runId:string){
      check();
      return s.data(id(runId),namespace,through).get(key);
    },
    page({key,limit=32,cursor}:Page & {key:string}){
      check();
      ensure(pageSize(limit)<=100,'INVALID_PAGE');
      const token=JSON.stringify([prefix,namespace,id(key)])+':';
      const before=cursor===undefined?undefined:Number(cursor.slice(token.length));
      ensure(before===undefined || cursor===token+before && Number.isSafeInteger(before) && before>0 && before<=through,'INVALID_CURSOR');
      const rows=s.dataRows.page(namespace,key,before===undefined?through:before-1,limit+1);
      const more=rows.length>limit;
      if(more) rows.pop();
      const items=rows.map(({runId,value,version})=>({runId,key,value:JSON.parse(value) as Json,version}));
      return {items,...(more && {cursor:token+rows.at(-1)!.seq})};
    },
  };
}

export type RunDataReader=ReturnType<typeof reader>;
type Row={value:string;version:number};
type Phase='variables'|'context';
type Draft={namespace:string;variablesOpened?:boolean;variables?:Map<string,Row|null>;context?:Map<string,Row|null>};

// Successful variable writes survive a rejected context. A null overlay masks a prior value.
export function drafts(runId:string,verify:()=>void) {
  const pending=new Map<string,Draft>();
  let closed=false,admitted=false;
  function check(){
    verify();
    ensure(!closed,'ADMISSION_CLOSED');
  }
  return {
    get admitted(){return admitted;},
    accept(){admitted=true;closed=true;pending.clear();},
    close(){closed=true;pending.clear();},
    open(provider:string,namespace:string,history:RunDataReader,phase:Phase|'hook'='context'){
      check();
      const draft:Draft=pending.get(provider)??{namespace};
      ensure(draft.namespace===namespace,'DUPLICATE_PROVIDER');
      if(phase==='variables'){
        ensure(!draft.variablesOpened,'DUPLICATE_PROVIDER');
        draft.variablesOpened=true;
      }
      if(phase==='context')ensure(!draft.context,'DUPLICATE_PROVIDER');
      // Submit hooks and variables share the durable base. Context remains speculative.
      const rows=draft[phase==='hook'?'variables':phase]??=new Map<string,Row|null>();
      pending.set(provider,draft);
      const read=(key:string)=>rows.has(key)?rows.get(key):draft.variables?.get(key);
      function current(key:string,version?:number){
        check();
        // A concurrent submit cannot invalidate an already staged context version.
        ensure(phase!=='hook'||!draft.context?.has(key),'VERSION_CONFLICT');
        const n=read(id(key))?.version??0;
        ensure(version===undefined||version===n,'VERSION_CONFLICT');
        return n;
      }
      return {
        page(query:Page & {key:string}){check();return history.page(query);},
        get(key:string,target=runId){
          check();
          if(target!==runId) return history.get(key,target);
          const row=read(id(key));
          return row?{key,value:JSON.parse(row.value) as Json,version:row.version}:null;
        },
        set(key:string,value:Json,version?:number){
          const next=current(key,version)+1;
          rows.set(key,{value:encode(value),version:next});
          return {key,value,version:next};
        },
        delete(key:string,version?:number){
          if(!current(key,version))return false;
          rows.set(key,null);
          return true;
        },
      };
    },
    commit(s:Store,providers:readonly string[]){
      const accepted=new Set(providers);
      for(const [provider,{namespace,variables,context}] of pending){
        const final=new Map(variables);
        if(context&&accepted.has(provider))for(const [key,row] of context)final.set(key,row);
        for(const [key,row] of final)if(row)s.dataRows.insert(runId,namespace,key,row.value,row.version);
      }
    },
  };
}
export type RunDataWriter=ReturnType<ReturnType<typeof drafts>['open']>;
