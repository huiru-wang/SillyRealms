import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import type {CredentialStore} from '../../infra/credentials.js';
import {AppError} from './errors.js';

export function credentials(root:string,vault:CredentialStore) {
  const workspace=createHash('sha256').update(resolve(root)).digest('hex');
  const ref=(config:{id:string;providerId:string})=>'sr:'+workspace+':'+encodeURIComponent(config.id)+':'+encodeURIComponent(config.providerId);
  const inflight=new Map<string,Promise<unknown>>();
  function serial<T>(id:string,operation:()=>Promise<T>) {
    const result=(inflight.get(id)??Promise.resolve()).then(operation,operation);
    inflight.set(id,result);
    const release=()=>{if(inflight.get(id)===result) inflight.delete(id);};
    void result.then(release,release);
    return result;
  }
  return {serial,
    async read(c:Parameters<typeof ref>[0]){
      let key;
      try {key=await vault.get(ref(c));} catch {throw new AppError('CREDENTIAL_STORE_ERROR');}
      if(!key?.trim()) throw new AppError('CREDENTIAL_NOT_CONFIGURED');
      return key;
    },
    async status(c:Parameters<typeof ref>[0]){
      try {return await vault.has(ref(c))?'configured':'missing';} catch {return 'unavailable';}
    },
    async set(c:Parameters<typeof ref>[0],key:string){
      try {await vault.set(ref(c),key);} catch {throw new AppError('CREDENTIAL_WRITE_FAILED');}
    },
    async remove(c:Parameters<typeof ref>[0]){
      try {await vault.delete(ref(c));} catch {throw new AppError('CREDENTIAL_STORE_ERROR');}
    },
  };
}
