import test from 'node:test';
import {createRequire} from 'node:module';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {transform} from 'esbuild';
import {chrome,runBrowserFixture} from './browser-fixture.mjs';

test('packaged prompt editor protects substitutions and saves only template edits',{skip:!chrome},async()=>{
  const server=createRequire(new URL('../../server/package.json',import.meta.url));
  const load=path=>server('tsx/cjs/api').require(path,server.resolve('./package.json'));
  const root=await mkdtemp(join(tmpdir(),'sr-settings-'));
  try {
    const zip=await readFile(new URL('../../../data/initial/plugins/action-suggestions-1.2.5.zip',import.meta.url));
    const archive=await load('./src/domains/plugins/archive.ts').stageArchive(root,zip);
    const pkg=load('./src/domains/plugins/package.ts').readPlugin(archive.sourceRoot,archive.id);
    const modules={code:{},errors:{},pluginOwners:{}};
    for (const item of pkg.setting) {
      modules.code[item.id]=(await transform(item.component,{loader:'tsx',jsx:'automatic',format:'cjs'})).code;
      modules.pluginOwners[item.id]=archive.id;
    }
    await runBrowserFixture(fileURLToPath(new URL('./fixtures/action-suggestions-setting.tsx',import.meta.url)),{
      loader:{'.css':'text','.module.css':'local-css'},define:{'import.meta.env':'{}',SETTING:JSON.stringify(modules)},
    },'375,760');
  } finally { await rm(root,{recursive:true,force:true}); }
});
