import assert from 'node:assert/strict';
import {test} from 'vitest';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createModels,fauxAssistantMessage,fauxProvider} from '@earendil-works/pi-ai';
import {openDatabase} from '../../infrastructure/database/connection.ts';
import {bindTransaction} from '../../infrastructure/database/transaction.ts';
import {createServices} from '../../app/services.ts';
import {memoryCredentials} from '../../testing/credentials.ts';
import {EventHub, type SessionEvent} from '../../infrastructure/events/event-hub.ts';
import {createUsecases} from '../../app/usecases.ts';
import {createApp} from '../../app/create-app.ts';

test('bundled plugin initializes in the inn, emits attributed events and survives restart',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'sr-suggest-inn-'));
  const credentials=memoryCredentials();
  const modelApi=fauxProvider(), registry=createModels();
  registry.setProvider(modelApi.provider);
  const id='sillyrealms/action-suggestions';
  function boot() {
    const db=openDatabase(join(dir,'store.sqlite'));
    const services=createServices(db,dir,credentials,undefined,registry);
    const events=new EventHub();
    const usecases=createUsecases({events,services,transaction:bindTransaction(db)});
    const app=createApp({events,services,usecases});
    return {app,services,usecases,events,close:async()=>{await app.shutdown();db.close();}};
  }
  let workspace=boot();
  try {
    await workspace.usecases.initialize();
    const {app,services,events}=workspace;
    const plugin=services.plugins.requireStagePlugin(id);
    assert.equal(plugin.manifest.version,'1.2.5');
    assert.equal(plugin.enabled,true);
    assert.equal(plugin.official,false);
    assert.deepEqual(plugin.manifest.ui?.stage_extensions,[{id:'suggestions',component:'ActionSuggestions',slot:'story.after'}]);
    const model=modelApi.getModel();
    const credentialRef=services.credentials.referenceFor('faux');
    services.models.create({id:'faux',name:'test',modelId:model.id,providerId:model.provider,credentialRef});
    await services.credentials.set(credentialRef,'fixture');
    const {item}=workspace.usecases.createSession({worldId:'sr-world-xiaofanguan',openingId:'morning-service',userCharacterId:'keeper',
      runtimeConfig:{apiModelConfigId:'faux',narrativePresetId:'sr-default-preset'}});
    const before=services.sessions.getHistory(item.id);
    const observed:SessionEvent[]=[];
    events.subscribe(item.id,e=>observed.push(e));
    const {promptTemplate} = JSON.parse(await readFile(join(dir,'plugins',id,'defaults.json'),'utf8'));
    const input = promptTemplate.replace('{{args}}','快速推进剧情');
    const player = workspace.usecases.context.getSessionContext(item.id).state.userName;
    const suggestions = ['请客人进门。','给客人添茶。','应下这趟差事。','次日去码头。'];
    let promptSeen: unknown;
    modelApi.setResponses([ctx => {
      promptSeen = ctx.messages.at(-1)?.content;
      return fauxAssistantMessage(JSON.stringify(suggestions));
    },fauxAssistantMessage('客人走进了饭馆。')]);
    const trace={commandId:'suggest',commandExecutionId:'c77f639a-4f83-45bc-8baf-392119870090'};
    const post=(path:string,body:object)=>app.request('/api/v1/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const response=await post('capabilities/agent',{sessionId:item.id,binding:{kind:'plugin',packageId:id,instance:plugin.instance,
      componentId:'ActionSuggestions'},trace,context:{kind:'session',input},options:{maxOutputTokens:512}});
    const result=await response.json();
    assert.equal(response.status,200,JSON.stringify(result));
    assert.equal(promptSeen,input.replaceAll('<%- user.name %>',player));
    assert.deepEqual(JSON.parse(result.data.text),suggestions);
    assert.deepEqual(services.sessions.getHistory(item.id),before);
    assert.ok(observed.length>=3);
    assert.ok(observed.every(e=>e.event.startsWith(id+'.run.') && (e.data.caller as typeof trace)?.commandExecutionId===trace.commandExecutionId));
    const completed=new Promise<SessionEvent>(resolve=>events.subscribe(item.id,e=>{if(e.event==='run.completed'||e.event==='run.stopped')resolve(e);}));
    assert.equal((await post('sessions/'+item.id+'/narrative/runs',{input:{text:'请客人进门。'}})).status,202);
    const terminal=await completed;
    assert.equal(terminal.event,'run.completed',JSON.stringify(terminal));
    assert.ok(JSON.stringify(services.sessions.getHistory(item.id)).includes('请客人进门。'));
    services.plugins.enable(id,false);
    services.plugins.setValue(id,'promptTemplate','设置 {{args}}');
    await workspace.close();
    workspace=boot();
    await workspace.usecases.initialize();
    assert.ok(!workspace.services.plugins.components().some(p=>p.packageId===id));
    workspace.services.plugins.enable(id,true);
    assert.notEqual(workspace.services.plugins.requireStagePlugin(id).instance,plugin.instance);
    assert.equal(workspace.services.plugins.getValue(id,'promptTemplate'),'设置 {{args}}');
  } finally { await workspace.close(); await rm(dir,{recursive:true,force:true}); }
});
