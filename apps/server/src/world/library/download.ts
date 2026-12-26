import {Readable} from 'node:stream';
export type Download=(url:string,signal:AbortSignal)=>Promise<Readable>;
export const download:Download=async(url,signal)=>{
  const response=await fetch(url,{signal,redirect:'error'});
  if(!response.ok||!response.body){await response.body?.cancel();throw Error('WORLD_DOWNLOAD_FAILED');}
  return Readable.fromWeb(response.body);
};
