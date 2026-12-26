import {it,expect} from 'vitest';
import {join} from 'node:path';
import {open,writeFile,readdir} from 'node:fs/promises';
import {createScratch} from './scratch.js';
import {stageAsset} from './staging.js';
import {fileResponse} from './response.js';
it('cleans unfinished batches and cancellation and streams a suffix of a sparse 5 GiB file',async()=>{
  const tmp=await createScratch();
  try{
    const file=join(tmp.root,'large');
    await writeFile(file,'');
    const fd=await open(file,'r+');
    const size=5*1024**3;
    await fd.write('done',size);
    await fd.close();
    const request=new Request('http://localhost/',{headers:{range:'bytes=-4'}});
    const response=await fileResponse(request,file);
    expect(response.headers.get('content-range')).toBe('bytes '+size+'-'+(size+3)+'/'+(size+4));
    expect(await response.text()).toBe('done');
    const cancel=new AbortController();
    const part={name:'first',bytes:Buffer.from('one')};
    await expect(stageAsset(tmp.root,{files:[part,part]},cancel.signal,async()=>true)).rejects.toThrow();
    await expect(stageAsset(tmp.root,part.bytes,cancel.signal,async()=>{
      cancel.abort();cancel.signal.throwIfAborted();return true;
    })).rejects.toThrow();
    expect(await readdir(join(tmp.root,'staging'))).toEqual([]);
  }finally{await tmp.dispose();}
});
