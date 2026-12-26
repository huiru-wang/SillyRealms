import {createTrace} from '../platform/trace/index.js';
import {traceRoutes} from '../api/routes/traces.js';
import type {Launch,Running} from './index.js';
import {bootstrap} from './bootstrap.js';
import {lifecycle} from './close.js';
import {readDistribution} from './distribution.js';
import {cleanAbandonedAssetBatches} from '../infra/files/staging.js';
import {assets} from '../infra/files/assets.js';
import {createModels} from '../platform/models/index.js';
import {createPresets} from '../platform/presets/index.js';
import {createSettings} from '../platform/settings/index.js';
import {createThreads} from '../platform/threads/index.js';
import {createSessions} from '../platform/sessions/index.js';
import {createSessionRuntime} from '../platform/session-runtime/index.js';
import {createPlugins} from '../platform/plugins/index.js';
import {createPluginRuntime} from '../platform/plugin-runtime/index.js';
import {appearance,languageNames,type ThemeDirectory} from '../platform/appearance/index.js';
import {media} from '../platform/media/index.js';
import {createWorldStore} from '../world/store/index.js';
import {createRunState,createWorldSessions} from '../world/sessions/index.js';
import {createWorldRead} from '../world/read/index.js';
import {createState,stateNotifications} from '../world/state/index.js';
import {createWorldSource,worldOwner,worldBase} from '../world-provider/index.js';
import {app} from '../api/app.js';
import {access} from '../api/access.js';
import {bindings} from '../api/binding.js';
import {subscriptions} from '../api/subscriptions.js';
import {reject} from '../api/response.js';
import {sessionRoutes} from '../api/routes/session-providers.js';
import {agentRoutes} from '../api/routes/agent.js';
import {threadRoutes} from '../api/routes/threads.js';
import {stateRoutes} from '../api/routes/world-state.js';
import {saveRoutes,worldRoutes} from '../api/routes/worlds.js';
import {modelRoutes,presetRoutes,settingsRoutes} from '../api/routes/preferences.js';
import {pluginRoutes} from '../api/routes/plugins.js';
import {appearanceRoutes} from '../api/routes/appearance.js';
import {mediaRoutes} from '../api/routes/media.js';

