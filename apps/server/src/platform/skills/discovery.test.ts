import {it,expect} from 'vitest';
import {load} from 'js-yaml';
import {catalog} from './catalog.js';
import {discover,parseMain,type View} from './discovery.js';

const signal=new AbortController().signal;
it('uses only exact first-level entries and preserves BOM, CRLF, optional name and literal YAML values',async()=>{
  const visited:string[]=[];
  const view:View={
    async list(path){
      visited.push(path);
      return (path==='skills'?['.hidden','sample','missing']:path==='skills/sample'?['SKILL.md','scripts','assets']:path.endsWith('/scripts')?['ok.js','.hide.js']:[])
        .map(name=>({name,directory:!name.includes('.')}));
    },
    async *chunks(path){
      visited.push(path);
      yield Buffer.from(path.endsWith('.js')?'throw Error()':'\ufeff---\r\ndescription: "001: # 名字"\r\ndisable-model-invocation: true\r\n---\r\ntext\r\n');
    },
  };
  const [s]=await discover(view,'demo/test','1',signal);
  expect(visited.every(path=>path.startsWith('skills')&&!path.includes('hidden'))).toBe(true);
  expect(s).toMatchObject({name:'sample',disableModelInvocation:true,description:'001: # 名字'});
  expect(s!.entries.map(e=>e.path)).toEqual(['SKILL.md','scripts/ok.js']);
  const [again]=await discover(view,'demo/test','2',signal);
  expect(s!.revision).not.toEqual(again!.revision);
  expect(parseMain('sample','---\ndescription: Demo\n---\nText\n').content).toBe('Text\n');
  for(const name of ['-bad','bad--name','UPPER','a'.repeat(65)])expect(()=>parseMain(name,'---\ndescription: Demo\n---\nText')).toThrow();
  const entries=[{name:'001',description:'Line: "你好"\n# note',location:'/skills/demo/test/001/SKILL.md'}];
  const {read,run}=catalog(entries,[]);
  expect(load(read.description)).toMatchObject({available_skills:entries});
  expect(load(run.description)).toMatchObject({purpose:expect.stringContaining('Run one script')});
});
it('rejects directory conflicts without reading either ambiguous file',async()=>{
  await expect(discover({async list(){return ['vn','VN'].map(name=>({name,directory:true}));},
    async *chunks(){yield Buffer.alloc(0);}},'studio/demo','1',signal)).rejects.toThrow('INVALID_SKILL_PATH');
});
