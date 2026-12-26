import {open,type Receive} from '../transport/sse.js';
import {ServerError,type Client,type RequestOptions} from '../transport/http.js';
export async function infer(client:Client,path:string,body:object,options:RequestOptions,progress:Receive){
  const stream=await open(await client.request(path,'POST',body,options,true));
  let result:unknown;
  await stream((event,data)=>{
    if(event==='error')throw new ServerError((data as {errorCode:string}).errorCode);
    if(event==='result')result=data;
    else progress(event,data);
  });
  if(result===undefined)throw Error('STREAM_DISCONNECTED');
  return result;
}
