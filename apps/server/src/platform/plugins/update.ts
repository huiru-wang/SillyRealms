import {compareVersion,compatible} from './manifest.js';
import {latest,type Checked,type Origin,type VerifiedManifest} from './github.js';

export type Metadata=Origin & {update?:Checked};
export type Install={github?:Metadata|undefined;issue?:string|undefined;verified?:VerifiedManifest|undefined};
export function status(version:string,install:Install){
  const {github,issue}=install;
  const result=github?.update;
  if(!github||!result||issue==='PLUGIN_ORIGIN_CONFLICT'||issue==='PLUGIN_ID_MISMATCH'||
    issue==='GITHUB_PLUGIN_ID_MISMATCH'||issue==='GITHUB_REDIRECT')return;
  if(!compatible(result))return 'incompatible';
  if(github.commit===result.commit)return 'current';
  return compareVersion(result.version,version)>0?'available':'anomaly';
}
export function due(time:number|undefined,now:number){
  return time===undefined||time>now||now-time>=86_400_000;
}
type Target={id:string;install:Install;removed?:AbortSignal};
type Result={update:Checked;verified?:VerifiedManifest}|{issue:string};
const concurrency=2;
export async function checkUpdates(rows:Target[],signal:AbortSignal,save:(target:Target,result:Result)=>Promise<void>){
  const batch=new AbortController();
  const running=AbortSignal.any([signal,batch.signal]);
  let next=0;
  async function worker(){
    while(!running.aborted&&next<rows.length){
      const target=rows[next++]!;
      const github=target.install.github;
      if(!github||target.removed?.aborted||!due(github.update?.checkedAt,Date.now()))continue;
      const active=target.removed?AbortSignal.any([running,target.removed]):running;
      let result:Result;
      try{
        const {update,manifest}=await latest(github.repository,active,{id:target.id,github});
        result={update,...manifest&&{verified:{commit:update.commit,manifest}}};
      }catch(error){
        if(active.aborted)continue;
        const message=error instanceof Error?error.message:'';
        const issue=/^(GITHUB_[A-Z_]+|PLUGIN_ID_MISMATCH|PLUGIN_ORIGIN_CONFLICT)$/.test(message)?message:'GITHUB_REQUEST_FAILED';
        if(issue==='GITHUB_RATE_LIMIT')batch.abort();
        result={issue};
      }
      if(!signal.aborted&&!target.removed?.aborted)await save(target,result);
    }
  }
  const workers=Array.from({length:Math.min(concurrency,rows.length)},worker);
  try{await Promise.all(workers);}
  finally{batch.abort();await Promise.allSettled(workers);}
  signal.throwIfAborted();
}
