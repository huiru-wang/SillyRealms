import {Readable} from 'node:stream';
import {z} from 'zod';
import {pluginId,parts,version,compatible,parseManifest} from './manifest.js';

const sha=z.string().regex(/^[a-f0-9]{40}$/);
const pathPattern=/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i;
export const origin=z.object({repositoryId:z.string().regex(/^[1-9]\d*$/),repository:z.string().regex(pathPattern),commit:sha});
export type Origin=z.infer<typeof origin>;
export const checked=z.object({version,commit:sha,checkedAt:z.number().int().nonnegative(),notes:z.string().optional(),
  specVersion:z.union([z.string(),z.number()]),minHostVersion:version.optional()});
export type Checked=z.infer<typeof checked>;
export function repository(url:string){
  const raw=/^https:\/\/github\.com\/([^/?#]+\/[^/?#]+)\/?$/i.exec(url)?.[1]?.replace(/\.git$/i,'');
  if(!raw||!pathPattern.test(raw)||/\/\.+$/.test(raw))throw Error('GITHUB_INVALID_URL');
  return raw;
}
const info=z.object({id:z.number().int().positive(),full_name:z.string().regex(pathPattern),private:z.literal(false)});
const release=z.object({draft:z.literal(false),prerelease:z.literal(false),tag_name:z.string(),body:z.string().nullish()});
const reference=z.object({object:z.object({type:z.enum(['tag','commit']),sha})});
const header=z.object({id:z.string(),version,specVersion:checked.shape.specVersion,minHostVersion:version.optional()});

// Only the API repository name is case-insensitive. Never rewrite a manifest ID.
export function matchesRepository(id:string,repository:string){
  return id===repository.toLowerCase()&&pluginId.safeParse(id).success;
}

async function request(url:string,signal:AbortSignal,accept='application/vnd.github+json'){
  try{
    const response=await fetch(url,{signal,redirect:'manual',credentials:'omit',headers:{accept,'user-agent':'SillyRealms'}});
    if(response.ok||response.status===302)return response;
    await response.body?.cancel();
    if(response.status>=300&&response.status<400)throw Error('GITHUB_REDIRECT');
    if(response.status===429||response.status===403)throw Error('GITHUB_RATE_LIMIT');
    if(response.status===404)throw Error(url.endsWith('/releases/latest')?'GITHUB_NO_RELEASE':'GITHUB_NOT_FOUND');
    throw Error('GITHUB_REQUEST_FAILED');
  }catch(error){
    if(signal.aborted&&signal.reason?.name!=='TimeoutError')signal.throwIfAborted();
    if(error instanceof Error&&error.message.startsWith('GITHUB_'))throw error;
    throw Error('GITHUB_REQUEST_FAILED');
  }
}
async function read(base:string,path:string,signal:AbortSignal,raw=false){
  const timeout=AbortSignal.any([signal,AbortSignal.timeout(15_000)]);
  const response=await request(base+path,timeout,raw?'application/vnd.github.raw+json':undefined);
  if(!response.ok||!response.body){await response.body?.cancel();throw Error('GITHUB_REDIRECT');}
  const max=raw?256*1024:1024*1024;
  const reader=response.body.getReader(),chunks:Uint8Array[]=[];
  let bytes=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      bytes+=value.length;
      if(bytes>max)throw Error('PLUGIN_SIZE_LIMIT');
      chunks.push(value);
    }
  }catch(error){
    signal.throwIfAborted();
    if(error instanceof Error&&error.message==='PLUGIN_SIZE_LIMIT')throw error;
    throw Error('GITHUB_REQUEST_FAILED',{cause:error});
  }finally{await reader.cancel().catch(()=>{});}
  return JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(Buffer.concat(chunks))) as unknown;
}
export type VerifiedManifest={commit:string;manifest:ReturnType<typeof parseManifest>};
type Expected={id:string;github:Origin;verified?:VerifiedManifest|undefined};

// These two endpoints are independent. Stop the sibling request on failure.
async function metadata(base:string,signal:AbortSignal){
  const stop=new AbortController();
  const active=AbortSignal.any([signal,stop.signal]);
  try{
    return await Promise.all([read(base,'',active),read(base,'/releases/latest',active)]);
  }catch(error){
    stop.abort();
    throw error;
  }
}
export async function latest(repo:string,signal:AbortSignal,expected?:Expected){
  if(!pathPattern.test(repo)||/\/\.+$/.test(repo))throw Error('GITHUB_INVALID_URL');
  const base='https://api.github.com/repos/'+repo;
  const [repositoryInfo,releaseInfo]=await metadata(base,signal);
  const meta=info.parse(repositoryInfo);
  if(meta.full_name.toLowerCase()!==repo.toLowerCase()||
    expected&&(String(meta.id)!==expected.github.repositoryId||!matchesRepository(expected.id,meta.full_name)))
    throw Error('PLUGIN_ORIGIN_CONFLICT');
  const rel=release.safeParse(releaseInfo);
  if(!rel.success)throw Error('GITHUB_NO_RELEASE');
  const {tag_name:tag,body}=rel.data;
  const advertised=parts(tag.slice(1));
  if(!tag.startsWith('v')||!advertised||advertised.pre)throw Error('GITHUB_INVALID_TAG');
  let ref=reference.parse(await read(base,'/git/ref/tags/'+encodeURIComponent(tag),signal)).object;
  for(let depth=0;ref.type==='tag';depth++){
    if(depth>=5)throw Error('GITHUB_INVALID_TAG');
    ref=reference.parse(await read(base,'/git/tags/'+ref.sha,signal)).object;
  }
  const commit=ref.sha;
  // A tag is mutable. Reuse the checked manifest only after resolving its commit again.
  const cached=expected?.verified;
  const pinned=cached?.commit===commit?cached.manifest:undefined;
  const raw=pinned??await read(base,'/contents/manifest.json?ref='+commit,signal,true);
  const data=header.parse(raw);
  if(!matchesRepository(data.id,meta.full_name))throw Error('GITHUB_PLUGIN_ID_MISMATCH');
  if(tag!=='v'+data.version)throw Error('GITHUB_INVALID_TAG');
  const manifest=pinned??(compatible(data)?parseManifest(raw):undefined);
  const github={repository:meta.full_name,repositoryId:String(meta.id),commit};
  const update:Checked={version:data.version,commit,specVersion:data.specVersion,minHostVersion:data.minHostVersion,
    checkedAt:Date.now(),notes:body?body.slice(0,16384)+(body.length>16384?'…':''):undefined};
  return {github,update,manifest};
}
export async function download(github:Origin,signal:AbortSignal){
  const timeout=AbortSignal.any([signal,AbortSignal.timeout(60_000)]);
  const {repository,commit}=origin.parse(github);
  const response=await request('https://codeload.github.com/'+repository+'/legacy.zip/'+commit,timeout,'application/zip');
  if(!response.ok||!response.body){
    await response.body?.cancel();
    throw Error('GITHUB_REDIRECT');
  }
  return Readable.fromWeb(response.body,{signal:timeout});
}
