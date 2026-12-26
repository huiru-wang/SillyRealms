import {test} from 'node:test';
import {cp,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {demo} from '../fixtures/extensions/skill-demo.mjs';

for(const [target,source] of [['Android','apps/android/build/content'],['desktop','apps/desktop/dist/content']]){
  test(target+' bundled service runs an offline skill and reopens the same workspace',{timeout:90000},async t=>{
    const temp=await mkdtemp(join(tmpdir(),'sr-skills-'));
    t.after(()=>rm(temp,{recursive:true,force:true}));
    for(const dir of ['runtime','distribution'])await cp(join(source,dir),join(temp,dir),{recursive:true});
    const cwd=join(temp,'runtime');
    await cp('tests/native/skill-probe.mjs',join(cwd,'skill-probe.mjs'));
    await writeFile(join(cwd,'demo.zip'),await demo());
    const {stdout}=await promisify(execFile)(process.execPath,['skill-probe.mjs'],{cwd,env:{PATH:'',HOME:temp},timeout:60000});
    t.diagnostic(stdout);
  });
}
