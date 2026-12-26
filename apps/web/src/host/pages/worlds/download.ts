import {segment} from '../../client/index.js';
import {client} from '../../client/request.js';
import {i18n} from '../../../ui/i18n/instance.js';
import type {WorldDetail} from './api/worlds.js';

export async function downloadWorld(world:Pick<WorldDetail,'id'|'name'>,kind:'export'|'original'){
  const path='/worlds/'+segment(world.id)+'/'+kind;
  const native=client.save(path);
  if(native)return native;
  const response=await client.request(path);
  if(!response.ok){
    const error=await response.json().catch(()=>null);
    throw Error(error?.errorMessage??i18n.t('worlds:downloadFailedTryAgain'));
  }
  const blob=await response.blob();
  // A separate API origin may not expose Content-Disposition.
  let name=world.name+(blob.type.includes('json')?'.json':'.zip');
  const disposition=response.headers.get('Content-Disposition')??'';
  const encoded=/filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  if(encoded){
    try{name=decodeURIComponent(encoded);}catch{/* Keep the visible world name. */}
  }else name=/filename="([^"]+)"/i.exec(disposition)?.[1]??name;
  const link=document.createElement('a');
  link.href=URL.createObjectURL(blob);
  link.download=name.replace(/[\\/]/g,'_');
  document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
}
