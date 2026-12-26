import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,readdir,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {files,digest} from './inventory.mjs';
import {apache,dependencies} from './notices.mjs';

const json=async path=>JSON.parse(await readFile(path,'utf8'));
// Pin the reviewed SRCL 1.0 and unmodified ASF texts, including package copies.
const srclHash='be2c533a42becc872b835370944a774e2f07eafc12729ae4fd139cd74e3a1993';
const apacheHash='cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30';

async function checkPackages(){
  const dirs=['.'];
  for(const group of ['apps','packages']){
    for(const entry of await readdir(group,{withFileTypes:true})){
      if(entry.isDirectory()&&(await readdir(join(group,entry.name))).includes('package.json'))dirs.push(group+'/'+entry.name);
    }
  }
  for(const dir of apache)assert.ok(dirs.includes(dir),dir+' missing package');
  for(const dir of dirs){
    const pkg=await json(join(dir,'package.json'));
    const standard=apache.includes(dir);
    assert.equal(pkg.license,standard?'Apache-2.0':'SEE LICENSE IN LICENSE',dir+' license');
    const path=join(dir,'LICENSE');
    const text=(await readFile(path,'utf8')).replaceAll('\r\n','\n');
    assert.equal(createHash('sha256').update(text).digest('hex'),standard?apacheHash:srclHash,path);
  }
  for(const path of ['LICENSING.md','TRADEMARK.md','THIRD-PARTY-NOTICES.md',
    'apps/android/app/src/main/assets/NOTICE-node.txt','apps/android/app/src/main/assets/NOTICE-libcxx.txt']){
    assert.ok((await readFile(path,'utf8')).trim(),path);
  }
}

export function inputs(manifest){
  return [...manifest.worlds.map(p=>p.source),...manifest.themes.map(p=>p.source),...manifest.plugins.map(p=>p.directory),
    ...manifest.agents.map(p=>'agents/'+p.file),...manifest.interfaceThemes.map(id=>'interface-themes/'+id),
    ...manifest.preinstalledPlugins.map(p=>'preinstalled/'+p.file)].sort();
}

async function fingerprint(name){
  const dir=join('distribution/sources',name);
  if((await stat(dir)).isFile())return digest(dir);
  const hash=createHash('sha256');
  for(const path of await files(dir))hash.update(path+'\0'+await digest(join(dir,path))+'\n');
  return hash.digest('hex');
}

export function pendingRights(current,rights,sourceFiles=[]){
  const names=Object.keys(current).sort();
  assert.deepEqual(Object.keys(rights).sort(),names,'distribution/rights.json must match active inputs');
  // Source archives can also include material no longer selected for installation.
  const pending=sourceFiles.filter(path=>!names.some(name=>path===name||path.startsWith(name+'/')))
    .map(path=>path+' unreviewed source');
  for(const [name,sha] of Object.entries(current)){
    const {status,evidence,sha256}=rights[name];
    assert.ok(['pending','restricted','cleared'].includes(status)&&typeof evidence==='string'&&evidence.trim(),name+' missing rights evidence');
    if(status!=='cleared'||sha256!==sha)pending.push(name+' '+(status==='cleared'?'changed':status)+' '+sha);
  }
  return pending;
}

export async function checkLicenses({publish=false}={}){
  await checkPackages();
  const current=Object.create(null);
  const sourceFiles=await files('distribution/sources');
  for(const name of inputs(await json('distribution/manifest.json'))){
    assert.ok(sourceFiles.some(path=>path===name||path.startsWith(name+'/')),'Unknown distribution source '+name);
    current[name]=await fingerprint(name);
  }
  const pending=pendingRights(current,await json('distribution/rights.json'),sourceFiles);
  for(const [name,{texts}] of dependencies())if(!texts.length)pending.push(name+' missing license text');
  if(pending.length){
    const message='Public distribution pending review:\n'+pending.join('\n');
    if(publish)throw Error(message);
    console.warn(message);
  }
}

if(import.meta.main)await checkLicenses({publish:process.argv.includes('--publish')});
