import {readdir,readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {relative,join,sep} from 'node:path';
import {buffer} from 'node:stream/consumers';
import {ZipFile} from 'yazl';

export async function demo(){
  const root=fileURLToPath(new URL('demo/',import.meta.url));
  const zip=new ZipFile(),body=buffer(zip.outputStream);
  for(const file of await readdir(root,{recursive:true,withFileTypes:true})){
    if(!file.isFile())continue;
    const path=join(file.parentPath,file.name);
    zip.addBuffer(await readFile(path),relative(root,path).split(sep).join('/').replace(/\.js\.txt$/,'.js'));
  }
  zip.end();
  return body;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
  await writeFile(process.argv[2]??'dist/skill-demo.zip',await demo());
