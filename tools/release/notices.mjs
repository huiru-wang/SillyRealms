import {writeFileSync,existsSync,readFileSync,readdirSync,realpathSync} from 'node:fs';
import {join,resolve,sep} from 'node:path';
import {createRequire} from 'node:module';

const root=resolve(import.meta.dirname,'../..');

export const apache=['packages/contracts','packages/sr-sdk','packages/sr-plugin-sdk'];

// Enumerate installed runtime dependency trees, including distinct versions.
// Tooling and the packaged Electron binary have their own distribution notices.
export function dependencies(){
  const seen=new Set(), records=new Map();
  function visit(path){
    const dir=realpathSync(path);
    if(seen.has(dir))return;
    seen.add(dir);
    const file=join(dir,'package.json');
    const pkg=JSON.parse(readFileSync(file,'utf8'));
    const workspace=['apps','packages'].some(group=>dir.startsWith(join(root,group)+sep)&&!dir.includes(sep+'node_modules'+sep));
    if(!workspace){
      const files=readdirSync(dir,{withFileTypes:true}).filter(entry=>entry.isFile()&&
        /^(licen[sc]e|notice|copying|copyright)([.-].+)?$/i.test(entry.name)).map(entry=>entry.name).sort();
      const texts=files.map(name=>readFileSync(join(dir,name),'utf8').trim()).filter(Boolean);
      if(!texts.length&&pkg.license==='Apache-2.0')texts.push(read('packages/contracts/LICENSE'));
      if(pkg.name.startsWith('@earendil-works/pi-')&&pkg.version==='1.5.0')texts.push(read('tools/release/licenses/pi-1.5.0.txt'));
      const supplement='tools/release/licenses/'+pkg.name+'-'+pkg.version+'.txt';
      if(!texts.length&&existsSync(join(root,supplement)))texts.push(read(supplement));
      if(existsSync(join(dir,'LICENSES')))for(const name of readdirSync(join(dir,'LICENSES')).sort()){
        texts.push(readFileSync(join(dir,'LICENSES',name),'utf8').trim());
      }
      records.set(pkg.name+'@'+pkg.version,{license:pkg.license,texts});
    }
    const req=createRequire(file);
    for(const name of Object.keys({...pkg.dependencies,...pkg.optionalDependencies})){
      if(workspace&&['vite','esbuild','electron','electron-builder'].includes(name))continue;
      const dep=req.resolve.paths(name)?.map(base=>join(base,name)).find(p=>p.startsWith(root+sep)&&existsSync(join(p,'package.json')));
      if(dep)visit(dep);
      else if(!pkg.optionalDependencies?.[name])throw Error('Missing runtime package '+name+' for '+pkg.name);
    }
  }
  for(const dir of ['apps/web','apps/server','apps/desktop','apps/android','packages/sr-plugin-sdk'])visit(join(root,dir));
  return [...records].sort(([a],[b])=>a<b?-1:a>b?1:0);
}

const read=file=>readFileSync(join(root,file),'utf8').replaceAll('\r\n','\n').trim();
export function notices(){
  const blocks=[
    'Apache-2.0 · '+apache.join(', ')+'\n\n'+read('packages/contracts/LICENSE'),
  ];
  for(const name of ['LICENSING.md','TRADEMARK.md','THIRD-PARTY-NOTICES.md']){
    blocks.push(name+'\n\n'+read(name));
  }
  const groups=new Map();
  for(const [name,{license,texts}] of dependencies()){
    const text=texts.join('\n\n')||'许可原文待核实 / License text under review';
    if(!groups.has(text))groups.set(text,[]);
    groups.get(text).push(name+' · '+license);
  }
  for(const [text,names] of groups)blocks.push(names.join('\n')+'\n\n'+text);
  // A page break separates the main license from the supporting notices.
  return read('LICENSE')+'\n\n\f\n'+blocks.join('\n\n----------------------------------------\n\n')+'\n';
}

if(import.meta.main)writeFileSync(join(root,'apps/web/dist/host/assets/licenses.txt'),notices());
