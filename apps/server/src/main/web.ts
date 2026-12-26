import {homedir} from 'node:os';
import {join,resolve} from 'node:path';
import {MacKeychainStore} from '../infra/credentials.js';
import {serve} from './embedded.js';

const webPort=45862,stagePort=45863;
const local=(port:number)=>'http://127.0.0.1:'+port;
const workspace=resolve(import.meta.dirname,'../../../..');
const root=process.env.SR_DATA_ROOT??join(homedir(),'.sillyrealms','data');
const server=await serve({root,resources:join(workspace,'apps/web/dist'),distributionRoot:join(workspace,'distribution/dist'),
  credentials:new MacKeychainStore(),webOrigin:local(webPort),stageOrigin:local(stagePort),webPort,stagePort,
  token:null,onLost(){process.exitCode=1;void server.close();}});
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>void server.close());
if(process.argv.includes('--report-ready') && process.send){
  // Let the CLI display the resolved settings without keeping the server alive after shutdown.
  process.once('disconnect',()=>void server.close());
  process.channel?.unref();
  process.send({url:local(webPort),root});
}else console.info(local(webPort));
