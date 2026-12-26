import type {WorldStore} from '../store/index.js';
import {createFiles,worldUI} from '../content/index.js';
export type WorldTarget={worldId:string;sessionId:string;openingId:string;userCharacterId:string};
export function createWorldRead({transaction,saves,worlds}:WorldStore,root:string) {
  const files=createFiles(root);
  return {presentation(id:string){
    const data=worlds.presentation(id);
    return {...data,ui:worldUI.nullable().parse(data.ui)};
  },style:files.style,revision:worlds.revision,ui:worlds.ui,
    components:(worldId:string,ids:readonly string[])=>files.components(worldId,worlds.ui(worldId),ids),
    capture({worldId,sessionId,userCharacterId,openingId}:WorldTarget){
      return transaction(()=>{
        const {data}=worlds.content(worldId);
        const user=data.characters.find(c=>c.id===userCharacterId&&c.user_selectable);
        if(!user)throw Error('INVALID_USER_CHARACTER');
        const {revision,...state}=saves.capture(sessionId,worldId);
        return {data,user,openingId,revision,state};
      });
    }};
}
export type WorldRead=ReturnType<typeof createWorldRead>;
export type WorldSnapshot=ReturnType<WorldRead['capture']>;
