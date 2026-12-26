import {expect,it,vi} from 'vitest';
import {checkUpdates,due,status} from './update.js';

it('expires on the first millisecond of the next day without a timer',()=>{
  expect(due(undefined,123)).toBe(true);
  expect(due(123,122)).toBe(true);
  expect(due(123,123)).toBe(false);
  expect(due(123,86400122)).toBe(false);
  expect(due(123,86400123)).toBe(true);
});
it('projects update eligibility from installed identity, release and current compatibility',()=>{
  const update={version:'1.2.0',specVersion:'0.1',commit:'x',checkedAt:12};
  const github={repository:'org/demo',repositoryId:'12',commit:'y',update};
  expect(status('1.0.0',{github})).toBe('available');
  for(const issue of ['PLUGIN_ID_MISMATCH','GITHUB_PLUGIN_ID_MISMATCH','PLUGIN_ORIGIN_CONFLICT','GITHUB_REDIRECT'])
    expect(status('1.0.0',{github,issue})).toBeUndefined();
  expect(status('1.0.0',{github:{...github,commit:'x'}})).toBe('current');
  for(const version of ['1.2.0','1.2.0+1','2.0.0'])expect(status(version,{github})).toBe('anomaly');
  for(const extra of [{specVersion:8},{minHostVersion:'0.2.0'}])
    expect(status('1.0.0',{github:{...github,update:{...update,...extra}}})).toBe('incompatible');
});

it('checks two repositories concurrently, overlaps metadata, recovers from errors and stops on throttling',async()=>{
  const items=['one','two','three','four'].map(name=>{
    const id='demo/'+name;
    return {id,install:{github:{repository:id,repositoryId:'1',commit:'0'.repeat(40)}}};
  });
  const events:string[]=[],aborted:string[]=[];
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>release=resolve);
  const fetch=vi.spyOn(globalThis,'fetch').mockImplementation(async(request,init)=>{
    const id=String(request).split('/repos/')[1]!;
    events.push(id);
    if(id.startsWith('demo/two'))return new Promise<Response>((_,reject)=>{
      const signal=init!.signal!;
      signal.addEventListener('abort',()=>{aborted.push(id);reject(signal.reason);},{once:true});
    });
    await gate;
    return new Response(null,{status:id.startsWith('demo/one')?503:429});
  });
  try{
    const saved:string[]=[];
    const checking=checkUpdates(items,new AbortController().signal,async({id},result)=>{
      saved.push('issue' in result?id+' '+result.issue:'unexpected success');
    });
    expect(events).toEqual(['demo/one','demo/one/releases/latest','demo/two','demo/two/releases/latest']);
    release();
    await checking;
    expect(events.slice(4)).toEqual(['demo/three','demo/three/releases/latest']);
    expect(saved).toEqual(['demo/one GITHUB_REQUEST_FAILED','demo/three GITHUB_RATE_LIMIT']);
    expect(aborted).toEqual(['demo/two','demo/two/releases/latest']);
    for(const [,init] of fetch.mock.calls){
      expect(init?.redirect).toBe('manual');
      expect(init?.credentials).toBe('omit');
      const headers=new Headers(init?.headers);
      expect(headers.has('authorization')||headers.has('cookie')).toBe(false);
    }
  }finally{release();fetch.mockRestore();}
});
