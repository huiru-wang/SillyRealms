import {randomUUID} from 'node:crypto';
import {lstatSync,mkdirSync,readdirSync,rmSync} from 'node:fs';
import {join} from 'node:path';

// The application already holds the exclusive data-root lock. Only directories
// created by this module can be leftovers from a previous service instance.
export function directory(root:string){
  const runtime=join(root,'.runtime'),parent=join(runtime,'observation');
  for(const path of [runtime,parent]){
    mkdirSync(path,{recursive:true,mode:0o700});
    if(!lstatSync(path).isDirectory())throw Error('INVALID_TRACE_DIRECTORY');
  }
  for(const item of readdirSync(parent,{withFileTypes:true})){
    if(item.isDirectory()&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(item.name))
      rmSync(join(parent,item.name),{recursive:true,force:true});
  }
  const path=join(parent,randomUUID());
  return {path,create:()=>mkdirSync(path,{mode:0o700}),remove:()=>rmSync(path,{recursive:true,force:true})};
}
