import {http} from '../transport/http.js';
export const client=http(document.querySelector<HTMLMetaElement>('meta[name=sr-api]')!.content);
export class ApiError extends Error{
  constructor(readonly errorCode:string,readonly errorMessage:string,readonly status?:number){
    super(errorMessage||errorCode);
  }
}
export async function api<T=unknown>(path:string,options:RequestInit={}):Promise<T>{
  const {signal,body,method}=options;
  const response=await client.request(path,method,typeof body==='string'?JSON.parse(body):body??undefined,signal?{signal}:{});
  const envelope=await response.json();
  if(!response.ok||!envelope.success)throw new ApiError(envelope.errorCode,envelope.errorMessage||response.statusText,response.status);
  return envelope.data;
}
export const json=JSON.stringify;
export type HttpRequest=typeof api;
