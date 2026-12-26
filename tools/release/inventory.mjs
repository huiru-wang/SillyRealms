import {readdir,readFile,mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {join,relative,sep} from 'node:path';
import {load} from 'js-yaml';

export async function digest(file){
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(file))hash.update(chunk);
  return hash.digest('hex');
}
export async function files(dir){
  const result=[];
  for(const item of await readdir(dir,{recursive:true,withFileTypes:true})){
    const path=join(item.parentPath,item.name);
    if(item.isSymbolicLink())throw Error('Unexpected link '+path);
    if(item.isFile())result.push(relative(dir,path).split(sep).join('/'));
  }
  return result.sort();
}
export async function inventory(){
  const artifacts={};
  for(const dir of ['distribution/dist','apps/web/dist','apps/server/dist','packages/contracts/dist','packages/sr-sdk/dist',
    'packages/sr-plugin-sdk/dist','packages/sr-ui-compiler/dist']){
    for(const entry of await files(dir)){
      const name=dir+'/'+entry;
      artifacts[name]=await digest(name);
    }
  }
  const lock=load(await readFile('pnpm-lock.yaml','utf8'));
  const packages=Object.keys(lock.packages).sort();
  const dest='dist/release';
  await mkdir(dest,{recursive:true});
  const report={format:1,lock:await digest('pnpm-lock.yaml'),artifacts,packages};
  await writeFile(join(dest,'inventory.json'),JSON.stringify(report,null,2)+'\n');
  return report;
}
if(import.meta.main)await inventory();
