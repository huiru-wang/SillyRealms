import {randomUUID} from 'node:crypto';
import type {CatalogInfo,CatalogEntry,PresetImpact} from '../presets/index.js';
import type {PluginDataAPI,PluginSource} from '@sillyrealms/contracts/plugin';
import type {Storage} from '../../infra/sqlite/connection.js';
import {preparePackage,type Package} from './files.js';
import {location,stagePackage,cleanCandidates,withdraw} from './archive.js';
import {checkUpdates,status,type Install} from './update.js';
import {installations,type Stage} from './installation.js';
import {stagePreinstall,type Preinstallation} from './preinstall.js';
import {matchesRepository,origin,type Origin} from './github.js';
import {pluginId} from './manifest.js';
import {installed} from './store.js';
import {privateData,hasPrivateData,clearPrivateData} from './data.js';
export {preinstalledPlugin} from './preinstall.js';
export {schema} from './store.js';
export {parseManifest} from './manifest.js';
export type {Package} from './files.js';

type Row={id:string;version:string;source:PluginSource;enabled:boolean;install:Install & {revision:string}};
const priority:Record<PluginSource,number>={builtin:0,github:1,local:2};
type Builtin={version:string;order?:number;catalog:CatalogInfo;prepare(instance:string,replacing:boolean):()=>()=>Promise<void>};
type Loaded=Row & {builtin?:Builtin;bundle?:Package;instanceId?:string;failure?:string};
type Preset=NonNullable<Package['preset']>;
export interface Host {
  inUse(id:string):boolean;
  inspect(bundle:Package,signal:AbortSignal):Promise<void>;
  prepareAttachment(bundle:Package,data:PluginDataAPI,instance:string):(()=>()=>Promise<void>)|undefined;
  installPreset(preset:Preset,source:string,expected?:PresetImpact):void;
}
type Archive=Parameters<typeof stagePackage>[1];
type Release={id:string;version:string;open:()=>Promise<Archive>};
type Registration={native?:Builtin[];packages?:Release[];preinstalled?:Preinstallation[];changed?:()=>void;preset?:(id:string,owner:string)=>PresetImpact};
type InstallOrigin={source:'builtin';release:Release}|{source:'github';github:Origin}|{source:'local'};
function external(github?:Origin):InstallOrigin{return github?{source:'github',github}:{source:'local'};}
type ImportOptions={github?:Origin;signal?:AbortSignal};
export function createPlugins(db:Storage,root:string,host:Host,{native:builtins=[],packages=[],preinstalled=[],changed,preset}:Registration={}) {
  const native=new Map(builtins.map(b=>[pluginId.parse(b.catalog.id),b]));
  const releases=new Map(packages.map(p=>[pluginId.parse(p.id),p]));
  if(native.size!==builtins.length||releases.size!==packages.length||packages.some(p=>native.has(p.id)))throw Error('PLUGIN_ID_CONFLICT');
  if(new Set(preinstalled.map(p=>p.id)).size!==preinstalled.length||preinstalled.some(p=>builtin(p.id)))throw Error('PLUGIN_ID_CONFLICT');
  let catalog:CatalogEntry[]|undefined;
  function builtin(id:string){return native.has(id)||releases.has(id);}
  function protect(id:string){
    if(builtin(id))throw Error('BUILTIN_PLUGIN_PROTECTED');
  }
  function displayOrder(a:string,b:string){
    const rank=(id:string)=>priority[items.get(id)?.source??'local'];
    return rank(a)-rank(b)||(native.get(a)?.order??0)-(native.get(b)?.order??0)||(a<b?-1:a>b?1:0);
  }
  const readers=new Map<Package,Promise<void>>();
  const records=installed(db),items=new Map<string,Loaded>(),revoke=new Map<string,()=>Promise<void>>();
  const timers=new Map<string,Promise<void>>();
  const closing=new AbortController();
  const candidates=installations(root,{current:id=>items.get(id),extension,protect,preset,
    retained:id=>hasPrivateData(db,id),inUse:host.inUse},closing.signal);
  type Notice={count:number;id?:string};
  const listeners=new Set<(event:Notice)=>void>();
  const updates=new Set<string>();
  function observe(fn:(event:Notice)=>void){
    listeners.add(fn);
    fn({count:updates.size});
    return ()=>listeners.delete(fn);
  }
  function notify(id:string){
    const item=items.get(id);
    if(item&&status(item.version,item.install)==='available')updates.add(id);
    else updates.delete(id);
    for(const send of listeners){
      try{send({count:updates.size,id});}catch{listeners.delete(send);}
    }
  }
  const pendingChecks=new Map<string,AbortController>();
  let checking:Promise<void>|undefined;
  function ready(shutdown?:AbortSignal){
    if(checking||closing.signal.aborted||shutdown?.aborted)return;
    const signal=shutdown?AbortSignal.any([closing.signal,shutdown]):closing.signal;
    const targets=[...items.values()].filter(row=>row.install.github).map(({id,install})=>{
      const controller=new AbortController();
      pendingChecks.set(id,controller);
      return {id,install,removed:controller.signal};
    });
    checking=checkUpdates(targets,signal,(target,result)=>serial(target.id,async()=>{
      signal.throwIfAborted();
      const row=items.get(target.id);
      if(!row||row.install!==target.install||!row.install.github)return;
      if('update' in result){
        records.cache(row.id,result.update);
        row.install.github.update=result.update;
        row.install.verified=result.verified;
        delete row.install.issue;
      }else row.install.issue=result.issue;
      notify(row.id);
    })).catch(()=>{if(!signal.aborted)console.error({code:'PLUGIN_UPDATE_FAILED'});})
      .finally(()=>pendingChecks.clear());
  }
  function announceChange(){
    try{changed?.();}catch{console.error({code:'PLUGIN_NOTIFICATION_FAILED'});}
  }
  let started=false;
  const disposed=new Set<Promise<void>>();
  function track(pending:Promise<void>){
    disposed.add(pending);
    void pending.then(()=>disposed.delete(pending),()=>{disposed.delete(pending);console.error({code:'PLUGIN_CLEANUP_FAILED'});});
  }
  function retire(id:string){
    const fn=revoke.get(id);
    if(fn){
      revoke.delete(id);
      const pending=fn();
      track(pending);
      const pkg=items.get(id)?.bundle;
      if(pkg){
        readers.set(pkg,pending);
        void pending.then(()=>readers.delete(pkg),()=>readers.delete(pkg));
      }
    }
  }
  async function serial<T>(id:string,task:()=>Promise<T>){
    const prior=timers.get(id)??Promise.resolve();
    const work=prior.then(()=>{closing.signal.throwIfAborted();return task();});
    const done=work.then(()=>{},()=>{});
    timers.set(id,done);
    try{return await work;}finally{if(timers.get(id)===done)timers.delete(id);}
  }
  function requireItem(id:string){
    const item=items.get(id);
    if(!item)throw Error('PLUGIN_NOT_FOUND');
    return item;
  }
  function requireActive(id:string,instanceId?:string){
    const item=requireItem(id);
    if(!item.instanceId||instanceId!==undefined&&instanceId!==item.instanceId)throw Error('PLUGIN_INACTIVE');
    return item.instanceId;
  }
  async function available(id:string,version:string){
    const bundle=await preparePackage(location(root,id,version),closing.signal);
    if(bundle.manifest.id!==id||bundle.manifest.version!==version)throw Error('PLUGIN_ID_MISMATCH');
    return bundle;
  }
  function commit(row:Row,bundle:Package|undefined,write:boolean,installing=false,expected?:PresetImpact) {
    closing.signal.throwIfAborted();
    const builtin=native.get(row.id);
    const item:Loaded={...row,...builtin?{builtin}:bundle?{bundle}:{
      failure:row.source==='github'&&!row.install.github?'GITHUB_PLUGIN_ID_MISMATCH':'PLUGIN_LOAD_FAILED',
    }};
    if(row.enabled&&(bundle||builtin))item.instanceId=randomUUID();
    const attach=!item.instanceId?undefined:builtin?builtin.prepare(item.instanceId,revoke.has(row.id)):
      bundle&&host.prepareAttachment(bundle,privateData(db,row.id),item.instanceId);
    if(write)db.transaction(()=>{
      if(installing||builtin)records.put(row.id,row.version,row.source,row.enabled,row.install.github);
      else records.enable(row.id,row.enabled);
      if(installing&&bundle?.preset)host.installPreset(bundle.preset,row.id,expected);
    });
    retire(row.id);
    items.set(row.id,item);
    if(attach)revoke.set(row.id,attach());
    catalog=undefined;
    notify(item.id);
    if(started)announceChange();
  }
  async function load(row:Row,write=false){
    try {
      if(native.has(row.id))return commit(row,undefined,write);
      if(row.source==='github'&&!row.install.github)throw Error('GITHUB_PLUGIN_ID_MISMATCH');
      const pkg=await available(row.id,row.version);
      if(row.enabled)await host.inspect(pkg,closing.signal);
      commit(row,pkg,write);
    }catch(error){
      if(write)throw error;
      commit(row,undefined,false);
    }
  }
  function describe(item:Loaded){
    const {github,issue}=item.install;
    return structuredClone({source:item.source,...item.source!=='builtin'&&{installationRevision:item.install.revision},
      ...github&&{github:{repository:github.repository,commit:github.commit,
      status:status(item.version,item.install),issue,checkedAt:github.update?.checkedAt,version:github.update?.version}},
      ...item.builtin&&{name:item.builtin.catalog.title},id:item.id,version:item.version,enabled:item.enabled,instanceId:item.instanceId??null,
      error:item.failure??null,manifest:item.bundle?.manifest??null,translations:item.builtin?.catalog.translations??item.bundle?.translations??{}});
  }
  // Readers from earlier disables can share this installation's directory.
  // Once relocated they must never follow a later installation of the same ID.
  function relocateReaders(id:string,backup:string){
    const drains:Promise<void>[]=[];
    for(const [pkg,done] of readers){
      if(pkg.manifest.id!==id)continue;
      pkg.relocate(backup);
      drains.push(done);
      readers.delete(pkg);
    }
    return drains;
  }
  function uninstall(id:string,revision:string,deleteData:boolean){
    return serial(id,async()=>{
      protect(id);
      const item=requireItem(id);
      if(item.install.revision!==revision)throw Error('PLUGIN_UNINSTALL_CONFLICT');
      // No await between checking *all* registrations and withdrawing this one.
      if(deleteData&&host.inUse(id))throw Error('PLUGIN_IN_USE');
      const files=withdraw(root,id,item.version,()=>db.transaction(()=>{
        records.remove(id);
        if(deleteData)clearPrivateData(db,id);
      }));
      retire(id);
      items.delete(id);
      catalog=undefined;
      pendingChecks.get(id)?.abort();
      candidates.invalidate(id);
      const drains=relocateReaders(id,files.backup);
      track(Promise.allSettled(drains).then(files.cleanup));
      notify(id);
      announceChange();
    });
  }
  type Confirmation=Pick<Awaited<ReturnType<typeof candidates.claim>>,'prior'|'preset'>;
  async function publish(stage:Stage,signal:AbortSignal,from:InstallOrigin,confirmation?:Confirmation){
    const {source}=from;
    const release=from.source==='builtin'?from.release:undefined;
    const github=from.source==='github'?from.github:undefined;
    let deferred=false;
    try {
      const {id,version}=stage.candidate.manifest;
      if(!release)protect(id);
      if(github&&!matchesRepository(id,github.repository))throw Error('GITHUB_PLUGIN_ID_MISMATCH');
      if(native.has(id))throw Error('PLUGIN_ID_CONFLICT');
      if(release&&(release.id!==id||release.version!==version))throw Error('INVALID_BUILTIN');
      return await serial(id,async()=>{
        const prior=items.get(id);
        if(!release)protect(id);
        if(confirmation&&confirmation.prior!==prior)throw Error('PLUGIN_INSTALL_CONFLICT');
        if(release&&prior){
          if(prior.source!=='builtin')throw Error('PLUGIN_ID_CONFLICT');
          if(prior.version===version&&!prior.failure)return describe(prior);
        }
        const enabled=source==='builtin'||(prior?.enabled??true);
        signal.throwIfAborted();
        await host.inspect(stage.candidate,signal);
        signal.throwIfAborted();
        const install={github,revision:randomUUID()};
        const backup=stage.publish(prior?.version,bundle=>commit({id,version,enabled,source,install},bundle,true,true,confirmation?.preset));
        const drains=backup?relocateReaders(id,backup):[];
        if(drains.length){
          deferred=true;
          track(Promise.allSettled(drains).then(stage.cleanup));
        }
        return describe(requireItem(id));
      });
    }finally{if(!deferred)await stage.cleanup();}
  }
  function data(id:string,instance?:string){
    if(!requireItem(id).bundle)throw Error('PLUGIN_INACTIVE');
    const expected=requireActive(id,instance);
    const storage=privateData(db,id);
    const current=()=>{requireActive(id,expected);return storage;};
    const api:PluginDataAPI={get:q=>current().get(q),list:q=>current().list(q),set:q=>current().set(q),delete:q=>current().delete(q)};
    return api;
  }
  function extension(id:string):CatalogEntry|undefined{
    const item=items.get(id);
    if(!item)return;
    const info=item.builtin?.catalog??item.bundle?.catalogInfo;
    if(!info)return {id,title:id,source:item.source,enabled:false,failed:true,variables:[],context:false,hooks:[],tools:[],skills:[]};
    return {...info,source:item.source,enabled:!!item.instanceId};
  }
  function extensions(){
    return catalog??=[...items.keys()].sort().map(id=>extension(id)!)
      .filter(p=>p.failed||p.variables.length||p.context||p.tools.length||p.skills.length||p.hooks.length);
  }
  async function preinstall(item:Preinstallation){
    if(records.exists(item.id))return;
    const signal=closing.signal;
    const github=origin.parse(item);
    const stage=await stagePreinstall(root,item,await item.open(),signal);
    const agent=stage.candidate.preset;
    let impact:PresetImpact|undefined;
    try{
      if(agent){
        impact=preset?.(agent.id,item.id);
        if(!impact||impact.revision!==null)throw Error('PLUGIN_PRESET_CONFLICT');
      }
    }catch(error){await stage.cleanup();throw error;}
    await publish(stage,signal,{source:'github',github},{prior:undefined,preset:impact});
  }
  async function install(bytes:Archive,options:ImportOptions={}){
    const signal=AbortSignal.any([closing.signal,...options.signal?[options.signal]:[]]);
    return publish(await stagePackage(root,bytes,signal),signal,external(options.github));
  }
  return {requireActive,data,extension,extensions,displayOrder,builtin,ready,observe,
    update(id:string){
      const item=requireItem(id);
      return structuredClone(item.install.github?.update??null);
    },
    install,
    inspect:candidates.inspect,cancel:candidates.cancel,uninstall,
    async confirm(id:string,request:AbortSignal){
      const signal=AbortSignal.any([closing.signal,request]);
      const entry=await candidates.claim(id);
      return publish(entry.stage,signal,external(entry.github),entry);
    },
    async start(){
      await cleanCandidates(root);
      const saved=new Map(records.list().map(row=>[row.id,{...row,install:{...row.install,revision:randomUUID()}}]));
      for(const [id,{version}] of native){
        const previous=saved.get(id);
        if(previous&&previous.source!=='builtin')throw Error('PLUGIN_ID_CONFLICT');
        commit({id,version,source:'builtin',enabled:true,install:{revision:randomUUID()}},undefined,previous?.version!==version);
        saved.delete(id);
      }
      for(const release of releases.values()){
        const prior=saved.get(release.id);
        if(prior){
          if(prior.source!=='builtin')throw Error('PLUGIN_ID_CONFLICT');
          if(prior.version===release.version)await load(prior);
          else items.set(prior.id,prior);
          saved.delete(prior.id);
          if(prior.version===release.version&&!items.get(prior.id)?.failure)continue;
        }
        const stage=await stagePackage(root,await release.open(),closing.signal);
        await publish(stage,closing.signal,{source:'builtin',release});
      }
      for(const row of saved.values()){
        // Only registrations in this host or distribution can supply built-in code.
        if(row.source==='builtin')continue;
        pluginId.parse(row.id);
        await serial(row.id,()=>load(row));
      }
      for(const item of preinstalled){
        try{await preinstall(item);}
        catch(error){
          closing.signal.throwIfAborted();
          const reason=error instanceof Error&&/^[A-Z_]+$/.test(error.message)?error.message:'INVALID_PACKAGE';
          console.error({code:'PLUGIN_PREINSTALL_FAILED',id:item.id,reason});
        }
      }
      started=true;
    },
    uiStatus(saved:Set<string>,registered:Set<string>){
      const removed=new Set<string>(),failed:string[]=[];
      for(const [id,item] of items){
        if(item.builtin||!item.enabled||registered.has(id))continue;
        if(!item.bundle||item.bundle.manifest.ui)failed.push(id);
        else removed.add(id);
      }
      if(started)for(const id of saved)if(pluginId.safeParse(id).success&&!items.has(id))removed.add(id);
      return {removed,failed};
    },
    async close(){
      closing.abort();
      listeners.clear();
      await Promise.all([candidates.close(),checking]);
      for(const id of revoke.keys())retire(id);
      await Promise.all([...timers.values(),...disposed]);
      items.clear();
    },
    identity(id:string){
      const {version,bundle,builtin}=requireItem(id);
      return {name:bundle?.manifest.name??builtin?.catalog.title??id,version};
    },
    list:()=>[...items.keys()].sort(displayOrder).map(id=>describe(requireItem(id))),
    setting(id:string){const bundle=requireItem(id).bundle;if(!bundle)throw Error('PLUGIN_LOAD_FAILED');return bundle.setting();},
    asset(id:string,path:string){const bundle=requireItem(id).bundle;if(!bundle)throw Error('PLUGIN_LOAD_FAILED');return bundle.asset(path);},
    enabled:(id:string,enabled:boolean)=>serial(id,async()=>{
      const item=requireItem(id);
      if(!enabled&&item.source==='builtin')throw Error('BUILTIN_PLUGIN_PROTECTED');
      if(item.enabled!==enabled)await load({id,version:item.version,source:item.source,enabled,install:item.install},true);
      return describe(requireItem(id));
    }),
    retry:(id:string)=>serial(id,async()=>{
      const {enabled,version,source,install}=requireItem(id);
      await load({id,version,enabled,source,install});
      return describe(requireItem(id));
    }),
  };
}
