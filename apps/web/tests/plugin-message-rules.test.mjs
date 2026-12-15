import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import {build, transform} from 'esbuild';
import {chrome, runBrowserFixture} from './browser-fixture.mjs';
import {matchMessage} from '../../../packages/sr-sdk/src/message-matching.ts';

const file=path=>fileURLToPath(new URL(path,import.meta.url));
test('streaming rules match open and closed messages separately',()=>{
  const rule={id:'vn',roles:['assistant'],flags:'u',replacement:{type:'component',component:'Dialogue'}};
  const open={...rule,pattern:'^VN1\\r?\\n[\\s\\S]*$'};
  const closed={...rule,pattern:'^VN1\\r?\\n[\\s\\S]*\\r?\\nENDVN$'};
  for (const nl of ['\n','\r\n']) {
    for (const text of ['VN1'+nl,'VN1'+nl+'hel','VN1'+nl+'hello'+nl+'END']) {
      assert.equal(matchMessage(text,'assistant',[open])[0].match,text);
      assert.deepEqual(matchMessage(text,'assistant',[closed]),[]);
    }
    const complete=['VN1','hello','ENDVN'].join(nl);
    assert.equal(matchMessage(complete,'assistant',[closed])[0].match,complete);
    assert.deepEqual(matchMessage(complete,'user',[open]),[]);
  }
});

test('stage resolves overlapping rules by source, hot swaps rule-only packages and keeps drafts',{skip:!chrome},async()=>{
  const worker=await build({entryPoints:[file('../src/message-matcher.worker.ts')],bundle:true,write:false});
  // Chrome's virtual clock outruns background threads. Route the real worker through microtasks.
  const sources=['first','second','reloaded'].map(label=>`import {useSRSession} from '@sillyrealms/sdk';
    export default function Mark({match}){
      const {runtimeConfig}=useSRSession();
      return <b data-revision={runtimeConfig?.narrativePreset.revision}>`+label+`-{match}</b>
    }`);
  const code={};
  for(const source of sources) code[source]=(await transform(source,{loader:'tsx',format:'cjs'})).code;
  await runBrowserFixture(file('./fixtures/plugin-message-rules.tsx'),{
    nodePaths:[file('../node_modules')], loader:{'.css':'text','.module.css':'local-css'},
    define:{'import.meta.env':'{}',SOURCES:JSON.stringify(sources),COMPILED:JSON.stringify(code)},
    plugins:[{name:'fixture',setup(builder){
      builder.onLoad({filter:/message-matcher\.ts$/},async({path})=>{
        const src=await readFile(path,'utf8');
        const workerClass=`class Worker {
          constructor(){
            const self={postMessage:data=>{
              const response=structuredClone(data);
              queueMicrotask(()=>this.onmessage?.({data:response}));
            }};
            this.postMessage=data=>queueMicrotask(()=>self.onmessage({data:structuredClone(data)}));
            `+worker.outputFiles[0].text+`
          }
          terminate(){this.onmessage=null;}
        }`;
        return {loader:'ts',contents:workerClass+src.replace("new URL('./message-matcher.worker.ts',import.meta.url)",'undefined')};
      });
      builder.onLoad({filter:/sr-ui-compiler\/src\/index\.ts$/},()=>({
        contents:`import {compileGraph} from './modules';
          export function compileComponents(sources,world,entries){
            return compileGraph(sources,entries,world,async source=>COMPILED[source]);
          }`
      }));
    }}],
  });
});
