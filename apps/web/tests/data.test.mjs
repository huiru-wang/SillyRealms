import {test} from 'node:test';
import assert from 'node:assert/strict';
import assistPreset from '../../../data/initial/presets/标准帮答.json' with {type:'json'};
import standardPreset from '../../../data/initial/presets/标准叙事.json' with {type:'json'};
import {fromServer,presetInput,getPresetValidationError,presetsByLastUpdate} from '../src/features/presets/adapter.ts';

const detail=()=>({
 id:'preset',revision:4,type:'narrative',name:'Story',description:'',createdAt:1,updatedAt:1,
 config:{schemaVersion:5,contextStrategy:{strategy:'sliding_window',maxContextTokens:100,maxOutputTokens:20,summaryPrompt:''},modelParameters:{thinkingEnabled:false},
 nodes:['main','characterInfo','worldInfo','worldState','context','userInput'].map(id=>id==='context'?{id,kind:'context'}:({id,name:id,kind:'system',role:id==='userInput'?'user':'system',enabled:true,prompt:''}))},
});

test('preset shortcuts follow saved updates across both catalogs, including two of the same type',()=>{
 const story={id:'story',type:'narrative',updatedAt:2};
 const assists=[{id:'b',type:'reply_assist',updatedAt:4},{id:'a',type:'reply_assist',updatedAt:4}];
 const shortcuts=()=>presetsByLastUpdate([story],assists).slice(0,2).map(item=>item.id);
 assert.deepEqual(shortcuts(),['a','b']);
 story.updatedAt=5;
 assert.deepEqual(shortcuts(),['story','a']);
 assert.deepEqual(assists.map(item=>item.id),['b','a']);
});

test('editing does not fill an unspecified temperature or leak revision into editable content',()=>{
 const draft=fromServer(detail());
 draft.name='Changed';const input=presetInput(draft);
 assert.equal(draft.revision,4);assert.equal(input.name,'Changed');
 assert.equal(Object.hasOwn(input.config.modelParameters,'temperature'),false);
 assert.equal(Object.hasOwn(input,'revision'),false);assert.equal(Object.hasOwn(input,'id'),false);
});
test('reply assist edits and exports only the output budget',()=>{
 const draft=fromServer({...detail(),...assistPreset});
 assert.equal(Object.hasOwn(draft,'maxContextTokens'),false);
 assert.equal(getPresetValidationError(draft),null);
 draft.maxOutputTokens=768;
 assert.deepEqual(presetInput(draft).config.contextStrategy,{...assistPreset.config.contextStrategy,maxOutputTokens:768});
 draft.maxOutputTokens=0;
 assert.ok(getPresetValidationError(draft));
});
test('both preset types round-trip exactly one immutable context marker between movable custom nodes',()=>{
 for(const file of [standardPreset,assistPreset]){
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
test('thinking depth round-trips all standard choices and stays optional for existing presets',()=>{
 const legacy=fromServer(detail());
 assert.equal(Object.hasOwn(presetInput(legacy).config.modelParameters,'thinkingLevel'),false);
 for(const level of ['minimal','low','medium','high','xhigh','max']){
  const saved=detail();saved.config.modelParameters={thinkingEnabled:true,thinkingLevel:level};
  const draft=fromServer(saved);
  assert.equal(getPresetValidationError(draft),null);
  assert.equal(presetInput(draft).config.modelParameters.thinkingLevel,level);
  draft.thinkingEnabled=false;
  assert.deepEqual(presetInput(draft).config.modelParameters,{thinkingEnabled:false,thinkingLevel:level});
 }
 legacy.thinkingLevel='ultra';
 assert.equal(getPresetValidationError(legacy),'请选择有效的思考深度。');
});
test('draft nodes do not mutate a saved server object',()=>{
 const saved=detail(),draft=fromServer(saved);draft.nodes[0].prompt='Changed';
 assert.equal(saved.config.nodes[0].prompt,'');
});
test('saving model defaults preserves the standard preset nodes including optional character sprites',()=>{
 const saved=detail();
 saved.config.nodes=standardPreset.config.nodes;
 const draft=fromServer(saved);
 draft.temperature=undefined;
 assert.equal(getPresetValidationError(draft),null);
 assert.deepEqual(presetInput(draft).config.nodes,saved.config.nodes);

 const sprite=draft.nodes.find(node=>node.id==='characterSprite');
 assert.ok(sprite);
 draft.nodes.splice(draft.nodes.indexOf(sprite),1);
 draft.nodes.splice(1,0,sprite);
 assert.equal(getPresetValidationError(draft),null);
 assert.equal(presetInput(draft).config.nodes[1].id,'characterSprite');
 sprite.enabled=false;
 assert.equal(getPresetValidationError(draft),null);
 sprite.role='assistant';
 assert.ok(getPresetValidationError(draft));
 draft.nodes=draft.nodes.filter(node=>node.id!=='characterSprite');
 assert.equal(getPresetValidationError(draft),null);
 assert.equal(presetInput(draft).config.nodes.some(node=>node.id==='characterSprite'),false);
});
test('the state facts are fixed while state updates can be edited, disabled or omitted',()=>{
 const saved=detail();
 saved.config.nodes=standardPreset.config.nodes;
 const draft=fromServer(saved);
 const facts=draft.nodes.find(n=>n.id==='worldState');
 const update=draft.nodes.find(n=>n.id==='stateUpdate');
 assert.equal(update.enabled,true);
 update.enabled=false;
 update.prompt='Update existing message paths only.';
 assert.equal(getPresetValidationError(draft),null);
 assert.deepEqual(presetInput(draft).config.nodes.find(n=>n.id==='stateUpdate'),update);
 draft.nodes=draft.nodes.filter(n=>n!==update);
 assert.equal(getPresetValidationError(draft),null);
 assert.deepEqual(presetInput(draft).config.nodes.find(n=>n.id==='worldState'),facts);
 facts.enabled=false;
 assert.ok(getPresetValidationError(draft));
});
test('summary is required only for rolling summary and zero temperature is retained',()=>{
 const draft=fromServer(detail());assert.equal(getPresetValidationError(draft),null);
 draft.temperature=0;assert.equal(presetInput(draft).config.modelParameters.temperature,0);
 draft.contextStrategy='rolling_summary';assert.equal(getPresetValidationError(draft),'压缩提示词不能为空。');
 draft.summaryPrompt='Summarize';assert.equal(getPresetValidationError(draft),null);
});

test('range edits preserve exact values, explicit zero and missing fields through save and copy', () => {
 const draft = fromServer(detail());
 Object.assign(draft, { temperature: '0.735', topP: '1', frequencyPenalty: '-2', presencePenalty: 0 });
 assert.equal(getPresetValidationError(draft), null);
 assert.deepEqual(presetInput(draft).config.modelParameters, {
   thinkingEnabled: false, temperature: 0.735, topP: 1, frequencyPenalty: -2, presencePenalty: 0,
 });
 for (const incomplete of ['', '-', '3', '0x1', 'Infinity']) {
   draft.frequencyPenalty = incomplete;
   assert.match(getPresetValidationError(draft), /频率惩罚/);
   assert.throws(() => presetInput(draft));
 }
 draft.frequencyPenalty = undefined;
 assert.equal(getPresetValidationError(draft), null);
 assert.equal(Object.hasOwn(presetInput(draft).config.modelParameters, 'frequencyPenalty'), false);
});
