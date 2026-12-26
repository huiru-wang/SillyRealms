// Copied into the built service directory. The resolver can only see the shipped runtime.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {start} from '@sillyrealms/server';

const credentials=new Map();
const webOrigin='http://127.0.0.1:3601';
const options={webOrigin,stageOrigin:'http://127.0.0.1:3602',dataRoot:resolve('data'),distributionRoot:resolve('../distribution'),credentials};
const requests=[];
globalThis.fetch=async (input,init)=>{
  requests.push(await new Request(input,init).json());
  const call=requests.length===1;
  const delta=call?{tool_calls:[{index:0,id:'price',type:'function',function:{name:'run_skill_script__sr_fb9102d6af88be62bd080882',
    arguments:JSON.stringify({path:'/skills/studio/shop/menu-pricing/scripts/quote.js',input:{item:'rice',count:2}})}}]}:{content:'Confirmed'};
  const chunk=(delta,finish_reason)=>'data: '+JSON.stringify({id:'r',model:'offline',object:'chat.completion.chunk',created:1,
    choices:[{index:0,delta,finish_reason}]})+'\n\n';
  return new Response(chunk({role:'assistant'},null)+chunk(delta,call?'tool_calls':'stop')+'data: [DONE]\n\n',
    {headers:{'Content-Type':'text/event-stream'}});
};
let sessionId;
const agentId='plugin:studio/shop#story';
for(const first of [true,false]){
  const server=await start(options);
  async function api(path,data){
    const response=await server.fetch(new Request(webOrigin+'/api/v1/'+path,{method:data?'POST':'GET',
      headers:{Origin:webOrigin,'content-type':Buffer.isBuffer(data)?'application/zip':'application/json'},
      body:Buffer.isBuffer(data)?data:JSON.stringify(data)}));
    const json=await response.json();
    assert.equal(json.success,true,path+' '+json.errorCode);
    return json.data;
  }
  try{
    if(first){
      const {installId}=await api('plugins/inspect',await readFile('demo.zip'));
      await api('plugins/install',{installId});
      await api('api-model-configs',{name:'Offline',providerId:'groq',modelId:'llama-3.1-8b-instant',apiKey:'offline'});
      ({sessionId}=await api('world-sessions',{worldId:'sr-world-xiaofanguan',openingId:'morning-service',userCharacterId:'keeper'}));
    }
    const detail=await api('agent-definitions/items/'+encodeURIComponent(agentId));
    assert.equal(detail.revision,1);
    assert.equal(detail.source,'studio/shop');
    requests.length=0;
    const result=await api('agent/execute',{sessionId,agentId,input:'Price two bowls',skills:[{provider:'studio/shop',name:'menu-pricing'}]});
    assert.equal(result.text,'Confirmed');
    assert.equal(requests.length,2);
    assert.match(JSON.stringify(requests[0].messages),/scripts\/quote\.js/);
    const output=JSON.parse(requests[1].messages.find(m=>m.role==='tool').content);
    assert.deepEqual(output.result,{ok:true,total:8});
    console.log(JSON.stringify({first,elapsedMs:performance.now(),peakRssKiB:process.resourceUsage().maxRSS}));
  }finally{await server.close();}
}
