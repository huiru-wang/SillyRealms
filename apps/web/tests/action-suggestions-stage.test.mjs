import test from 'node:test';
import {readFile, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {transform} from 'esbuild';
import {runBrowserFixture,chrome} from './browser-fixture.mjs';
import {readInnFixture} from './fixtures/inn-package.mjs';

const server = createRequire(new URL('../../server/package.json',import.meta.url));
const load = path => server('tsx/cjs/api').require(path,server.resolve('./package.json'));
test('installed suggestions declare their command in the inn stage and support editing, filling and sending', {skip:!chrome}, async () => {
  const dir = await mkdtemp(join(tmpdir(),'sr-suggestions-frame-'));
  try {
    const zip = await readFile(new URL('../../../data/initial/plugins/action-suggestions-1.2.5.zip',import.meta.url));
    const archive = await load('./src/domains/plugins/archive.ts').stageArchive(dir,zip);
    const pkg = load('./src/domains/plugins/package.ts').readPlugin(archive.sourceRoot,archive.id);
    async function modules(items) {
      const code={}, pluginOwners={};
      for (const item of items) {
        const key = archive.id+'/'+item.id;
        code[key]=(await transform(item.component,{loader:'tsx',format:'cjs',jsx:'automatic'})).code;
        pluginOwners[key]=archive.id;
      }
      return {code,pluginOwners,errors:{},instances:{[archive.id]:'test-install'},
        extensions:pkg.manifest.ui.stage_extensions.map(e=>({...e,owner:archive.id,module:archive.id+'/'+e.component}))};
    }
    const {world}=await readInnFixture();
    await runBrowserFixture(fileURLToPath(new URL('./fixtures/action-suggestions-stage.tsx',import.meta.url)),{
      nodePaths:[fileURLToPath(new URL('../node_modules',import.meta.url))],
      loader:{'.css':'text','.module.css':'local-css'}, define:{'import.meta.env':'{}',
        PLUGIN:JSON.stringify(await modules(pkg.components)),
        INN:JSON.stringify({id:world.id,name:world.name,characters:world.characters,resources:world.resources})},
    },'390,780');
  } finally { await rm(dir,{recursive:true,force:true}); }
});
