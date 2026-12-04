import {mkdtempSync,readFileSync,rmSync,symlinkSync,unlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect,it,vi} from 'vitest';
import {createThemeFiles} from './service.js';

it('starts with an empty imported-theme catalog and reflects additions, changes and removals',()=>{
  const root = mkdtempSync(join(tmpdir(),'sr-interface-themes-'));
  const warnings = vi.spyOn(console,'warn').mockImplementation(()=>{});
  try {
    const file = 'theme.json';
    const basic = JSON.parse(readFileSync(new URL('../../../../../scripts/fixtures/legacy-interface-theme.json',import.meta.url),'utf8'));
    const theme = {...basic,id:'custom'};
    const catalog = createThemeFiles(root);
    const directory = join(root,'styles','themes');
    expect(catalog.list().items).toEqual([]);
    writeFileSync(join(directory,file),JSON.stringify(theme));
    expect(catalog.list().items).toEqual([{file,theme}]);
    const updated = {...theme,id:'updated'};
    writeFileSync(join(directory,file),JSON.stringify(updated));
    writeFileSync(join(directory,'extra.json'),JSON.stringify(theme));
    writeFileSync(join(directory,'broken.json'),'{');
    symlinkSync(join(directory,file),join(directory,'link.json'));
    expect(catalog.list().items).toEqual([{file:'extra.json',theme},{file,theme:updated}]);
    unlinkSync(join(directory,file));
    expect(createThemeFiles(root).list().items).toEqual([{file:'extra.json',theme}]);
  } finally {
    warnings.mockRestore();
    rmSync(root,{recursive:true,force:true});
  }
});
