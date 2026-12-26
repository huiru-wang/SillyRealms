import type {ComponentDeclaration,UIContribution} from '@sillyrealms/contracts/stage';
import type {WorldRead} from '../world/read/index.js';
import {parseSRAssetUri} from '../infra/files/package-path.js';
import {stateNotice,stateNoticeSource} from './ui/state-notice.js';

export function presentation({ui,revision,...data}:ReturnType<WorldRead['presentation']>):UIContribution{
  const components=(ui?.components??[]).map(({id,path})=>({id,path:parseSRAssetUri(path,'components')}));
  const slots=ui?.slots??[];
  const used=new Set(slots.map(slot=>slot.id));
  let id=stateNotice.id;
  for(let i=2;used.has(id);i++)id=stateNotice.id+'-'+i;
  return {kind:'world',name:data.name,version:String(revision),
    components:[...components,stateNotice],
    slots:[...slots,{id,slot:'floating',component:stateNotice.id,
      name:{default:'状态更新提示',translations:{en:'State update notification',ja:'状態更新通知'}}}],
    messageRules:ui?.message_rules??[],viewData:data as Extract<UIContribution,{kind:"world"}>["viewData"]};
}

export async function components(read:WorldRead,worldId:string,requested:readonly ComponentDeclaration[]){
  const index=requested.findIndex(item=>item.id===stateNotice.id);
  if(index===-1)return read.components(worldId,requested.map(item=>item.id));
  const ids=requested.filter(item=>item.id!==stateNotice.id).map(item=>item.id);
  const sources=ids.length?await read.components(worldId,ids):[];
  sources.splice(index,0,{...stateNotice,files:{[stateNotice.path]:stateNoticeSource}});
  return sources;
}
