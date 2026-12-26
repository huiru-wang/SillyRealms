import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,rm,readdir,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {createInterface} from 'node:readline';

const host='http://127.0.0.1:45862',frame='http://127.0.0.1:45863';
test('Web starts after a port failure, streams events, and returns to the same save after a forced exit',{timeout:30000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'sr-standalone-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const root=join(dir,'web');
  const sentinel=join(dir,'other.sqlite');
  await writeFile(sentinel,'other');
  const boot=(dataRoot=root)=>{
    const child=spawn(process.execPath,[resolve('apps/server/dist/main/web.js')],{cwd:dir,
      env:{...process.env,SR_DATA_ROOT:dataRoot},stdio:['ignore','pipe','pipe']});
    const exit=once(child,'exit');
    const ready=once(createInterface({input:child.stdout}),'line');
    let reason='';child.stderr.on('data',buf=>reason+=buf);
    t.after(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill();});
    return {child,exit,ready:()=>Promise.race([ready,exit]).then(([line])=>assert.equal(line,host,reason)),reason:()=>reason};
  };
  const v1=Buffer.alloc(100);
  v1.writeUInt32BE(1,60);v1.writeUInt32BE(0x53525633,68);
  const legacy=join(dir,'v1');
  await mkdir(legacy);
  await writeFile(join(legacy,'application.sqlite'),v1);
  const denied=boot(legacy);
  assert.notEqual((await denied.exit)[0],0);
  assert.match(denied.reason(),/DATABASE_IDENTITY.*本版需要空数据目录.*保留原目录/);
  assert.deepEqual(await readFile(join(legacy,'application.sqlite')),v1);
  const conflict=createServer().listen(45862,'127.0.0.1');
  await once(conflict,'listening');
  try{
    const failure=boot();
    assert.notEqual((await failure.exit)[0],0);
    assert.match(failure.reason(),/EADDRINUSE/);
    assert.ok(!(await readdir(root)).includes('.sr-v3.pid'));
    await assert.rejects(fetch(frame));
  }finally{conflict.close();}
  const first=boot();
  await first.ready();
  async function api(path,body){
    const r=await fetch(host+'/api/v1'+path,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
    assert.equal(r.ok,true,path);
    return (await r.json()).data;
  }
  assert.equal((await fetch(host)).status,200);
  const license=await fetch(host+'/assets/licenses.txt');
  assert.equal(license.status,200);
  const text=await license.text();
  for(const marker of ['SillyRealms Community License','SRCL-1.0','明确书面授权','Apache License','THIRD-PARTY-NOTICES.md','react@']){
    assert.ok(text.includes(marker),marker);
  }
  assert.equal((await fetch(frame+'/frame.html')).status,200);
  assert.equal((await fetch(frame+'/api/v1/worlds')).status,404);
  assert.equal((await fetch(host+'/api/v1/worlds',{headers:{origin:frame}})).status,403);
  const {preinstalledPlugins}=JSON.parse(await readFile('distribution/dist/manifest.json','utf8'));
  const plugins=(await api('/plugins')).items;
  const expected=preinstalledPlugins.map(p=>[p.id,'github',p.version,p.repository,p.commit,true,null]).sort();
  assert.deepEqual(plugins.map(p=>[p.id,p.source,p.version,p.github?.repository,p.github?.commit,p.enabled,p.error]),
    [['sillyrealms/world','builtin','1.0.0',undefined,undefined,true,null],...expected]);
  const {sessionId}=await api('/world-sessions',{worldId:'sr-world-xiaofanguan',userCharacterId:'keeper',openingId:'morning-service'});
  const session='/sessions/'+sessionId;
  const runs=session+'/threads/main/runs';
  const before=await api(runs);
  const controller=new AbortController();
  const stream=await fetch(host+'/api/v1'+session+'/events',{signal:controller.signal});
  assert.match(stream.headers.get('content-type'),/event-stream/);
  assert.deepEqual((await api(session)).runtimeConfig.ui,{components:[],messageRules:[]});
  const view=await api(session+'/ui/prepare',{});
  assert.deepEqual(view.uiErrors,[]);
  assert.deepEqual(view.ui['sillyrealms/world'].slots.map(s=>s.id),['inn-header','inn-ledger','world-engine.state-notice']);
  assert.deepEqual(view.runtimeConfig.ui.components.map(c=>[c.providerId,c.id]),[
    ['sillyrealms/world','inn-header'],['sillyrealms/world','inn-ledger'],['sillyrealms/world','world-engine.state-notice'],
    ...plugins.slice(1).flatMap(p=>(p.manifest.ui?.slots??[]).map(slot=>[p.id,slot.id]))]);
  controller.abort();
  first.child.kill('SIGKILL');
  await first.exit;
  const second=boot();
  await second.ready();
  assert.deepEqual(await api(runs),before);
  assert.deepEqual((await api(session)).runtimeConfig.ui,view.runtimeConfig.ui);
  assert.equal(before.items.length,1);
  second.child.kill('SIGTERM');
  assert.equal((await second.exit)[0],0);
  assert.equal(await readFile(sentinel,'utf8'),'other');
  assert.ok(!(await readdir(root)).includes('.sr-v3.pid'));
  for(const url of [host,frame])await assert.rejects(fetch(url));
});
