import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {expect,it,vi} from 'vitest';
import {publishAsset,stageAsset} from './asset-file-write.js';

vi.mock('node:fs/promises',async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return {...fs,rm:vi.fn(fs.rm)};
});

it('propagates staging cleanup errors from the file operation',async () => {
  const root = await mkdtemp(join(tmpdir(),'sr-write-'));
  const error = Object.assign(Error('cleanup'),{code:'EACCES'});
  try {
    vi.mocked(rm).mockRejectedValueOnce(error);
    await expect(stageAsset(root,Uint8Array.of(8),undefined,
      file => publishAsset(file,root,['audio'],() => {}))).rejects.toBe(error);
    expect(await readFile(join(root,'audio'))).toEqual(Buffer.from([8]));
  } finally {
    await rm(root,{recursive:true,force:true});
  }
});
