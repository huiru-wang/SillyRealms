import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {digest,files,inventory} from './inventory.mjs';
import {checkLicenses} from './licensing.mjs';
import {notices} from './notices.mjs';

await checkLicenses();
const bundledNotices=await readFile('apps/web/dist/host/assets/licenses.txt','utf8');
assert.ok(bundledNotices===notices(),'Stale or missing license bundle');
const json=async path=>JSON.parse(await readFile(path,'utf8'));
const {artifacts,packages}=await inventory();
const owns=path=>assert.ok(artifacts[path],path);
const dist='distribution/dist/';
const manifest=await json(dist+'manifest.json');
assert.deepEqual(manifest,await json('distribution/manifest.json'));
const checks=await json(dist+'contents.json');
for(const {file,sha256} of manifest.preinstalledPlugins){
  assert.equal(checks[file].sha256,sha256);
  assert.equal(artifacts[dist+'preinstalled/'+file],sha256);
  assert.equal(await digest(join('distribution/sources/preinstalled',file)),sha256);
}
for(const group of ['worlds','plugins','themes']){
  for(const item of manifest[group]){
    const proof=checks[item.file];
    assert.equal(proof.sha256,artifacts[dist+group+'/'+item.file]);
    const source='distribution/sources/'+(group==='plugins'?item.directory:item.source);
    const expected={};
    for(const path of await files(source))expected[path.replace(/(\.(?:c?js|tsx))\.txt$/,'$1')]=await digest(join(source,path));
    assert.deepEqual(proof.files,expected);
  }
}
for(const id of manifest.interfaceThemes)for(const asset of ['theme.css','manifest.json'])owns(dist+'interface-themes/'+id+'/'+asset);
for(const agent of manifest.agents)assert.equal(await digest('distribution/sources/agents/'+agent.file),artifacts[dist+'agents/'+agent.file]);
for(const file of ['host/index.html','frame/frame.html','frame/esbuild.wasm'])owns('apps/web/dist/'+file);
for(const area of ['script','templates'])owns('apps/server/dist/infra/'+area+'/worker.mjs');
assert.ok(Object.keys(artifacts).some(name=>/message-matcher\.worker-.*\.js$/.test(name)));
for(const name of Object.keys(artifacts)){
  assert.doesNotMatch(name,/\.test\.|\/testing\/|\.map$|\.sqlite/);
  if(!/\.(m?js|html|css)$/.test(name))continue;
  const body=await readFile(name,'utf8');
  assert.ok(!body.includes(resolve('.')),name);
  assert.doesNotMatch(body,/\/Users\/[^/]+\/Workspace\/|\/private\/tmp\/|data\/initial\//);
}
for(const root of process.argv.slice(2)){
  const rows=await files(root);
  const packaged=new Set();
  const modules={'server':'apps/server','contracts':'packages/contracts','ui-compiler':'packages/sr-ui-compiler'};
  assert.ok(rows.includes('runtime/service.cjs')&&rows.includes('runtime/service.mjs'));
  for(const path of rows){
    if(path.startsWith('runtime/node_modules/')&&!path.startsWith('runtime/node_modules/@sillyrealms/'))continue;
    const file=join(root,path);
    assert.doesNotMatch(path,/\.sqlite|\/testing\/|\.test\.|\.map$/);
    if(/\.m?js$/.test(path))assert.ok(!(await readFile(file,'utf8')).includes(resolve('.')),path);
    const built=path.replace(/^runtime\/node_modules\/@sillyrealms\/([^/]+)\/dist\//,(_,pkg)=>modules[pkg]+'/dist/')
      .replace(/^distribution\//,dist).replace(/^(host|frame)\//,'apps/web/dist/$1/');
    if(built!==path){assert.equal(await digest(file),artifacts[built],path);packaged.add(built);}
  }
  for(const name of Object.keys(artifacts)){
    if(name.startsWith('apps/web/dist/')||name.startsWith(dist)||Object.values(modules).some(pkg=>name.startsWith(pkg+'/dist/')))
      assert.ok(packaged.has(name),name);
  }
  for(const [id,source] of Object.entries(modules)){
    const dir=join(root,'runtime/node_modules/@sillyrealms',id);
    assert.equal((await json(join(dir,'package.json'))).license,(await json(join(source,'package.json'))).license,id);
    assert.equal(await digest(join(dir,'LICENSE')),await digest(join(source,'LICENSE')),id+' license');
  }
  const pkg=await json(join(root,'runtime/node_modules/@sillyrealms/server/package.json'));
  assert.equal(pkg.exports['./testing'],undefined);
  console.log(root,rows.length,'files');
}
console.log('Verified',Object.keys(artifacts).length,'artifacts and',packages.length,'locked package entries.');
