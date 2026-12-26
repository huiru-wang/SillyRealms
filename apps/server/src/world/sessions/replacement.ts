import {worldProviderId} from '@sillyrealms/contracts/plugin';
import type {Content} from '../content/card.js';
import type {WorldStore} from '../store/index.js';
import type {Dependencies} from './create.js';

export function checkReplacement(store:WorldStore,d:Dependencies,id:string,next:Content){
  const {data:current}=store.worlds.content(id);
  const linked=store.saves.ids(id);
  const configs=d.sessions.providerData(worldProviderId,linked);
  const selectable=new Set(next.characters.filter(c=>c.user_selectable).map(c=>c.id));
  for(const sid of linked) {
    const user=configs.get(sid)?.userCharacterId;
    if(typeof user!=='string'||!selectable.has(user)) throw Error('WORLD_UPDATE_INCOMPATIBLE');
  }
  for(const scope of ['global','session','run'] as const){
    if(scope!=='global'&&!linked.length) continue;
    const old=current.state?.[scope]??[];
    const roots=new Map(next.state?.[scope]?.map(r=>[r.id,r]));
    if(roots.size!==old.length) throw Error('WORLD_UPDATE_INCOMPATIBLE');
    for(const field of old){
      const n=roots.get(field.id);
      if(!n||n.type!==field.type||(n.min??-Infinity)>(field.min??-Infinity)||(n.max??Infinity)<(field.max??Infinity))
        throw Error('WORLD_UPDATE_INCOMPATIBLE');
    }
  }
}
