import {it,expect} from 'vitest';
import {createModels,createPresets} from '@sillyrealms/server/testing';
import {fixture,standard,group,textConfig,imageConfig} from './fixtures/model-credentials.js';

it('initializes the project proxy once and preserves custom and cleared addresses',async()=>{
  const {settings,models}=await fixture();
  expect(settings.get().proxyUrl).toBe('http://127.0.0.1:7897');
  expect((await models.create(textConfig)).useProxy).toBe(false);
  for(const proxyUrl of ['http://localhost:8080',null]){
    settings.patch({proxyUrl});
    expect(settings.ensure({defaultAgentId:standard.id}).proxyUrl).toBe(proxyUrl);
  }
});

it('initializes defaults once and protects selected or referenced text configurations',async()=>{
  const {models,settings,refs,vault}=await fixture();
  expect(settings.get()).toMatchObject({defaultAgentId:'narrative',defaultApiModelConfigId:null});
  for(const raw of [{defaultStage:null},{defaultStage:'demo/vn'},{defaultStage:{kind:'platform'}},{defaultAgentId:null},
    {defaultApiModelConfigId:null},{coverMosaicDensity:7},{proxyUrl:'http://u:p@a'},{proxyUrl:'http://test:0/'},{proxyUrl:'https://a/b'}])
    expect(()=>settings.patch(raw as Parameters<typeof settings.patch>[0])).toThrow();
  const media=await models.create(imageConfig);
  expect(settings.get().defaultApiModelConfigId).toBeNull();
  expect(models.existingModelId(null)).toBeNull();
  expect(()=>settings.patch({defaultApiModelConfigId:media.id})).toThrow();
  await expect(models.patch(media.id,{providerId:'groq',modelId:textConfig.modelId})).rejects.toThrow('CREDENTIAL_NOT_CONFIGURED');
  await models.patch(media.id,textConfig);
  const next=await models.create(textConfig);
  expect(settings.get().defaultApiModelConfigId).toBe(media.id);
  expect(models.options().items).toHaveLength(2);
  expect(vault.probes).toBe(0);
  expect(vault.reads).toBe(0);
  expect((await models.list({limit:1})).hasMore).toBe(true);
  expect(vault.probes).toBe(1);
  await expect(models.remove(media.id)).rejects.toThrow('MODEL_IN_USE');
  settings.patch({defaultApiModelConfigId:next.id});
  expect(settings.ensure({defaultAgentId:'narrative'})).toMatchObject({defaultApiModelConfigId:next.id});
  refs.set(media.id,1);
  await expect(models.patch(media.id,imageConfig)).rejects.toThrow('MODEL_IN_USE');
  refs.clear();
  await models.remove(media.id);
  expect(vault.values.size).toBe(1);
});

it('does not persist, return or reuse credentials between providers and roots',async()=>{
  const {db,models,vault,deps,settings}=await fixture();
  const c=await models.create(textConfig);
  expect(settings.get().defaultApiModelConfigId).toBe(c.id);
  const isolated=createModels(db,{...deps,root:deps.root+'/second'});
  expect((await isolated.details(c.id)).credentialStatus).toBe('missing');
  expect(JSON.stringify([c,await models.details(c.id),db.prepare('SELECT * FROM api_model_configs').all()])).not.toContain(textConfig.apiKey);
  await expect(models.create({...textConfig,modelId:'missing'})).rejects.toThrow('MODEL_NOT_FOUND');
  vault.failure=true;
  expect((await models.details(c.id)).credentialStatus).toBe('unavailable');
  await expect(models.create(textConfig)).rejects.toThrow('CREDENTIAL_WRITE_FAILED');
  const broken=createModels(db,{...deps,setDefaultModelIfEmpty(){throw Error('rollback');}});
  vault.failure=false;
  await expect(broken.create(textConfig)).rejects.toThrow('rollback');
  expect(models.options().items).toHaveLength(1);
  const catalog=models.catalog();
  expect(catalog.find(p=>p.providerId==='xiaomi')?.models.some(m=>m.taskTags?.includes('text-to-speech'))).toBe(true);
  expect(catalog.find(p=>p.providerId==='minimax-cn')?.models.find(m=>m.modelId==='MiniMax-H3-Image')?.taskTags)
    .toEqual(['text-to-image','image-text-to-image']);
  expect(catalog.find(p=>p.providerId==='openai')?.models.some(m=>m.taskTags?.includes('image-text-to-text'))).toBe(true);
});

