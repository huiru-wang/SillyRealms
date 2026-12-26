import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {notices} from './notices.mjs';
import {pendingRights,inputs} from './licensing.mjs';

test('all distribution inputs, including snapshots and loose files, need authorization',()=>{
  assert.deepEqual(inputs({
    worlds:[{source:'w'}],plugins:[{directory:'p'}],themes:[{source:'t'}],
    preinstalledPlugins:[{file:'x.zip'}],agents:[{file:'a.json'}],interfaceThemes:['dark'],
  }),['agents/a.json','interface-themes/dark','p','preinstalled/x.zip','t','w']);
  assert.throws(()=>pendingRights({w:'1'},{}),/rights.json/);
  assert.throws(()=>pendingRights({}, {w:{}}),/rights.json/);
  assert.throws(()=>pendingRights({w:'1'},{w:{status:'cleared',evidence:' '}}),/evidence/);
});

test('approval covers only the reviewed bytes and restricted inputs remain blocked',()=>{
  const reviewed={status:'cleared',evidence:'permission record',sha256:'1'};
  assert.deepEqual(pendingRights({w:'1'},{w:reviewed}),[]);
  assert.deepEqual(pendingRights({w:'1'},{w:reviewed},['w/file','w-old/file']),['w-old/file unreviewed source']);
  assert.deepEqual(pendingRights({w:'2'},{w:reviewed}),['w changed 2']);
  for(const status of ['pending','restricted']){
    assert.deepEqual(pendingRights({w:'1'},{w:{...reviewed,status}}),['w '+status+' 1']);
  }
});

test('the first page contains only SRCL and the next page includes the SDK terms and third-party notices',async()=>{
  const read=async file=>(await readFile(file,'utf8')).replaceAll('\r\n','\n').trim();
  const bundle=notices();
  const boundary=bundle.indexOf('\f');
  assert.ok(boundary>0);
  assert.equal(bundle.slice(0,boundary).trim(),await read('LICENSE'));
  const rest=bundle.slice(boundary+1);
  for(const name of ['contracts','sr-sdk','sr-plugin-sdk']){
    assert.ok(rest.includes('packages/'+name));
    assert.ok(rest.includes(await read('packages/'+name+'/LICENSE')));
  }
  for(const file of ['LICENSING.md','TRADEMARK.md','THIRD-PARTY-NOTICES.md'])assert.ok(rest.includes(await read(file)));
});
