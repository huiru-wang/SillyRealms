import {mkdtempSync,readFileSync,rmSync,symlinkSync,unlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect,it,vi} from 'vitest';
import {createThemeFiles} from './service.js';

it('seeds a new workspace once, then reads additions, changes and removals from that workspace',()=>{
  const root = mkdtempSync(join(tmpdir(),'sr-interface-themes-'));
  const warnings = vi.spyOn(console,'warn').mockImplementation(()=>{});
  try {
    const file = 'theme.json';
    const source = join(root,'seed.json');
    const basic = JSON.parse(readFileSync(new URL('../../../../web/src/styles/themes/basic/neutral-gray.json',import.meta.url),'utf8'));
    const theme = {...basic,id:'custom'};
    writeFileSync(source,JSON.stringify(theme));
    const seeds = [{file,source}];
    const catalog = createThemeFiles(root,seeds);
    const directory = join(root,'styles','themes');
    expect(catalog.list().items).toEqual([{file,theme}]);
    const updated = {...theme,id:'updated'};
    writeFileSync(join(directory,file),JSON.stringify(updated));
    writeFileSync(join(directory,'extra.json'),JSON.stringify(theme));
    writeFileSync(join(directory,'broken.json'),'{');
    symlinkSync(source,join(directory,'link.json'));
    expect(catalog.list().items).toEqual([{file:'extra.json',theme},{file,theme:updated}]);
    unlinkSync(join(directory,file));
    expect(createThemeFiles(root,seeds).list().items).toEqual([{file:'extra.json',theme}]);
  } finally {
    warnings.mockRestore();
    rmSync(root,{recursive:true,force:true});
  }
});
