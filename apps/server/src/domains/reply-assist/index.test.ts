import { load as loadYaml } from 'js-yaml';
import { seedMessage } from '../../testing/run-fixtures.js';
import { promptNode, worldPublication } from '../../testing/fixtures.js';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../../infrastructure/database/connection.js';
import { bindTransaction } from '../../infrastructure/database/transaction.js';
import { EventHub, type SessionEvent } from '../../infrastructure/events/event-hub.js';
import type { ModelClient, ModelInfo } from '../../infrastructure/model/client.js';
import { createServices } from '../../app/services.js';
import { createUsecases } from '../../app/usecases.js';
import { createApp } from '../../app/create-app.js';
import { memoryCredentials } from '../../testing/credentials.js';

const model: ModelInfo = { providerId:'test', modelId:'writer', name:'Writer', api:'test', input:['text'],
  contextWindow:8192, maxTokens:1024, supportsMidConversationSystemMessages:true,
  reasoning:false, thinkingLevelMap:null, thinkingLevels:['off'], promptCache:null };
const makeFixture = async () => {
  const db=openDatabase(':memory:'), events=new EventHub();
  const services=createServices(db, '.', memoryCredentials());
  const stream=vi.fn<ModelClient['stream']>(async function*(){
    yield { type:'request_started' };
    yield { type:'delta', delta:{content:'partial',reasoning_content:'private'} };
    yield { type:'done', finishReason:'stop', usage:null, snapshot:{role:'assistant',content:'new draft',reasoning_content:'private',tool_calls:[]} };
  });
  const usecases=createUsecases({services,events,transaction:bindTransaction(db),modelClient:{
    resolve:()=>model,assertMessageOrder:()=>{},stream,
  }});
  services.presets.ensureBuiltins();
  const presetId=services.presets.defaultReplyAssistId!;
  const credentialRef=services.credentials.referenceFor('model');
  await services.credentials.set(credentialRef,'test-only');
  services.models.create({id:'model',name:'Model',providerId:'test',modelId:'writer',credentialRef});
  services.settings.ensure({ defaultPresetId:'sr-default-preset', defaultApiModelConfigId:null, defaultReplyAssistPresetId:presetId });
  services.worlds.create({id:'world',name:'World',specVersion: '0.5', publication: worldPublication(),characters:[{id:'p',name:'Traveler',user_selectable:true}],
    openings:[{id:'open',name:'Open',content:'Opening'}]});
  for (const id of ['a','b']) services.sessions.create({id,worldId:'world',userCharacterId:'p',runtimeConfig: { narrativePresetId: 'sr-default-preset', apiModelConfigId: 'model' }});
  const seen:SessionEvent[]=[];
  events.subscribe('a',event=>seen.push(event));
  const app=createApp({services,usecases,events});
  const submit=(id='a',draftText='')=>usecases.replyAssist.submit(id,{requestId:randomUUID(),draftText});
  const bind=()=>services.presets.update(presetId,{apiModelConfigId:'model'});
  return {db,services,usecases,events,app,presetId,seen,stream,submit,bind};
};
describe('AI reply assist',()=>{
  let f:Awaited<ReturnType<typeof makeFixture>>;
  beforeEach(async()=>{f=await makeFixture();});
  afterEach(async()=>{await f.app.shutdown();f.db.close();});
  it('prioritizes session conflicts over missing configuration and releases rejected requests without events',async()=>{
    f.services.settings.update({defaultReplyAssistPresetId:null});
    const owner=f.services.cache.acquireRun({sessionId:'a',worldId:'world',runId:'n'});
    const response=await f.app.request('/api/v1/sessions/a/reply-assist',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({requestId:randomUUID(),draftText:'original'})});
    expect(response.status).toBe(409);expect((await response.json()).errorCode).toBe('RUN_ALREADY_ACTIVE');
    f.services.cache.releaseRun(owner);
    await expect(f.submit()).rejects.toThrow('REPLY_ASSIST_NOT_CONFIGURED');
    f.services.settings.update({defaultReplyAssistPresetId:f.presetId});
    await expect(f.submit()).rejects.toThrow('REPLY_ASSIST_MODEL_NOT_CONFIGURED');
    expect(f.seen).toEqual([]);expect(f.stream).not.toHaveBeenCalled();
    expect(()=>f.services.sessions.update('a',{runtimeConfig:{replyAssistGoal:'Explore'}})).not.toThrow();
  });
  it('uses the saved session preset and resumes following the app default when cleared',async()=>{
    const {presets,sessions}=f.services;
    const override=presets.create({...presets.getDefault('reply_assist'),name:'Session preset'});
    presets.update(override.id,{apiModelConfigId:'model'});
    const path='/api/v1/sessions/a';
    const patch=(id:string|null)=>f.app.request(path,{method:'PATCH',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({runtimeConfig:{replyAssistPresetId:id}})});
    expect((await (await patch('sr-default-preset')).json()).errorCode).toBe('PRESET_TYPE_MISMATCH');
    expect((await (await patch(override.id)).json()).data.item.runtimeConfig.replyAssistPresetId).toBe(override.id);
    sessions.update('a',{runtimeConfig:{replyAssistGoal:'Explore'}});
    expect((await (await f.app.request(path)).json()).data.item.runtimeConfig.replyAssistPresetId).toBe(override.id);
    expect(()=>f.usecases.deletePreset(override.id)).toThrow('REFERENCE_CONFLICT');
    await f.submit('a');
    expect(()=>sessions.update('a',{runtimeConfig:{replyAssistPresetId:null}})).toThrow('SESSION_WRITE_LOCKED');
    await expect(f.submit('b')).rejects.toThrow('REPLY_ASSIST_MODEL_NOT_CONFIGURED');
    await vi.waitFor(()=>expect(f.seen.at(-1)?.event).toBe('reply_assist.completed'));
    expect((await (await patch(null)).json()).data.item.runtimeConfig.replyAssistPresetId).toBeNull();
    expect(()=>f.usecases.deletePreset(override.id)).not.toThrow();
    await expect(f.submit('a')).rejects.toThrow('REPLY_ASSIST_MODEL_NOT_CONFIGURED');
    f.bind();
    await f.submit('a');
    await vi.waitFor(()=>expect(f.stream).toHaveBeenCalledTimes(2));
  });
  it('keeps the latest user in history, expands each goal once and emits only text without writing entries',async()=>{
    f.bind();
    const {sessions}=f.services;
    const previous = { lorebook: ['previous'], characters: [] };
    f.db.prepare('UPDATE sessions SET context_activation_json=? WHERE id=?').run(JSON.stringify(previous), 'a');
    const entry=seedMessage(f.services, 'a',{type:'message',role:'user',runId:'n',payload:{message:{role:'user',content:'saved input',timestamp:1}}});
    sessions.update('a',{runtimeConfig:{replyAssistGoal:'find <%- user.name %>'}});sessions.update('b',{runtimeConfig:{replyAssistGoal:'different goal'}});
    await f.submit('a','draft <%- user.name %>');
    await expect(f.submit()).rejects.toThrow('REPLY_ASSIST_ALREADY_ACTIVE');
    expect(()=>f.usecases.narrative.submit({sessionId:'a',input:{text:'no'},expectedTipEntryId:entry.id})).toThrow('REPLY_ASSIST_ALREADY_ACTIVE');
    expect(()=>f.usecases.narrative.regenerate('a')).toThrow('REPLY_ASSIST_ALREADY_ACTIVE');
    expect(()=>sessions.delete('a')).toThrow('SESSION_WRITE_LOCKED');
    expect(()=>sessions.setState('a',{})).toThrow('STATE_WRITE_LOCKED');
    expect(()=>f.services.worlds.setState('world',{})).not.toThrow();
    await f.submit('b');
    await vi.waitFor(()=>expect(f.seen.at(-1)?.event).toBe('reply_assist.completed'));
    await vi.waitFor(()=>expect(f.stream).toHaveBeenCalledTimes(2));
    const messages=f.stream.mock.calls[0]![1];
    expect(messages[0]?.content.split('find <%- user.name %>')).toHaveLength(2);
    expect(messages.slice(1).some(m=>m.content.includes('find <%- user.name %>'))).toBe(false);
    expect(messages.at(-2)).toMatchObject({role:'user',content:'saved input'});
    expect(messages.at(-1)?.content).toContain('draft <%- user.name %>');
    expect(f.stream.mock.calls[1]![1][0]?.content).toContain('different goal');
    expect(f.seen.map(e=>e.event)).toEqual(['reply_assist.delta','reply_assist.completed']);
    expect(f.seen[1]!.data.snapshot).toEqual({content:'new draft'});
    expect(JSON.stringify(f.seen)).not.toContain('private');
    expect(sessions.getHistory('a')).toEqual([entry]);
    expect(sessions.getContextActivation('a').ids).toEqual(previous);
  });
  it('inserts committed history once between custom prompts before the final draft task',async()=>{
    const preset=f.bind()!;
    const nodes=preset.config.nodes;
    const index=nodes.findIndex(node=>node.kind==='context');
    const before={id:'before',name:'Before',kind:'custom',role:'system',enabled:true,prompt:'<% const label = "Before"; %><%- label %>'} as const;
    nodes.splice(index,0,before);
    nodes.splice(index+2,0,{...before,id:'after',prompt:'After <%- label %>'});
    f.services.presets.update(preset.id,{config:preset.config});
    seedMessage(f.services,'a',{type:'message',role:'user',runId:'n',payload:{message:{role:'user',content:'prior',timestamp:1}}});
    await f.submit('a','fresh draft');
    await vi.waitFor(()=>expect(f.stream).toHaveBeenCalledOnce());
    const messages=f.stream.mock.calls[0]![1];
    expect(messages.slice(-4).map(m=>[m.role,m.content])).toEqual([
      ['system','Before'],['user','prior'],['system','After Before'],['user',expect.stringContaining('fresh draft')],
    ]);
    expect(messages.filter(m=>m.content==='prior')).toHaveLength(1);
  });
  it('uses the same state-driven author templates for the selected character, other characters and lore without persisting rendered text',async()=>{
    f.bind();
    const content="<% if (state.run.find(r => r.id === 'affinity').value >= 60) { %>Trusted <%- user.name %>/<%- state.run.find(r => r.id === \"affinity\").value %><% } else { %>Guarded<% } %>";
    f.services.worlds.update('world',{
      characters:[
        {id:'p',name:'Traveler',user_selectable:true,prompt:"<% if (true) { %>Ready <%- user.name %><% } %>"},
        {id:'alice',name:'Alice',prompt: content},
      ],
      lorebook:{entries:[{id:'clue',title:'Notice board',prompt:"<% if (state.run.find(r => r.id === 'affinity').value >= 60) { %>Available\nclue<% } %>"},
        {id:'hours',prompt:'Open until dusk'}]},
      stateDefinition:{ run: [{ id: "affinity", type:'number', value:0, description:'Affinity', min:0, max:100 }] },
    });
    const entry=seedMessage(f.services, 'a',{type:'message',role:'assistant',runId:'opening',
      payload:{message:{role:'assistant',content:'Opening',timestamp:1}}});
    f.services.sessions.setRunState('a',entry.runId,[{id:'affinity',value:70}]);
    const history=f.services.sessions.getHistory('a');
    const draft='<% if (false) { %>unprocessed draft<% } %>';
    await f.submit('a',draft);
    await vi.waitFor(()=>expect(f.seen.at(-1)?.event).toBe('reply_assist.completed'));
    const messages=f.stream.mock.calls[0]![1];
    const rendered=messages.map(message=>message.content).join('\n');
    expect(messages[0]?.content).toContain('The user plays "Traveler" (characterId: p).');
    expect(loadYaml(messages[1]!.content)).toEqual([
      {id:'p', name:'Traveler', prompt:'Ready Traveler'},
      {id:'alice', name:'Alice', prompt:'Trusted Traveler/70'},
    ]);
    expect(messages[2]!.content).toBe('Available clue\nOpen until dusk');
    expect(rendered).not.toContain('Guarded');
    expect(messages.at(-1)?.content).toContain(draft);
    expect(f.services.worlds.require('world').characters[1]).toMatchObject({prompt: content});
    expect(f.services.sessions.getHistory('a')).toEqual(history);
  });

  it('rejects an author condition error before calling the model and releases the reply-assist lock',async()=>{
    f.bind();
    f.services.worlds.update('world',{
      characters:[{id:'p',name:'Traveler',user_selectable:true,
        prompt:"Persona\n<% if (state.run.find(r => r.id === 'missing').value > 0) { %>yes<% } else { %>wrong fallback<% } %>"}],
    });
    await expect(f.submit()).rejects.toThrow('INVALID_NARRATIVE_TEMPLATE: characters[0].prompt (id: "p")');
    expect(f.stream).not.toHaveBeenCalled();
    expect(f.seen).toEqual([]);
    expect(f.services.sessions.getHistory('a')).toEqual([]);
    expect(()=>f.services.sessions.update('a',{runtimeConfig:{replyAssistGoal:'Unlocked'}})).not.toThrow();
  });

  it.each([
    ['characters.find(r => r.id === "p").prompt','characterInfo','characters[0].prompt'],
    ['characters.find(r => r.id === "alice").prompt','characterInfo','characters[1].prompt'],
    ['lorebook.entries.map(e => e.prompt)','worldInfo','lorebook.entries[0].prompt'],
  ] as const)('ignores disabled %s material until a custom node consumes it',async(variable,builtinId,path)=>{
    const preset=f.bind()!;
    const source="Role\n<% if (state.run.find(r => r.id === 'missing').value > 0) { %>unreachable facts<% } %>";
    f.services.worlds.update('world',{
      characters:[
        {id:'p',name:'Traveler',user_selectable:true,prompt:variable==='characters.find(r => r.id === "p").prompt'?source:'Traveler facts'},
        {id:'alice',name:'Alice',prompt:variable==='characters.find(r => r.id === "alice").prompt'?source:'Alice facts'},
      ],
      lorebook:{entries:[{id:'facts',prompt:variable==='lorebook.entries.map(e => e.prompt)'?source:'World facts'}]},
    });
    promptNode(preset.config.nodes, builtinId).enabled=false;
    preset.config.nodes.push({id:'optionalAuthorMaterial',name:'Optional author material',
      kind:'custom',role:'system',enabled:false,prompt:'Custom <%- '+variable+' %>'});
    f.services.presets.update(preset.id,{config:preset.config});

    await f.submit();
    await vi.waitFor(()=>expect(f.seen.at(-1)?.event).toBe('reply_assist.completed'));
    expect(f.stream).toHaveBeenCalledOnce();
    expect(f.stream.mock.calls[0]![1].map(message=>message.content).join('\n')).not.toContain('unreachable facts');
    const previousEvents=[...f.seen];

    promptNode(preset.config.nodes, 'optionalAuthorMaterial').enabled=true;
    f.services.presets.update(preset.id,{config:preset.config});
    await expect(f.submit()).rejects.toThrow('INVALID_NARRATIVE_TEMPLATE: '+path);
    expect(f.stream).toHaveBeenCalledOnce();
    expect(f.seen).toEqual(previousEvents);
    expect(f.services.sessions.getHistory('a')).toEqual([]);
    expect(()=>f.services.sessions.update('a',{runtimeConfig:{replyAssistGoal:'Unlocked'}})).not.toThrow();
  });

  it('uses request identity for stop, releases before terminal, and cancels a blocked credential read at shutdown',async()=>{
    f.bind();
    vi.spyOn(f.services.credentials,'get').mockImplementation(()=>new Promise(()=>{}));
    const first=await f.submit();
    expect(()=>f.usecases.replyAssist.stop('a',randomUUID())).toThrow('REPLY_ASSIST_NOT_FOUND');
    let nextId='';
    f.events.subscribe('a',event=>{if(event.data.requestId===first.requestId) void f.submit().then(result=>{nextId=result.requestId;});});
    f.usecases.replyAssist.stop('a',first.requestId);
    await vi.waitFor(()=>expect(nextId).not.toBe(''));
    await expect(f.submit()).rejects.toThrow('REPLY_ASSIST_ALREADY_ACTIVE');
    expect(()=>f.usecases.replyAssist.stop('a',first.requestId)).toThrow('REPLY_ASSIST_NOT_FOUND');
    await f.app.shutdown();
    expect(f.seen.map(e=>e.data.stop_reason)).toEqual(['cancelled','server_shutdown']);
    expect(()=>f.services.sessions.update('a',{runtimeConfig:{replyAssistGoal:'unlocked'}})).not.toThrow();
  });
  it.each([
    ['length','output_limit_reached'], ['tool_calls','tool_execution_unsupported'],
    ['deferred','output_incomplete'], ['stop','model_output_invalid'],
  ] as const)('reports an unusable %s response without leaking reasoning',async(finishReason,expected)=>{
    f.bind();
    f.stream.mockImplementation(async function*(){
      yield {type:'done',finishReason,usage:null,snapshot:{role:'assistant',content:'',reasoning_content:'hidden',tool_calls:[]}};
    });
    await f.submit();
    await vi.waitFor(()=>expect(f.seen).toHaveLength(1));
    expect(f.seen[0]).toMatchObject({event:'reply_assist.stopped',data:{stop_reason:expected,snapshot:{content:''}}});
    expect(JSON.stringify(f.seen)).not.toContain('hidden');
  });
  it('preserves usable deltas when the provider returns an empty error snapshot',async()=>{
    f.bind();
    f.stream.mockImplementation(async function*(){
      yield {type:'delta',delta:{content:'partial draft'}};
      yield {type:'error',stopReason:'provider_error',usage:null,snapshot:{role:'assistant',content:'',reasoning_content:'',tool_calls:[]}};
    });
    await f.submit();
    await vi.waitFor(()=>expect(f.seen.at(-1)?.event).toBe('reply_assist.stopped'));
    expect(f.seen.at(-1)?.data).toMatchObject({stop_reason:'provider_error',snapshot:{content:'partial draft'}});
  });
  it('validates type and local binding while keeping portable files independent of installed models',()=>{
    const bound=f.bind()!;
    const doc=f.services.presets.toDocument(bound);
    expect(doc.type).toBe('reply_assist');expect(doc).not.toHaveProperty('apiModelConfigId');
    expect(doc.config.contextStrategy.summaryPrompt).toBe('');
    expect(f.services.presets.importDocument(doc)).toMatchObject({type:'reply_assist',apiModelConfigId:null});
    expect(()=>f.services.sessions.update('a',{runtimeConfig:{narrativePresetId:bound.id}})).toThrow('PRESET_TYPE_MISMATCH');
    expect(()=>f.services.settings.update({defaultReplyAssistPresetId:'sr-default-preset'})).toThrow('PRESET_TYPE_MISMATCH');
    expect(()=>f.services.presets.update(bound.id,{type:'narrative'})).toThrow('PRESET_TYPE_MISMATCH');
    expect(()=>f.usecases.deletePreset(bound.id)).toThrow('REFERENCE_CONFLICT');
    expect(()=>f.services.presets.update(bound.id,{apiModelConfigId:'missing'})).toThrow('MODEL_CONFIG_NOT_FOUND');
  });
  it('requires host origin and session access for both routes and matches stop to the accepted request',async()=>{
    f.bind();
    vi.spyOn(f.services.credentials,'get').mockImplementation(()=>new Promise(()=>{}));
    const id=randomUUID(), path='/api/v1/sessions/a/reply-assist', stop=path+'/'+id+'/stop';
    const init={method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestId:id,draftText:'hello'})};
    const denied=createApp({services:f.services,usecases:f.usecases,events:f.events,canAccessSession:()=>false});
    for(const route of [path,stop]){
      expect((await denied.request(route,init)).status).toBe(404);
      expect((await f.app.request(route,{...init,headers:{...init.headers,Origin:'http://127.0.0.1:5177'}})).status).toBe(403);
    }
    const accepted=await f.app.request(path,init);
    expect(accepted.status).toBe(202);expect((await accepted.json()).data).toEqual({accepted:true,sessionId:'a',requestId:id});
    expect((await f.app.request(path+'/'+randomUUID()+'/stop',{method:'POST'})).status).toBe(404);
    expect((await f.app.request(stop,{method:'POST'})).status).toBe(200);
    await vi.waitFor(()=>expect(f.seen.at(-1)?.data.stop_reason).toBe('cancelled'));
  });
  it('uses the remaining model window for assist input after reserving output tokens', async()=>{
    const bound=f.bind()!;
    // A 7k-token draft fits this model's 8192-token window after reserving 512 output tokens.
    await f.submit('a','x'.repeat(21000));
    await vi.waitFor(()=>expect(f.seen.at(-1)?.event).toBe('reply_assist.completed'));
    expect(f.stream.mock.calls[0]![2].maxTokens).toBe(bound.config.contextStrategy.maxOutputTokens);
  });
  it('includes draft length in budget, preserves the last run during trimming',async()=>{
    f.bind();
    for(const [id,text] of [['older','x'.repeat(30000)],['latest','latest visible']])seedMessage(f.services, 'a',{
      type:'message',role:'assistant',runId:id!,payload:{message:{role:'assistant',content:text!,timestamp:1}},
    });
    await expect(f.submit('a','x'.repeat(30000))).rejects.toThrow('CONTEXT_BUDGET_EXCEEDED');
    await f.submit();await vi.waitFor(()=>expect(f.seen.at(-1)?.event).toBe('reply_assist.completed'));
    expect(f.stream.mock.calls[0]![1].some(m=>m.content==='latest visible')).toBe(true);
    expect(f.stream.mock.calls[0]![1].some(m=>m.content.includes('x'.repeat(30000)))).toBe(false);
  });
});
