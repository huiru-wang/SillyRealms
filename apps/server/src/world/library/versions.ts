import {text} from 'node:stream/consumers';
import {z} from 'zod';
import {isReleaseVersion,compareReleaseVersion} from '../content/release-version.js';
import {WORLD_CARD_VERSION,type Files} from '../content/index.js';
import type {WorldStore} from '../store/index.js';
import type {installer} from './install.js';
import type {Download} from './download.js';

const url=z.url({protocol:/^https$/}).refine(v=>{const u=new URL(v);return !u.username&&!u.password&&!u.hash;});
const release=z.object({
  version:z.string().refine(isReleaseVersion),title:z.string().optional(),published_at:z.iso.datetime({offset:true}),
  notes:z.string(),spec_version:z.string().min(1),artifact:z.object({format:z.enum(['zip','json']),url,
    sha256:z.string().regex(/^[0-9a-f]{64}$/),size_bytes:z.int().positive()}),
});
const index=z.object({schema_version:z.literal(1),id:z.string(),versions:z.array(release)});
type Versions=z.infer<typeof index>['versions'];
type Cache={source:string;versions:Versions;lastSuccessAt:number|null;lastAttemptAt:number;errorCode:string|null};
export function versions({worlds}:WorldStore,files:Files,install:ReturnType<typeof installer>,download:Download){
  const cache=new Map<string,Cache>();
  function current(id:string){
    const w=worlds.get(id),url=w.publication.update_url,sourceId=w.updateSourceId??w.id;
    const source=JSON.stringify([sourceId,url,w.createdAt]);
    const prior=cache.get(id);
    return {w,url,sourceId,source,prior:prior?.source===source?prior:null};
  }
  function get(id:string){
    const {w,url,prior}=current(id);
    const releases=(prior?.versions??[]).map(r=>({...structuredClone(r),supported:r.spec_version===WORLD_CARD_VERSION}));
    return {worldId:id,currentVersion:w.publication.release.version,latestVersion:releases[0]?.version??null,
      lastSuccessAt:prior?.lastSuccessAt??null,lastAttemptAt:prior?.lastAttemptAt??null,errorCode:prior?.errorCode??null,
      updateStatus:!url?'no_source':!prior?'not_checked':prior.errorCode?'failed':'ready',versions:releases};
  }
  async function refresh(id:string,signal=new AbortController().signal){
    const {source,url,prior,sourceId}=current(id);
    if(!url)return get(id);
    const lastAttemptAt=Date.now();
    try {
      signal.throwIfAborted();
      const data=index.parse(JSON.parse(await text(await download(url,signal))));
      signal.throwIfAborted();
      if(data.id!==sourceId||current(id).source!==source)throw Error('WORLD_UPDATE_SOURCE_CHANGED');
      const hashes=new Map(prior?.versions.map(r=>[r.version,r.artifact.sha256]));
      const seen=new Set<string>();
      for(const r of data.versions){
        if(seen.has(r.version)||hashes.has(r.version)&&hashes.get(r.version)!==r.artifact.sha256) throw Error('WORLD_UPDATE_CONFLICT');
        seen.add(r.version);
      }
      const versions=data.versions.sort((a,b)=>compareReleaseVersion(b.version,a.version));
      cache.set(id,{source,versions,lastAttemptAt,lastSuccessAt:Date.now(),errorCode:null});
    }catch(error){
      signal.throwIfAborted();
      if(current(id).source===source)cache.set(id,{source,versions:prior?.versions??[],lastAttemptAt,
        lastSuccessAt:prior?.lastSuccessAt??null,errorCode:'WORLD_UPDATE_CHECK_FAILED'});
      throw error;
    }
    return get(id);
  }
  async function apply(id:string,input:{version:string;expectedRevision:number;expectedSha256:string},signal=new AbortController().signal){
    const {url,prior,sourceId,w,source}=current(id);
    const r=prior?.versions.find(v=>v.version===input.version);
    if(!url||!r||r.spec_version!==WORLD_CARD_VERSION||r.artifact.sha256!==input.expectedSha256||input.expectedRevision!==w.revision)
      throw Error('WORLD_UPDATE_CONFLICT');
    signal.throwIfAborted();
    const stage=await files.prepare({format:r.artifact.format,bytes:await download(r.artifact.url,signal)},signal);
    try{
      const {publication,id:from}=stage.card.data;
      if(stage.size!==r.artifact.size_bytes||stage.hash!==r.artifact.sha256)throw Error('WORLD_ARTIFACT_INVALID');
      if(sourceId!==from||publication.update_url!==url||publication.release.version!==r.version||source!==current(id).source)
        throw Error('WORLD_UPDATE_SOURCE_CHANGED');
      return install.replace(id,w.revision,stage);
    }finally{await stage.dispose();}
  }
  return {get,refresh,apply};
}
