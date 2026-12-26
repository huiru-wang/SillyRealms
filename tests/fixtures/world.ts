import {createRunState,createWorldSessions,createWorldStore,createWorldRead,createState,worldSchema,ImportConfirmation} from '@sillyrealms/server/testing';
import {fixture} from './model-credentials.js';

export function card(id='demo',name=id){
  return {spec_version:'0.9',data:{id,name,tags:['A','B'],extensions:{custom:1},publication:{authors:[{name:'A'}],
    release:{version:'1.0.0',published_at:'2026-01-01T00:00:00Z',notes:''},update_url:'https://example.org/versions'},
    characters:[{id:'me',name:'Player',user_selectable:true},{id:'other',name:'Other',user_selectable:true}],
    openings:[{id:'first',name:'Start',user_character_ids:['me'],content:'Hello {{user.name}}'}],
    state:{session:[{id:'hp',type:'number',value:9,description:'Health',min:0,max:10},
      {id:'values',type:'json',value:{x:[null,false,1]},description:'Data'}],
      global:[{id:'night',type:'boolean',value:false,description:'Night'}]}}};
}
export const json=(obj:unknown)=>({format:'json' as const,bytes:Buffer.from(JSON.stringify(obj))});
export const choice={worldId:'demo',userCharacterId:'me',openingId:'first'};
export const local={scope:'session' as const},global={scope:'global' as const};
export async function conflict(work:Promise<unknown>){
  try {await work;}catch(error){if(error instanceof ImportConfirmation)return error.conflict;throw error;}
  throw Error('EXPECTED_CONFLICT');
}
export async function world(fetcher?:Parameters<typeof createWorldSessions>[3]){
  const f=await fixture();
  const {db,thread,sessions,settings,models,presets,deps:{root}}=f;
  db.exec(worldSchema);
  const store=createWorldStore(db);
  const events:{name:string;data:Record<string,unknown>}[]=[];
  const deps={sessions,threads:thread,defaults:settings.get,requireAvailable:presets.requireAvailable,
    existingModelId:models.existingModelId,publish:(name:string,data:Record<string,unknown>)=>{events.push({name,data});}};
  const {saves,library}=createWorldSessions(store,root,deps,fetcher);
  const state=createState(store,(target,e)=>events.push({name:e.event,data:{...target,...e.data}}));
  return {...f,runState:createRunState(store,thread),saves,library,store,state,events,root,read:createWorldRead(store,root)};
}

export function runCard(id='demo'){
  const base=card(id);
  const run=[
    {id:'stallId',type:'string',value:'001',description:'当前摊位编号，保留前导零',rules:{stallId:'到达新摊位后更新。'}},
    {id:'money',type:'number',value:500,min:0,max:10000,description:'{{user.name}}可支配的现金，单位为元',rules:{money:'{{user.name}}实际付款或收款后按成交额结算一次。'}},
    {id:'marketClosed',type:'boolean',value:true,description:'集市是否已收市',rules:{marketClosed:'确认开市时设为 false。'}},
    {id:'bag',type:'json',value:{items:[{name:'番茄',count:0}]},description:'玩家背包',rules:{'bag.items':'实际获得新种类时替换整个列表。','bag.items[].count':'按已交付的数量更新。'}},
  ];
  return {...base,data:{...base.data,state:{...base.data.state,run}}};
}
