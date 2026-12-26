import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const probe=join(import.meta.dirname,'../apps/server/dist/main/smoke.js');

test('two working directories, isolated temp paths, legacy data unchanged, failed init exits',async t=>{
  const root=await mkdtemp(join(tmpdir(),'isolation-'));
  t.after(()=>rm(root,{recursive:true}));
  const old=join(root,'legacy');
  await mkdir(old);
  await writeFile(join(old,'sentinel'),'original');
  const run=(cwd,TMPDIR)=>promisify(execFile)(process.execPath,[probe],{
    cwd,timeout:10000,env:{HOME:old,SR_DATA_DIR:old,SILLYREALMS_DATA_DIR:old,TMPDIR},
  });
  await Promise.all(['first','second'].map(async name=>{
    const cwd=join(root,name);
    const scratch=join(cwd,'tmp');
    await mkdir(scratch,{recursive:true});
    const {stdout}=await run(cwd,scratch);
    assert.match(stdout,/SQLite probe OK/);
    assert.deepEqual(await readdir(cwd,{recursive:true}),['tmp']);
  }));
  await assert.rejects(run(root,join(root,'missing')),e=>
    e.code===1 && e.stderr.includes('Probe failed scratch') && !e.stderr.includes(root));
  assert.deepEqual(await readdir(old),['sentinel']);
  assert.equal(await readFile(join(old,'sentinel'),'utf8'),'original');
  const artifacts=await readdir(join(import.meta.dirname,'../apps/server/dist'),{recursive:true});
  assert.deepEqual(artifacts.filter(file=>/\.test\.|(^|\/)testing(\/|$)/.test(file)),[]);
});

test('compiled template worker loads the correct resources in an external process',async()=>{
  const moduleURL=new URL('../apps/server/dist/infra/templates/index.js',import.meta.url);
  const program="import {renderTemplates} from "+JSON.stringify(moduleURL.href)+
    ";console.log(await renderTemplates({nodes:[{id:'n',prompt:'<%- providers.a.x %>'}],data:{providers:{a:{x:'compiled'}}},bodies:[]}))";
  const {stdout}=await promisify(execFile)(process.execPath,['--input-type=module','-e',program],{cwd:tmpdir(),timeout:10000});
  assert.match(stdout,/compiled/);
});
