import {api,ApiError,client,json} from './request.js';
import {open} from '../transport/sse.js';
export type {PluginManifest,PluginSource,PluginTranslations} from '@sillyrealms/contracts/plugin';
import {segment} from './index.js';
export const pluginPath=(id:string)=>'/plugins/'+id.split('/').map(segment).join('/');

export function uninstallPlugin(id:string,installationRevision:string,deleteData:boolean){
  return api(pluginPath(id)+'/uninstall',{method:'POST',body:json({installationRevision,deleteData})});
}

export type PluginProgress={phase:'checking'|'downloading'|'verifying';bytes?:number};
export async function inspectGitHub<T>(id:string|undefined,url:string,signal:AbortSignal,progress:(value:PluginProgress)=>void){
  const path=(id?pluginPath(id):'/plugins')+'/inspect';
  const stream=await open(await client.request(path,'POST',id?{}:{url},{signal},true));
  let result:T|undefined;
  await stream((event,data)=>{
    if(event==='progress')progress(data as PluginProgress);
    if(event==='result')result=data as T;
    if(event==='error'){
      const {errorCode,errorMessage}=data as {errorCode:string;errorMessage:string};
      throw new ApiError(errorCode,errorMessage);
    }
  });
  if(!result)throw Error('STREAM_DISCONNECTED');
  return result;
}

export type UpdateNotice={count:number;id?:string};
export async function watchPlugins(signal:AbortSignal,receive:(data:UpdateNotice)=>void){
  const stream=await open(await client.request('/plugins/updates','GET',undefined,{signal},true));
  return stream((event,data)=>{if(event==='updates')receive(data as UpdateNotice);});
}
