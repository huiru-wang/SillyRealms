import {execFileSync} from 'node:child_process';
import {cp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {load,dump} from 'js-yaml';

const root=fileURLToPath(new URL('../../',import.meta.url));
export async function bundleRuntime({content,entry,target}){
  await rm(content,{force:true,recursive:true});
  const runtime=join(content,'runtime');
  await mkdir(runtime,{recursive:true});
  const lock=load(await readFile(join(root,'pnpm-lock.yaml'),'utf8'));
  const dependencies={};
  const packages=['apps/server','packages/contracts','packages/sr-ui-compiler'];
  for(const pkg of packages)for(const [name,dep] of Object.entries(lock.importers[pkg].dependencies)){
    if(!dep.version.startsWith('link:'))dependencies[name]=dep;
  }
  const metadata={private:true,name:'sr-'+target,dependencies:Object.fromEntries(Object.entries(dependencies).map(([k,v])=>[k,v.specifier]))};
  const write=(file,item)=>writeFile(file,JSON.stringify(item,null,2)+'\n');
  await write(join(runtime,'package.json'),metadata);
  await writeFile(join(runtime,'pnpm-lock.yaml'),dump({...lock,importers:{'.':{dependencies}}},{noRefs:true}));
  execFileSync(process.execPath,[process.env.npm_execpath,'install','--ignore-workspace','--offline','--frozen-lockfile','--prod',
    '--ignore-scripts','--config.node-linker=hoisted'],{cwd:runtime,stdio:'inherit'});
  const modules=join(runtime,'node_modules');
  for(const path of ['.bin','.pnpm','.modules.yaml','.pnpm-workspace-state-v1.json'])await rm(join(modules,path),{recursive:true,force:true});
  for(const pkg of packages){
    const source=join(root,pkg);
    const {name,version,license,type,exports,dependencies}=JSON.parse(await readFile(join(source,'package.json'),'utf8'));
    const dest=join(modules,name);
    delete exports['./testing'];
    await cp(join(source,'dist'),join(dest,'dist'),{recursive:true});
    await cp(join(source,'LICENSE'),join(dest,'LICENSE'));
    await write(join(dest,'package.json'),{name,version,license,type,dependencies,exports:Object.fromEntries(Object.entries(exports).map(([id,e])=>[id,e.default]))});
  }
  await build({bundle:true,platform:'node',target:'node24',format:'esm',entryPoints:[entry],
    external:['@sillyrealms/server','@sillyrealms/contracts/*'],outfile:join(runtime,'service.mjs')});
  await writeFile(join(runtime,'service.cjs'),"import('./service.mjs').catch(error=>{console.error(error);process.exit(1)});\n");
  for(const name of ['host','frame'])await cp(join(root,'apps/web/dist',name),join(content,name),{recursive:true});
  await cp(join(root,'distribution/dist'),join(content,'distribution'),{recursive:true});
}

if(import.meta.main){
  const target=process.argv[2];
  if(!['desktop','android'].includes(target))throw Error('UNKNOWN_TARGET');
  const desktop=target==='desktop';
  const app=join(root,'apps',target);
  await bundleRuntime({content:join(app,desktop?'dist':'build','content'),
    entry:join(app,desktop?'src':'runtime','service.ts'),target});
}
