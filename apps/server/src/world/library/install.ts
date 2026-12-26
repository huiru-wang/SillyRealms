import {randomUUID,createHash} from 'node:crypto';
import {z} from 'zod';
import type {WorldStore} from '../store/index.js';
import {initial} from '../state/initial.js';
import type {Files,Input,Stage} from '../content/index.js';
import type {Content} from '../content/card.js';

const decision=z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('copy'),token:z.string()}),
  z.strictObject({action:z.literal('replace'),targetId:z.string(),token:z.string()}),
]);
type Decision=z.infer<typeof decision>;
type Candidate={id:string;name:string;version:string;createdAt:number;revision:number;sessionCount:number};
export class ImportConfirmation extends Error {
  constructor(readonly conflict:{token:string;id:string;name:string;version:string;candidates:Candidate[]}){super('WORLD_IMPORT_CONFIRMATION');}
}
export type Check=(id:string,next:Content)=>void;
export function installer({worlds,transaction}:WorldStore,files:Files,check:Check) {
  function replace(id:string,revision:number,stage:Stage) {
    const current=worlds.get(id);
    if(current.revision!==revision) throw Error('WORLD_REVISION_CONFLICT');
    check(id,stage.card.data);
    return stage.publish(id,true,()=>transaction(()=>{
      worlds.replace(current,stage.card);
      return worlds.get(id);
    }));
  }
  function install(stage:Stage,raw?:Decision,builtin?:{id:string;name:string}) {
    const choice=raw?decision.parse(raw):undefined;
    const {id,name,publication,state}=stage.card.data;
    const existing=worlds.candidates(id,name);
    if(builtin&&(builtin.id!==id||builtin.name!==name))throw Error('INVALID_BUILTIN');
    if(existing.length){
      if(builtin)return existing.find(w=>w.id===id)??existing[0]!;
      const candidates=existing.map(w=>({id:w.id,name:w.name,version:w.publication.release.version,
        revision:w.revision,createdAt:w.createdAt,sessionCount:w.sessionCount}));
      const token=createHash('sha256').update(JSON.stringify([stage.hash,candidates])).digest('hex');
      const target=choice?.action==='replace'?existing.find(w=>w.id===choice.targetId):undefined;
      if(choice?.token!==token||choice.action==='replace'&&!target)
        throw new ImportConfirmation({id,name,version:publication.release.version,token,candidates});
      if(target)return replace(target.id,target.revision,stage);
    }else if(choice)throw Error('WORLD_REVISION_CONFLICT');
    const localId=choice?randomUUID():id;
    return stage.publish(localId,false,()=>transaction(()=>{
      worlds.insert(localId,stage.card,initial(state,'global'));
      return worlds.get(localId);
    }));
  }
  return {replace,
    async import(input:Input,choice?:Decision,signal?:AbortSignal) {
      const stage=await files.prepare(input,signal);
      try{return install(stage,choice);}finally{await stage.dispose();}
    },
    async author(root:string,choice?:Decision,signal?:AbortSignal) {
      const stage=await files.author(root,signal);
      try{return install(stage,choice);}finally{await stage.dispose();}
    },
    async builtin(input:Input,expected:{id:string;name:string}){
      const stage=await files.prepare(input);
      try{return install(stage,undefined,expected);}finally{await stage.dispose();}
    }};
}
