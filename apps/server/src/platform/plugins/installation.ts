import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {stagePackage} from './archive.js';
import {download,latest,repository,type Origin} from './github.js';
import {compareVersion} from './manifest.js';
import type {Install} from './update.js';
import type {CatalogEntry,PresetImpact} from '../presets/index.js';

export type Stage=Awaited<ReturnType<typeof stagePackage>>;
type Input=(()=>Promise<Parameters<typeof stagePackage>[1]>)|string|undefined;
type Progress=(phase:'checking'|'downloading'|'verifying',bytes?:number)=>void;
type Prior={version:string;source:string;enabled:boolean;install:Install};
type Candidate={stage:Stage;prior:Prior|undefined;github:Origin|undefined;preset:PresetImpact|undefined};
type Service={
  current:(id:string)=>Prior|undefined;
  extension:(id:string)=>CatalogEntry|undefined;
  protect:(id:string)=>void;
  retained:(id:string)=>boolean;
  inUse:(id:string)=>boolean;
  preset:((id:string,owner:string)=>PresetImpact)|undefined;
};
function operation(prior:Prior|undefined,github:Origin|undefined,version:string){
  if(!prior)return 'install';
  if(prior.source!==(github?'github':'local')||prior.install.github?.repositoryId!==github?.repositoryId)return 'replace';
  const delta=compareVersion(version,prior.version);
  return delta>0?'upgrade':delta<0?'downgrade':'reinstall';
}
export function installations(root:string,service:Service,closing:AbortSignal){
  const pending=new Map<string,{candidate:Candidate;timer:NodeJS.Timeout;expiresAt:number}>();
  const active=new Set<Promise<unknown>>();
  function track<T>(work:Promise<T>){
    active.add(work);
    const done=()=>active.delete(work);
    void work.then(done,done);
    return work;
  }
  function take(id:string){
    const entry=pending.get(id);
    if(!entry)return;
    pending.delete(id);
    clearTimeout(entry.timer);
    return entry;
  }
  function cancel(id:string){
    const entry=take(id);
    return entry?track(entry.candidate.stage.cleanup()):Promise.resolve();
  }
  function invalidate(pluginId:string){
    for(const [ticket,{candidate}] of pending){
      if(candidate.stage.candidate.manifest.id===pluginId)
        void cancel(ticket).catch(()=>console.error({code:'PLUGIN_CLEANUP_FAILED'}));
    }
  }
  let busy=0;
  async function preview(input:Input,request:AbortSignal,target?:string,progress?:Progress){
    const signal=AbortSignal.any([closing,request]);
    signal.throwIfAborted();
    if(busy+pending.size>=2)throw Error('PLUGIN_INSTALL_BUSY');
    busy++;
    let stage:Stage|undefined;
    try{
      if(target)service.protect(target);
      const installed=target?service.current(target):undefined;
      if(target&&!installed)throw Error('PLUGIN_NOT_FOUND');
      const remote=typeof input==='string'||input===undefined;
      if(installed&&installed.source!==(remote?'github':'local'))throw Error('PLUGIN_ORIGIN_CONFLICT');
      const bound=installed?.install.github;
      const repo=typeof input==='string'?repository(input):bound?.repository;
      if(remote&&!repo)throw Error('PLUGIN_ORIGIN_CONFLICT');
      if(repo)progress?.('checking');
      const release=repo?await latest(repo,signal,target&&bound?{id:target,github:bound,verified:installed?.install.verified}:undefined):undefined;
      if(release&&!release.manifest)throw Error('PLUGIN_INCOMPATIBLE');
      const github=release?.github;
      if(release?.manifest)service.protect(release.manifest.id);
      // Reserve a slot before buffering a multipart upload or starting a download.
      if(github)progress?.('downloading');
      const bytes=typeof input==='function'?await input():await download(github!,signal);
      stage=await stagePackage(root,bytes,signal,{wrapped:!!github,...progress&&{
        onDownload:size=>progress('downloading',size),onVerify:()=>progress('verifying'),
      }});
      signal.throwIfAborted();
      const {manifest,catalogInfo:info,preset:agent}=stage.candidate;
      const {id,version}=manifest;
      service.protect(id);
      if(target&&target!==id)throw Error('PLUGIN_ID_MISMATCH');
      if(release&&!isDeepStrictEqual(release.manifest,manifest))throw Error('PLUGIN_RELEASE_CONFLICT');
      const prior=service.current(id);
      if(target&&installed!==prior)throw Error('PLUGIN_INSTALL_CONFLICT');
      const preset=agent?service.preset?.(agent.id,id):undefined;
      const previous=service.extension(id);
      const additions=(key:'tools'|'skills')=>info[key].filter(t=>!previous?.[key].some(old=>old.name===t.name)).map(t=>t.name);
      const removed=(key:'tools'|'skills')=>previous?.[key].filter(t=>!info[key].some(now=>now.name===t.name)).map(t=>t.name)??[];
      const installId=randomUUID(),ttl=600_000,expiresAt=Date.now()+ttl;
      const result={installId,expiresAt,manifest,retainedData:!prior&&service.retained(id),
        previousTasks:!prior&&service.inUse(id),source:github?'github':'local',operation:operation(prior,github,version),
        previous:prior?{version:prior.version,source:prior.source,enabled:prior.enabled,repository:prior.install.github?.repository,
          commit:prior.install.github?.commit}:null,
        repository:github?.repository,commit:github?.commit,notes:release?.update.notes,
        versionChange:prior?Math.sign(compareVersion(version,prior.version)):0,
        preset:agent?{...preset,name:agent.name}:null,hasPreset:!!agent,
        variables:info.variables.filter(v=>!previous?.variables.includes(v)),context:info.context&&!previous?.context,
        tools:additions('tools'),skills:additions('skills'),hooks:info.hooks.filter(h=>!previous?.hooks.includes(h)),
        completion:info.hooks.includes('run.completed'),
        removed:{tools:removed('tools'),skills:removed('skills'),hooks:previous?.hooks.filter(h=>!info.hooks.includes(h))??[],
          variables:previous?.variables.filter(v=>!info.variables.includes(v))??[],context:!!previous?.context&&!info.context}};
      const timer=setTimeout(()=>{void cancel(installId).catch(()=>console.error({code:'PLUGIN_CLEANUP_FAILED'}));},ttl);
      timer.unref();
      pending.set(installId,{candidate:{stage,prior,github,preset},timer,expiresAt});
      stage=undefined;
      return result;
    }finally{busy--;await stage?.cleanup();}
  }
  return {
    inspect:(input:Input,signal:AbortSignal,target?:string,progress?:Progress)=>track(preview(input,signal,target,progress)),
    cancel,invalidate,
    async claim(installId:string){
      const entry=take(installId);
      if(!entry)throw Error('PLUGIN_CONFIRMATION_EXPIRED');
      if(Date.now()<entry.expiresAt)return entry.candidate;
      await entry.candidate.stage.cleanup();
      throw Error('PLUGIN_CONFIRMATION_EXPIRED');
    },
    async close(){
      await Promise.allSettled([...pending.keys()].map(cancel));
      await Promise.allSettled([...active]);
    },
  };
}
