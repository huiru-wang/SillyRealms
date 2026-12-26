import {preinstalledPlugin,verifySnapshot} from '@sillyrealms/server/preinstall';
import {readFile,readdir,mkdir,writeFile,cp,rm} from 'node:fs/promises';
import {join,relative,sep} from 'node:path';
import {createHash} from 'node:crypto';
import {ZipFile} from 'yazl';
import {buffer} from 'node:stream/consumers';
const dir=import.meta.dirname,source=join(dir,'sources'),dist=join(dir,'dist');
const read=async file=>JSON.parse(await readFile(file,'utf8'));
const manifest=await read(join(dir,'manifest.json'));
const digest=data=>createHash('sha256').update(data).digest('hex');
const output={};
await rm(dist,{recursive:true,force:true});
for(const type of ['agents','worlds','plugins','preinstalled','themes','interface-themes'])await mkdir(join(dist,type),{recursive:true});
const ids=new Set(['sillyrealms/world',...manifest.plugins.map(p=>p.id)]);
for(const entry of manifest.preinstalledPlugins){
  const item=preinstalledPlugin.parse(entry);
  if(ids.has(item.id)||Object.hasOwn(output,item.file))throw Error('Conflicting preinstallation '+item.id);
  ids.add(item.id);
  const bytes=await readFile(join(source,'preinstalled',item.file));
  await verifySnapshot(item,bytes);
  await writeFile(join(dist,'preinstalled',item.file),bytes);
  output[item.file]={sha256:item.sha256};
}
for(const {file,id} of manifest.agents){
  const path=join(source,'agents',file),agent=await read(path);
  if(id!==agent.id)throw Error('Preset ID mismatch');
  await cp(path,join(dist,'agents',file));
}
for(const id of manifest.interfaceThemes)await cp(join(source,'interface-themes',id),join(dist,'interface-themes',id),{recursive:true});
for(const type of ['worlds','plugins','themes'])for(const item of manifest[type]){
  if(Object.hasOwn(output,item.file))throw Error('Duplicate archive '+item.file);
  const root=join(source,type==='plugins'?item.directory:item.source);
  const info=await read(join(root,type==='worlds'?'world.json':'manifest.json'));
  const [id,version]=type==='worlds'?[info.data.id,info.data.publication.release.version]:[info.id,info.version];
  if(id!==item.id||item.version&&version!==item.version)throw Error('Package mismatch '+id+' '+version);
  const zip=new ZipFile(),body=buffer(zip.outputStream);
  const names=(await readdir(root,{recursive:true,withFileTypes:true})).filter(f=>f.isFile()).map(f=>join(f.parentPath,f.name)).sort();
  const files={};
  for(const file of names){
    const name=relative(root,file).split(sep).join('/').replace(/(\.(?:c?js|tsx))\.txt$/,'$1');
    if(Object.hasOwn(files,name))throw Error('Duplicate file '+name);
    const data=await readFile(file);
    zip.addBuffer(data,name,{mtime:new Date(2000,0,1),mode:0o100644,forceDosTimestamp:true});
    files[name]=digest(data);
  }
  zip.end();
  const bytes=await body;
  await writeFile(join(dist,type,item.file),bytes);
  output[item.file]={sha256:digest(bytes),files};
}
await writeFile(join(dist,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
await writeFile(join(dist,'contents.json'),JSON.stringify(output,null,2)+'\n');
