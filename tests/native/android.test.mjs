import {demo} from '../fixtures/extensions/skill-demo.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {cp,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {webOrigin,stageOrigin,authHeader} from '@sillyrealms/contracts/native';

test('service in a clean directory, startup, host authentication, frame, package and shutdown',{timeout:90000},async t=>{
  const temp=await mkdtemp(join(tmpdir(),'sr-device-')),resources=join(temp,'app');
  t.after(()=>rm(temp,{recursive:true,force:true}));
  await cp('apps/android/build/content',resources,{recursive:true});
  const child=spawn(process.execPath,['runtime/service.cjs','3'],{cwd:resources,stdio:['ignore','inherit','inherit','pipe']});
  t.after(()=>{if(child.exitCode===null)child.kill();});
  const result=once(child,'exit');
  const socket=child.stdio[3],send=obj=>socket.write(JSON.stringify(obj)+'\n');
  const reply=once(createInterface({input:socket}),'line');
  const token='local-fixture';
  send({type:'start',root:join(temp,'data'),resources,token});
  const [line]=await Promise.race([reply,result]);
  assert.deepEqual(JSON.parse(line),{type:'ready'});
  const api=webOrigin+'/api/v1/',headers={[authHeader]:token};
  assert.equal((await fetch(api+'deployment')).status,403);
  assert.equal((await fetch(stageOrigin+'/api/v1/deployment',{headers})).status,404);
  assert.equal((await fetch(webOrigin+'/frame.html')).status,404);
  assert.equal((await fetch(stageOrigin+'/frame.html')).status,200);
  assert.equal((await fetch(stageOrigin+'/esbuild.wasm',{method:'HEAD'})).status,200);
  const worlds=await (await fetch(api+'worlds',{headers})).json();
  assert.equal(worlds.data.items.length,2);
  for(const key of ['export','original']){
    const result=await fetch(api+'worlds/'+worlds.data.items[0].id+'/'+key,{headers});
    assert.match(result.headers.get('content-disposition'),/filename\*=UTF-8''.+\.zip/);
    assert.equal(Buffer.from(await result.arrayBuffer()).readUInt16BE(),0x504b);
  }
  const preview=await fetch(api+'plugins/inspect',{method:'POST',body:await demo(),headers:{...headers,'content-type':'application/zip'}});
  assert.equal(preview.status,200);
  const {data:{installId}}=await preview.json();
  const install=await fetch(api+'plugins/install',{method:'POST',body:JSON.stringify({installId}),headers:{...headers,'content-type':'application/json'}});
  assert.equal(install.status,201);
  const catalog=await (await fetch(api+'agent-definitions/extensions',{headers})).json();
  assert.deepEqual(catalog.data.providers.find(p=>p.id==='studio/shop').skills.map(s=>s.name),['menu-pricing','receipt']);
  send({type:'stop'});
  assert.equal((await result)[0],0);
  for(const url of [webOrigin,stageOrigin])await assert.rejects(fetch(url));
});
