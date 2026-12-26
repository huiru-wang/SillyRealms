import {createServer} from 'node:http';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {onTestFinished} from 'vitest';

export function response(text:string,reason:'stop'|'length'='stop'){
  let release!:()=>void,arrived!:()=>void;
  const received=new Promise<void>(resolve=>{arrived=resolve;});
  const wait=new Promise<void>(resolve=>{release=resolve;});
  onTestFinished(()=>release());
  return {text,reason,arrived,received,wait,release};
}
type Answer=((emit:(text:string)=>void)=>Promise<void>)|ReturnType<typeof response>|{name:string;args:object}|'ok'|'cached'|'empty'|'failed'|'partial'|'tool'|'missing'|'delay'|'pause'|'unicode'|'hold'|'note'|'unchanged';
type Payload={messages:{role:string;content:string}[];temperature?:number;tools?:{function:{name:string}}[];max_tokens?:number;max_completion_tokens?:number};
export async function modelServer(...responses:Answer[]) {
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const requests:{auth:string|undefined;payload:Payload}[]=[];
  const server=createServer(async(req,res)=>{
    const chunks:Buffer[]=[];
    for await(const chunk of req) chunks.push(chunk);
    const payload=JSON.parse(Buffer.concat(chunks).toString());
    requests.push({auth:req.headers.authorization,payload});
    const type=responses.shift();
    if(type==='delay') return;
    if(!type || type==='failed'){res.writeHead(429,{'Content-Type':'application/json'}).end('{"error":{"message":"sensitive-value"}}');return;}
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    const send=(delta:object,reason:string|null)=>res.write('data: '+JSON.stringify({id:'r',object:'chat.completion.chunk',
      model:'local',created:1,choices:[{index:0,delta,finish_reason:reason}],...(reason && type!=='missing' && {
        usage:{prompt_tokens:10,completion_tokens:2,total_tokens:12,...type==='cached'&&{prompt_tokens_details:{cached_tokens:6}}}})})+'\n\n');
    send({role:'assistant'},null);
    if(type==='pause'){send({role:'assistant'},null);await gate;}
    if(type==='hold')await gate;
    if(typeof type==='function'){
      await type(text=>send({content:text},null));
      send({},'stop');
    }else if(typeof type==='object'&&'text' in type){
      type.arrived();
      await type.wait;
      send({content:type.text},type.reason);
    }else if(typeof type==='object')send({tool_calls:[{index:0,id:'c'+requests.length,type:'function',
      function:{name:type.name,arguments:JSON.stringify(type.args)}}]},'tool_calls');
    else if(type==='unchanged')send({content:'{"updates":[]}'},'stop');
    else if(type==='unicode'){
      send({reasoning_content:'想🧠'},null);
      send({reasoning_content:'了'},null);
      send({content:'去🏠'},null);
      send({content:'吃饭'},'stop');
    } else if(type==='tool'||type==='pause'||type==='note') send({tool_calls:[{index:0,id:'c',type:'function',function:{name:type==='note'?'note_demo_test':'probe_demo_p',arguments:'{}'}}]},'tool_calls');
    else {
      if(type!=='empty') send({content:'Okay'},null);
      if(type!=='partial') send({},'stop');
    }
    res.end('data: [DONE]\n\n');
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  onTestFinished(()=>new Promise<void>(resolve=>{release();server.close(()=>resolve());server.closeAllConnections();}));
  return {release,url:'http://127.0.0.1:'+(server.address() as AddressInfo).port+'/v1',requests};
}

import {connect} from 'node:net';
export async function proxyServer(origin:string) {
  const seen:string[]=[];
  const sockets=new Set<import('node:net').Socket>();
  const proxy=createServer();
  proxy.on('connect',(req,socket,head)=>{
    if(req.url!==new URL(origin).host){socket.destroy();return;}
    seen.push(req.url);
    const dest=connect(Number(new URL(origin).port),'127.0.0.1',()=>{
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if(head.length)dest.write(head);
      socket.pipe(dest).pipe(socket);
    });
    sockets.add(dest);
    dest.on('error',()=>socket.destroy());
    socket.on('error',()=>dest.destroy());
    socket.on('close',()=>dest.destroy());
    dest.on('close',()=>{sockets.delete(dest);socket.destroy();});
  });
  proxy.listen(0,'127.0.0.1');
  await once(proxy,'listening');
  onTestFinished(()=>new Promise<void>(resolve=>{
    for(const socket of sockets)socket.destroy();
    proxy.close(()=>resolve());
  }));
  return {url:'http://127.0.0.1:'+(proxy.address() as AddressInfo).port,seen};
}