it('edits and restores the same standard row with conditional revisions and references',async()=>{
  const {db,presets:p,refs,catalog}=await fixture();
  const first=p.details('narrative');
  catalog.extensions=()=>[group('demo/p1',['t1']),group('demo/p2',['t3']),group('demo/p3',['t4'],false)];
  const edit={...first.definition,
    instructions:[{id:'second',content:'2',enabled:false},...first.definition.instructions]};
  refs.set('narrative',2);
  expect(()=>p.update('narrative',edit,{expectedRevision:1})).toThrow('REFERENCE_CONFLICT');
  expect(p.update('narrative',edit,{expectedRevision:1,expectedReferenceCount:2}).requiredProviders).toEqual(['demo/p1','demo/p2','demo/p3']);
  const again=createPresets(db,catalog);
  again.ensure();
  expect(again.details('narrative').definition).toEqual(edit);
  expect(()=>p.update('narrative',edit,{expectedRevision:1})).toThrow('REVISION_CONFLICT');
  expect(()=>p.remove('narrative',{expectedRevision:2})).toThrow();
  expect(p.reset('narrative',{expectedRevision:2,expectedReferenceCount:2}).definition).toEqual(standard);
  const copy=p.create(edit);
  expect(copy.definition.id).not.toBe('narrative');
  expect(p.update(copy.definition.id,{...copy.definition,plugins:{'demo/p1':{enabled:false}}},{expectedRevision:1}).requiredProviders).toEqual(['demo/p2','demo/p3']);
  expect(p.update(copy.definition.id,{...copy.definition,plugins:{'demo/p3':{enabled:false}}},{expectedRevision:2}).requiredProviders).toEqual(['demo/p1','demo/p2']);
  expect(()=>p.create({...edit,plugins:{'sr.skills':{enabled:false}}})).toThrow();
  expect(()=>p.create({...edit,instructions:[{id:'x',content:'<% if %>'}]})).toThrow();
  p.remove(copy.definition.id,{expectedRevision:3});
  expect(()=>p.resolve(copy.definition.id)).toThrow();
});

it('paginates stored sources, edits in place and keeps copies across reinstall',async()=>{
  const {presets:p,settings}=await fixture();
  const ids=['a','b','c'].map(k=>'plugin:demo/'+k+'#story');
  for(const id of ids)p.install({...standard,id},id.split('#')[0]!.slice(7));
  const id=ids[2]!;
  expect(p.options({id}).items[0]).toMatchObject({id,source:'demo/c'});
  let page=p.options({limit:1});
  const seen=[];
  for(;;){
    seen.push(...page.items.map(row=>row.id));
    if(!page.nextCursor)break;
    page=p.options({limit:1,cursor:page.nextCursor});
  }
  expect(seen.sort()).toEqual(['narrative',...ids]);
  const current=p.details(id);
  expect(current).toMatchObject({editable:true,source:'demo/c'});
  p.update(id,{...current.definition,name:'edit'},{expectedRevision:1});
  const copy=p.copy(id);
  expect(copy.source).toBe('user');
  settings.patch({defaultAgentId:id});
  expect(()=>p.remove(id,{expectedRevision:2})).toThrow('PRESET_IN_USE');
  p.install({...standard,id},'demo/c');
  expect(p.details(id)).toMatchObject({revision:3,source:'demo/c',definition:{name:'Story'}});
  expect(p.details(copy.definition.id).definition.name).toBe('edit');
  expect(settings.patch({locale:'ja'}).defaultAgentId).toBe(id);
  expect(p.initialId(id)).toBe(id);
  expect(p.extensions().providers[0]?.tools).toHaveLength(1);
});

it('preserves source and rejects old definitions, spoofed source and synthetic providers',async()=>{
  const {presets:p}=await fixture();
  expect(p.details('narrative')).toMatchObject({source:'system',editable:true,restorable:true});
  for(const invalid of [{plugins:{world:{enabled:false}}},{tools:[]},{providers:['sillyrealms/world']},{source:'system'},{providers:[group('sr.skills',[])]}])
    expect(()=>p.create({...standard,...invalid} as typeof standard)).toThrow();
  expect(p.copy('narrative').source).toBe('user');
});

it('normalizes sparse exceptions and preserves unavailable names without freezing future additions',async()=>{
  const {presets,catalog}=await fixture();
  const owner='alice/memory';
  const plugins={[owner]:{enabled:true,variables:true,context:false,disabledTools:['old','delete','old'],disabledSkills:[]},
    'sillyrealms/world':{variables:true},'gone/lost':{disabledSkills:['sort']}};
  const saved=presets.create({...standard,plugins} as unknown as typeof standard);
  const id=saved.definition.id;
  expect(presets.exportDefinition(id).plugins).toEqual({[owner]:{context:false,disabledTools:['delete','old']},'gone/lost':{disabledSkills:['sort']}});
  const current={...group(owner,['search','old','new','delete']),variables:['name']};
  catalog.extensions=()=>[current];
  expect(presets.resolve(id)).toMatchObject({participants:[{id:owner,variables:true,context:false}],
    tools:[{provider:owner,name:'search'},{provider:owner,name:'new'}]});
  const copy=presets.copy(id);
  expect(copy.definition.plugins).toEqual(saved.definition.plugins);
  expect(copy.source).toBe('user');
  expect(presets.exportDefinition(id)).not.toHaveProperty('source');
  expect(presets.details(id).revision).toBe(1);
});
