import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {expect,it,onTestFinished,vi} from 'vitest';
import {start} from '@sillyrealms/server';
import {launch} from './fixtures/server.js';
import {archive,releases} from './fixtures/plugins/github.js';

async function fixture(){
  const options=await launch(),dir=join(options.distributionRoot,'preinstalled');
  await mkdir(dir);
  const path=join(options.distributionRoot,'manifest.json');
  const base=JSON.parse(await readFile(path,'utf8'));
  async function snapshot(name:string,version='1.0.0'){
    const id='alice/'+name,file=name+'.zip';
    const manifest={id,name,version,specVersion:'0.1',settings:'components/Settings.tsx'};
    const bytes=await archive({'snapshot/manifest.json':JSON.stringify(manifest),'snapshot/components/Settings.tsx':'export default ()=>null;'});
    await writeFile(join(dir,file),bytes);
    return {id,file,version,repository:'Alice/'+name,repositoryId:'1234',commit:'1'.repeat(40),
      sha256:createHash('sha256').update(bytes).digest('hex')};
  }
  async function boot(...preinstalledPlugins:Awaited<ReturnType<typeof snapshot>>[]){
    await writeFile(path,JSON.stringify({...base,preinstalledPlugins}));
    const server=await start(options);
    onTestFinished(server.close);
    async function call(route='',body?:object,method='POST'){
      const zip=Buffer.isBuffer(body);
      const response=await server.fetch(new Request('http://localhost/api/v1/plugins'+route,body?
        {method,headers:{'content-type':zip?'application/zip':'application/json'},body:zip?new Uint8Array(body):JSON.stringify(body)}:{}));
      const result=JSON.parse(await response.text());
      expect(result.success,result.errorCode).toBe(true);
      return result.data;
    }
    const list=async()=>(await call()).items.filter((p:{source:string})=>p.source!=='builtin');
    return {...server,call,list};
  }
  return {boot,snapshot,dir};
}

it.each([false,true])('seeds GitHub once per ID, respects uninstall (clear=%s) and previews a fresh install',async deleteData=>{
  const {state,url,requests}=releases();
  const {boot,snapshot}=await fixture();
  const item=await snapshot('demo'),id=item.id;
  const first=await boot(item);
  expect(await first.list()).toMatchObject([{id,source:'github',enabled:true,error:null,github:{repository:item.repository,commit:item.commit}}]);
  await first.call('/'+id+'/data/set',{scope:'settings',scopeId:'',key:'text',value:'saved'});
  await first.call('/'+id+'/enabled',{enabled:false},'PATCH');
  await first.close();
  const newer=await snapshot('demo','2.0.0'),second=await boot(newer);
  const saved=await second.list();
  expect(saved).toMatchObject([{id,version:'1.0.0',enabled:false,source:'github'}]);
  await second.call('/'+id+'/uninstall',{installationRevision:saved[0].installationRevision,deleteData});
  await second.close();
  const extra=await snapshot('extra'),third=await boot(newer,extra);
  expect(await third.list()).toMatchObject([{id:extra.id,source:'github'}]);
  expect(requests).toEqual([]);
  state.version='0.9.0';
  const preview=await third.call('/inspect',{url});
  expect(preview).toMatchObject({operation:'install',previous:null,versionChange:0,retainedData:!deleteData});
  expect(JSON.stringify(preview)).not.toContain('1.0.0');
  await third.call('/install',{installId:preview.installId});
  expect(await third.list()).toMatchObject([{id,version:'0.9.0',enabled:true,source:'github'},{id:extra.id}]);
  await third.close();
  const fourth=await boot(newer);
  expect(await fourth.list()).toMatchObject([{id,version:'0.9.0'},{id:extra.id}]);
});

it('isolates invalid snapshots, retries on repair and never replaces a user ZIP',async()=>{
  const {boot,snapshot,dir}=await fixture();
  const a=await snapshot('alpha'),b=await snapshot('beta'),c=await snapshot('custom');
  const log=vi.spyOn(console,'error').mockImplementation(()=>{});
  onTestFinished(()=>{log.mockRestore();});
  const first=await boot({...a,sha256:'0'.repeat(64)},{...c,version:'1.0.1'},b);
  expect(log).toHaveBeenCalledWith({code:'PLUGIN_PREINSTALL_FAILED',id:a.id,reason:'PLUGIN_DIGEST_MISMATCH'});
  expect(log).toHaveBeenCalledWith({code:'PLUGIN_PREINSTALL_FAILED',id:c.id,reason:'PLUGIN_RELEASE_CONFLICT'});
  expect(await first.list()).toMatchObject([{id:b.id}]);
  const {installId}=await first.call('/inspect',await readFile(join(dir,c.file)));
  await first.call('/install',{installId});
  await first.close();
  const next=await boot(a,b,c);
  expect(await next.list()).toMatchObject([{id:a.id,source:'github'},{id:b.id,source:'github'},{id:c.id,source:'local'}]);
  await next.close();
  await expect(boot(a,a)).rejects.toThrow('PLUGIN_ID_CONFLICT');
  await expect(boot({...a,id:'sillyrealms/world',repository:'SillyRealms/World'})).rejects.toThrow('PLUGIN_ID_CONFLICT');
});

it('checks a preinstalled release against its bound repository only after readiness',async()=>{
  const {state,requests}=releases();
  const {boot,snapshot}=await fixture();
  const item=await snapshot('demo');
  const server=await boot(item);
  state.version='1.2.0';
  state.sha='2'.repeat(40);
  expect(requests).toHaveLength(0);
  server.ready();
  await expect.poll(async()=>(await server.list())[0].github.status).toBe('available');
  expect(await server.list()).toMatchObject([{version:item.version,github:{commit:item.commit,version:state.version}}]);
  expect(requests.some(url=>url.includes('codeload.github.com'))).toBe(false);
  const preview=await server.call('/'+item.id+'/inspect',{});
  expect(preview).toMatchObject({operation:'upgrade',previous:{version:item.version},commit:state.sha});
  await server.call('/install',{installId:preview.installId});
  await server.close();
  const restarted=await boot(item);
  expect(await restarted.list()).toMatchObject([{version:state.version,github:{commit:state.sha}}]);
});
