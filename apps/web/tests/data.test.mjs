import {test} from 'node:test';
import assert from 'node:assert/strict';
import standardPreset from '../../../data/initial/presets/标准叙事.json' with {type:'json'};
import {fromServer,presetInput,getPresetValidationError,presetsByLastUpdate} from '../src/features/presets/adapter.ts';

const detail=()=>({
 id:'preset',revision:4,type:'narrative',name:'Story',description:'',createdAt:1,updatedAt:1,
 config:{schemaVersion:6,contextStrategy:{strategy:'sliding_window',maxContextTokens:100,maxOutputTokens:20,summaryPrompt:''},modelParameters:{thinkingEnabled:false},
 nodes:['main','characterInfo','worldInfo','messageState','worldResources','context'].map(id=>id==='context'?{id,kind:'context'}:({id,name:id,kind:'system',role:'system',enabled:true,prompt:''}))},
});

test('preset shortcuts follow saved updates with deterministic ties',()=>{
 const story={id:'story',type:'narrative',updatedAt:2};
 const others=[{id:'b',type:'narrative',updatedAt:4},{id:'a',type:'narrative',updatedAt:4}];
 const shortcuts=()=>presetsByLastUpdate([story,...others]).slice(0,2).map(item=>item.id);
 assert.deepEqual(shortcuts(),['a','b']);
 story.updatedAt=5;
 assert.deepEqual(shortcuts(),['story','a']);
 assert.deepEqual(others.map(item=>item.id),['b','a']);
});

test('editing does not fill an unspecified temperature or leak revision into editable content',()=>{
 const draft=fromServer(detail());
 draft.name='Changed';const input=presetInput(draft);
 assert.equal(draft.revision,4);assert.equal(input.name,'Changed');
 assert.equal(Object.hasOwn(input.config,'modelParameters'),false);
 assert.equal(Object.hasOwn(input,'revision'),false);assert.equal(Object.hasOwn(input,'id'),false);
});
test('narrative presets round-trip exactly one immutable context marker between movable custom nodes',()=>{
 for(const file of [standardPreset]){
  const draft=fromServer({...detail(),...file});
  const i=draft.nodes.findIndex(n=>n.kind==='context');
  const marker=draft.nodes[i];
  assert.deepEqual(marker,{id:'context',kind:'context'});
  const before={id:'before',name:'Before',kind:'custom',role:'user',prompt:'before',enabled:true};
  draft.nodes.splice(i,1,before,marker,{...before,id:'after'});
  assert.equal(getPresetValidationError(draft),null);
  assert.deepEqual(presetInput(draft).config.nodes.slice(i,i+3),[before,marker,{...before,id:'after'}]);
  marker.prompt='';
  assert.ok(getPresetValidationError(draft));
  draft.nodes.splice(i+1,1);
  assert.ok(getPresetValidationError(draft));
 }
});
test('draft nodes do not mutate a saved server object',()=>{
 const saved=detail(),draft=fromServer(saved);draft.nodes[0].prompt='Changed';
 assert.equal(saved.config.nodes[0].prompt,'');
});
test('saving model defaults preserves the standard preset nodes',()=>{
 const saved=detail();
 saved.config.nodes=standardPreset.config.nodes;
 const draft=fromServer(saved);
 assert.equal(getPresetValidationError(draft),null);
 assert.deepEqual(presetInput(draft).config.nodes,saved.config.nodes);

});
test('saves a custom user prompt after the context marker',()=>{
 const draft=fromServer(detail());
 draft.nodes.push({id:'facts',name:'Facts',kind:'custom',role:'user',enabled:true,prompt:'<%- yaml(state.run) %>'});
 assert.equal(getPresetValidationError(draft),null);
 assert.deepEqual(presetInput(draft).config.nodes.at(-1),draft.nodes.at(-1));
});
test('summary is required only for rolling summary',()=>{
 const draft=fromServer(detail());assert.equal(getPresetValidationError(draft),null);
 draft.contextStrategy='rolling_summary';assert.equal(getPresetValidationError(draft),'压缩提示词不能为空。');
 draft.summaryPrompt='Summarize';assert.equal(getPresetValidationError(draft),null);
});
