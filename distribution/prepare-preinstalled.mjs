import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fetchSnapshot} from '@sillyrealms/server/preinstall';

const repository=process.argv[2];
if(!repository)throw Error('Expected owner/repository');
const path=join(import.meta.dirname,'manifest.json');
const manifest=JSON.parse(await readFile(path,'utf8'));
const {item,bytes}=await fetchSnapshot(repository);
const entries=manifest.preinstalledPlugins;
const previous=entries.find(p=>p.id===item.id);
if(previous&&previous.repositoryId!==item.repositoryId)throw Error('PLUGIN_ORIGIN_CONFLICT');
if(manifest.plugins.some(p=>p.id===item.id)||entries.some(p=>p.id!==item.id&&p.file===item.file))
  throw Error('PLUGIN_ID_CONFLICT');
if(previous)entries.splice(entries.indexOf(previous),1,item);
else entries.push(item);
const directory=join(import.meta.dirname,'sources','preinstalled');
await mkdir(directory,{recursive:true});
await writeFile(join(directory,item.file),bytes);
await writeFile(path,JSON.stringify(manifest,null,2)+'\n');
console.log(item);
