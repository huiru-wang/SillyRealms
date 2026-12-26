import {createAdaptorServer} from '@hono/node-server';
import {startupFailure} from './embedded.js';
import {once} from 'node:events';
import {pathToFileURL} from 'node:url';
import {start,MacKeychainStore,type Running} from './index.js';

export async function listen(running:Running,port=0){
  const server=createAdaptorServer({fetch:req=>running.fetch(req)});
  try{
    server.listen(port,'127.0.0.1');
    await once(server,'listening');
    const address=server.address();
    if(!address||typeof address==='string')throw Error('LISTENER_FAILURE');
    let done:Promise<void>|undefined;
    async function stop(){
      const stopped=new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));
      if('closeAllConnections' in server)server.closeAllConnections();
      await Promise.all([stopped,running.close()]);
    }
    running.ready();
    return {url:'http://127.0.0.1:'+address.port,close:()=>done??=stop()};
  }catch(error){await running.close();throw error;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const {SR_DATA_ROOT,SR_DISTRIBUTION_ROOT,SR_WEB_ORIGIN,SR_STAGE_ORIGIN,SR_PORT}=process.env;
  if(!SR_DATA_ROOT||!SR_DISTRIBUTION_ROOT||!SR_WEB_ORIGIN||!SR_STAGE_ORIGIN)throw Error('LAUNCH_OPTIONS_REQUIRED');
  const listener=await listen(await start({dataRoot:SR_DATA_ROOT,distributionRoot:SR_DISTRIBUTION_ROOT,credentials:new MacKeychainStore(),
    webOrigin:SR_WEB_ORIGIN,stageOrigin:SR_STAGE_ORIGIN}).catch(startupFailure),Number(SR_PORT??0));
  console.info(listener.url);
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>void listener.close());
}