type Adapters=Pick<Parameters<typeof createModels>[1],'registry'|'mediaFetch'>;
export async function compose(options:Launch,adapters:Adapters={},includeWorld=true):Promise<Running>{
  const {dataRoot:root,distributionRoot,webOrigin,stageOrigin,credentials}=options;
  const {api,build}=app(webOrigin,stageOrigin);
  const {files,manifest,standard,other}=await readDistribution(distributionRoot,root);
  const life=lifecycle();
  try {
    const db=await bootstrap(root);
    life.own(db.close);
    await cleanAbandonedAssetBatches(root);
    const sessions=createSessions(db);
    const threads=createThreads(db);
    threads.host.recover();
    const hub=subscriptions();
    const trace=createTrace(root,hub.trace);
    life.own(trace.close);
    const store=createWorldStore(db);
    const read=createWorldRead(store,root);
    let settings:ReturnType<typeof createSettings>;
    let plugins:ReturnType<typeof createPlugins>;
    const models=createModels(db,{root,vault:credentials,...adapters,readProxyUrl:()=>settings.get().proxyUrl,
      referenced:id=>sessions.usesModel(id)||settings.get().defaultApiModelConfigId===id,
      references:id=>({defaultId:settings.get().defaultApiModelConfigId,sessions:sessions.modelReferences(id)}),
      clearReferences:id=>{settings.clearDefaultModel(id);sessions.clearModel(id);},
      sessionChanged:sessionId=>hub.publish('session.configuration.updated',{sessionId}),
      setDefaultModelIfEmpty:id=>settings.setDefaultModelIfEmpty(id)});
    const runState=createRunState(store,threads,hub.publishProvider);
    const worldOptions={read,runState,languageName:()=>languageNames[settings.get().locale]};
    const world=createWorldSource(worldOptions);
    const presets=createPresets(db,{standard,defaultId:()=>settings.get().defaultAgentId,referenceCount:sessions.countByAgentId,
      extensions:()=>plugins.extensions(),builtin:id=>plugins.builtin(id),displayOrder:(a,b)=>plugins.displayOrder(a,b)});
    settings=createSettings(db,{requireText:models.requireText,requireAvailable:presets.requireAvailable});
    const runtime=createSessionRuntime({displayOrder:(a,b)=>plugins.displayOrder(a,b),uiStatus:(saved,registered)=>plugins.uiStatus(saved,registered),capture:trace.start,sessions,threads,
      publish:hub.publish,publishProvider:hub.publishProvider,resolve:presets.resolve,requireAvailable:presets.requireAvailable,
      requireText:models.requireText,bindText:models.bindText,defaultModel:()=>models.existingModelId(settings.get().defaultApiModelConfigId)});
    const host=createPluginRuntime(runtime,presets.install);
    plugins=createPlugins(db,root,host,{changed:hub.pluginsChanged,preset:presets.impact,
      preinstalled:manifest.preinstalledPlugins.map(item=>({...item,open:()=>files.stream('preinstalled',item.file)})),
      packages:manifest.plugins.map(({id,version,file})=>({id,version,open:()=>files.stream('plugins',file)})),
      native:includeWorld?[{
        version:'1.0.0',order:-1,catalog:{id:world.id,title:world.title,tools:world.tools,skills:[],...worldBase},
        prepare(instance,replacing){
          const source=createWorldSource({...worldOptions,instance,locale:()=>settings.get().locale});
          return runtime.prepareRegistration(source.id,{source},replacing);
        },
      }]:[]});
    life.own(plugins.close);
    presets.ensure(other);
    settings.ensure({defaultAgentId:standard.id});
    life.own(life.finish);
    life.own(runtime.close);
    const {library,saves}=createWorldSessions(store,root,{sessions,threads,defaults:settings.get,
      requireAvailable:presets.requireAvailable,
      existingModelId:models.existingModelId,publish:hub.publish});
    const state=createState(store,stateNotifications(store,hub.deliver));
    const defaults=await Promise.all(manifest.interfaceThemes.map(async id=>({
      manifest:await files.json('interface-themes',id,'manifest.json') as ThemeDirectory['manifest'],
      css:(await files.bytes('interface-themes',id,'theme.css')).toString('utf8'),
    })));
    const styles=appearance(root,defaults);
    for(const t of manifest.themes)await styles.initialize(t.id,async()=>styles.importTheme(t.file,await files.bytes('themes',t.file),t.id));
    await plugins.start();
    for(const w of manifest.worlds)await library.builtin({format:'zip',bytes:await files.stream('worlds',w.file)},w);

    const scope=access(options.canAccessSession);
    const identity=bindings((sid,provider)=>{
      const target=runtime.getSessionRuntime(sid).target;
      const instance=plugins.requireActive(provider);
      if(includeWorld&&provider===world.id)return {...worldOwner(target),instance:instance+':'+world.resourceVersion!(target)};
      return {ownerKind:'plugin',ownerId:provider,instance};
    });
    const resources=assets(root,async(owner,path)=>owner.ownerKind==='world'?library.asset(owner.ownerId,path):plugins.asset(owner.ownerId,path));
    modelRoutes(api,models,scope,saves.worldNames);
    settingsRoutes(api,settings);
    presetRoutes(api,presets);
    saveRoutes(api,scope,saves);
    worldRoutes(api,scope,library,saves.candidates,read.components);
    sessionRoutes(api,scope,runtime,hub,identity);
    stateRoutes(api,scope,state,runState,identity);
    threadRoutes(api,scope,runtime,threads,identity);
    traceRoutes(api,scope,trace,sessions.get);
    agentRoutes(api,scope,runtime,threads,hub,life.track,identity,id=>plugins.identity(id));
    pluginRoutes(api,scope,identity,plugins,life.track);
    appearanceRoutes(api,styles);
    mediaRoutes(api,scope,identity,media(models.operations,resources,hub.publishProvider,life.signal),resources);
    const server=build();
    return {ready:()=>plugins.ready(life.signal),async fetch(request){
      if(life.signal.aborted)return reject(Error('SHUTDOWN'));
      const signal=AbortSignal.any([life.signal,request.signal]);
      return life.track(Promise.resolve(server.fetch(new Request(request,{signal}))));
    },close:life.close};
  }catch(error){await life.close();throw error;}
}
