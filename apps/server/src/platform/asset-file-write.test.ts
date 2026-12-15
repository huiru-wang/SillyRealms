import {mkdir,mkdtemp,readdir,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {expect,it,vi} from 'vitest';
import {cleanAbandonedAssetBatches,publishAsset,stageAsset} from './asset-file-write.js';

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

it('publishes only a complete new directory and never overwrites an existing batch', async () => {
  const root = await mkdtemp(join(tmpdir(),'sr-batch-'));
  const batch = {files:[{name:'1.png',bytes:Uint8Array.of(1)}, {name:'2.png',bytes:Uint8Array.of(2)}]};
  const target = join(root,'result');
  const publish = (file:string) => publishAsset(file,root,['result'],()=>{});
  try {
    const duplicate = {files:[batch.files[0]!,batch.files[0]!]};
    await expect(stageAsset(root,duplicate,undefined,publish)).rejects.toMatchObject({code:'EEXIST'});
    await expect(readFile(target)).rejects.toMatchObject({code:'ENOENT'});
    const cancelled = new AbortController();
    await expect(stageAsset(root,batch,cancelled.signal,dir => {
      cancelled.abort();
      return publishAsset(dir,root,['result'],()=>cancelled.signal.throwIfAborted());
    })).rejects.toThrow();
    await expect(readFile(target)).rejects.toMatchObject({code:'ENOENT'});

    const report=vi.spyOn(console,'warn').mockImplementation(()=>{});
    try {
      vi.mocked(rm).mockRejectedValueOnce(Object.assign(Error('cleanup'),{code:'EACCES'}));
      await expect(stageAsset(root,batch,undefined,publish)).resolves.toBe(true);
      expect(report).toHaveBeenCalledOnce();
    } finally { report.mockRestore(); }
    await expect(stageAsset(root,batch,undefined,publish)).rejects.toMatchObject({code:'RESOURCE_CONFLICT'});
    expect(await readFile(join(target,'1.png'))).toEqual(Buffer.from([1]));
    expect(await readFile(join(target,'2.png'))).toEqual(Buffer.from([2]));
  } finally { await rm(root,{recursive:true,force:true}); }
});

it('reclaims only abandoned batch wrappers at startup',async () => {
  const root=await mkdtemp(join(tmpdir(),'sr-clean-batch-'));
  try {
    const staging=join(root,'staging');
    await mkdir(staging);
    const live='asset-batch-'+process.pid+'-ABC123';
    const dead='asset-batch-2147483647-XYZ123';
    for (const name of [live,dead,'world-import-ABC123']) await mkdir(join(staging,name));
    await cleanAbandonedAssetBatches(root);
    expect((await readdir(staging)).sort()).toEqual([live,'world-import-ABC123']);
  } finally { await rm(root,{recursive:true,force:true}); }
});
