import {isAbsolute,join,relative,sep} from 'node:path';
import {readFile,realpath} from 'node:fs/promises';
import {createReadStream} from 'node:fs';

export async function distribution(root:string,dataRoot:string){
  if(!isAbsolute(root)||!isAbsolute(dataRoot))throw Error('INVALID_ROOT');
  const dir=await realpath(root);
  const data=await realpath(dataRoot).catch(()=>dataRoot);
  const contains=(a:string,b:string)=>a===b||b.startsWith(a+sep);
  if(contains(dir,data)||contains(data,dir))throw Error('ROOT_OVERLAP');
  async function file(...parts:string[]){
    if(parts.some(p=>!p||/[\\/\0]/.test(p)||p==='.'||p==='..'))throw Error('INVALID_DISTRIBUTION_PATH');
    const path=await realpath(join(dir,...parts));
    if(relative(dir,path)!==parts.join(sep))throw Error('INVALID_DISTRIBUTION_PATH');
    return path;
  }
  return {json:async(...p:string[]):Promise<unknown>=>JSON.parse(await readFile(await file(...p),'utf8')),
    bytes:async(...p:string[])=>readFile(await file(...p)),stream:async(...p:string[])=>createReadStream(await file(...p))};
}
