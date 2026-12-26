import {once} from 'node:events';
import {createServer,type Server} from 'node:http';
import {join} from 'node:path';
import {getRequestListener} from '@hono/node-server';
import {webPort,stagePort,webOrigin,stageOrigin,type Boot} from '@sillyrealms/contracts/native';
import type {CredentialStore} from '../infra/credentials.js';
import {compose} from './compose.js';
import {surface} from './surfaces.js';

export async function startEmbedded({root,resources,token}:Boot,credentials:CredentialStore,onLost:()=>void){
  if(!token)throw Error('HOST_TOKEN_REQUIRED');
  return serve({webOrigin,stageOrigin,webPort,stagePort,token,credentials,onLost,
    root,resources,distributionRoot:join(resources,'distribution')});
}
type Local={
  webPort:number;stagePort:number;webOrigin:string;stageOrigin:string;token:string|null;
  root:string;resources:string;distributionRoot:string;credentials:CredentialStore;onLost:()=>void;
};
export function startupFailure(error:unknown):never{
  if(error instanceof Error&&['DATABASE_IDENTITY','FOREIGN_DATA_ROOT'].includes(error.message))
    throw Error(error.message+' 本版需要空数据目录。请保留原目录，使用原版程序可继续访问原数据。');
  throw error;
}
export async function serve(options:Local){
  const {root,resources,distributionRoot,webOrigin,stageOrigin,webPort,stagePort,credentials,token,onLost}=options;
  const app=await compose({dataRoot:root,distributionRoot,webOrigin,stageOrigin,credentials}).catch(startupFailure);
  const api=getRequestListener(req=>app.fetch(req));
  const frame=createServer(surface(join(resources,'frame'),options));
  const host=createServer(surface(join(resources,'host'),options,{listener:api,secret:token}));
  let ending:Promise<void>|undefined;
  async function stop(listener:Server){
    if(!listener.listening)return;
    const closed=once(listener,'close');
    listener.close();
    listener.closeAllConnections();
    await closed;
  }
  const close=()=>ending??=Promise.all([stop(host),stop(frame)]).then(()=>app.close());
  try{
    for(const [server,port] of [[frame,stagePort],[host,webPort]] as const){
      server.listen(port,'127.0.0.1');
      await once(server,'listening');
      server.once('close',()=>{if(!ending)onLost();});
    }
    app.ready();
    return {close};
  }catch(error){await close();throw error;}
}
