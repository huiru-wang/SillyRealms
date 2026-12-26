import {isDeepStrictEqual} from 'node:util';
import type {Storage} from '../../infra/sqlite/connection.js';
import type {Session,RuntimeConfig,Selection,StoryExpansion} from '@sillyrealms/contracts/session';
import type {JsonObject} from '@sillyrealms/contracts/stage';
import {id,assertData,freeze,parse,readConfig,createInput,type Create} from './config.js';
export {schema} from './store.js';
export type {Create,Patch} from './config.js';
export {change as patchSchema} from './config.js';

interface Row {id:string;title:string|null;runtime_config:string;created_at:number;updated_at:number}
function decode(row:Row):Session {
  return freeze({id:row.id,title:row.title,...readConfig(JSON.parse(row.runtime_config)),createdAt:row.created_at,updatedAt:row.updated_at});
}
export function createSessions(db:Storage) {
  const select='SELECT id,title,runtime_config,created_at,updated_at FROM sessions';
  function get(sessionId:string) {
    const row=db.prepare(select+' WHERE id=?').get(id.parse(sessionId));
    if(!row) throw Error('SESSION_NOT_FOUND');
    return decode(row as unknown as Row);
  }
  function create(input:Create) {
    assertData(input);
    const parsed=createInput.parse(input);
    const now=Date.now();
    db.prepare('INSERT INTO sessions(id,title,runtime_config,created_at,updated_at) VALUES(?,?,?,?,?)')
      .run(parsed.id,parsed.title??null,JSON.stringify(parse({...parsed.runtimeConfig,ui:{components:[],messageRules:[]}})),now,now);
    return get(parsed.id);
  }
  function update(sessionId:string,select:(session:Session)=>Partial<Omit<RuntimeConfig,'provider'|'ui'>> & {title?:string|null}) {
    return db.transaction(()=>{
      const old=get(sessionId),c=old.runtimeConfig;
      const {title=old.title,...fields}=select(old);
      const next=parse({...c,...fields,ui:c.ui,provider:c.provider});
      const keys=(Object.keys(next) as (keyof RuntimeConfig)[]).filter(k=>!isDeepStrictEqual(next[k],c[k]));
      if(!keys.length && title===old.title) return old;
      const stamp=Math.max(Date.now(),old.updatedAt+1);
      if(title!==old.title) db.prepare('UPDATE sessions SET title=?,updated_at=? WHERE id=?').run(title,stamp,sessionId);
      if(keys.length) {
        const updates=keys.map(k=>"'$."+k+"',json(?)").join(',');
        db.prepare('UPDATE sessions SET runtime_config=json_set(runtime_config,'+updates+'),updated_at=? WHERE id=?')
          .run(...keys.map(k=>JSON.stringify(next[k])),stamp,sessionId);
      }
      return get(sessionId);
    });
  }
  function updateUI(sessionId:string,select:(current:Selection)=>Selection) {
    return db.transaction(()=>{
      const old=get(sessionId);
      const next=parse({...old.runtimeConfig,ui:select(old.runtimeConfig.ui)});
      if(isDeepStrictEqual(next.ui,old.runtimeConfig.ui))return old;
      if(db.prepare("UPDATE sessions SET runtime_config=json_set(runtime_config,'$.ui',json(?)) WHERE id=?")
        .run(JSON.stringify(next.ui),sessionId).changes!==1)throw Error('SESSION_NOT_FOUND');
      return freeze({...old,runtimeConfig:next});
    });
  }
  function updatePreference(sessionId:string,key:'observationEnabled'|keyof StoryExpansion,value:boolean) {
    return db.transaction(()=>{
      const old=get(sessionId);
      if(old[key]===value)return old;
      if(db.prepare("UPDATE sessions SET runtime_config=json_set(runtime_config,?,json(?)) WHERE id=?")
        .run('$.'+key,JSON.stringify(value),sessionId).changes!==1)throw Error('SESSION_NOT_FOUND');
      return freeze({...old,[key]:value});
    });
  }
  function providerData(providerId:string,ids:readonly string[]) {
    const rows=db.prepare(`SELECT s.id,p.value FROM json_each(?) requested
      JOIN sessions s ON s.id=requested.value JOIN json_each(s.runtime_config,'$.provider') p ON p.key=?`)
      .all(JSON.stringify(ids),id.parse(providerId));
    return new Map(rows.map(row=>[String(row.id),freeze(JSON.parse(String(row.value)) as JsonObject)]));
  }
  function modelReferences(modelId:string) {
    return db.prepare('SELECT id AS sessionId,title FROM sessions WHERE model_ref=? ORDER BY id')
      .all(modelId) as {sessionId:string;title:string|null}[];
  }
  function clearModel(modelId:string) {
    // Changing a connection must not move all affected sessions to the top of the sidebar.
    db.prepare("UPDATE sessions SET runtime_config=json_set(runtime_config,'$.apiModelConfigId',NULL,'$.thinkingLevel',NULL) WHERE model_ref=?")
      .run(modelId);
  }
  function touch(sessionId:string) {
    if(!db.prepare('UPDATE sessions SET updated_at=max(updated_at+1,?) WHERE id=?').run(Date.now(),sessionId).changes)
      throw Error('SESSION_NOT_FOUND');
  }
  function remove(sessionId:string) {
    if(!db.prepare('DELETE FROM sessions WHERE id=?').run(sessionId).changes) throw Error('SESSION_NOT_FOUND');
  }
  function activityPage(before?:{updatedAt:number;id:string},limit=256) {
    const filter=before?' WHERE (updated_at,id)<(?,?)':'';
    return db.prepare('SELECT id,updated_at AS updatedAt FROM sessions'+filter+' ORDER BY updated_at DESC,id DESC LIMIT ?')
      .all(...(before?[before.updatedAt,before.id]:[]),limit) as {id:string;updatedAt:number}[];
  }
  function summaries(ids:readonly string[]) {
    return db.prepare(`SELECT id,title,updated_at AS updatedAt FROM sessions WHERE id IN (SELECT value FROM json_each(?))
      ORDER BY updated_at DESC,id DESC`).all(JSON.stringify(ids)) as {id:string;title:string|null;updatedAt:number}[];
  }
  return {get,create,update,updateUI,updatePreference,providerData,touch,remove,activityPage,summaries,modelReferences,clearModel,
    countByAgentId:(agentId:string)=>Number(db.prepare("SELECT count(*) AS n FROM sessions WHERE json_extract(runtime_config,'$.agentId')=?").get(agentId)?.n),
    usesModel:(modelId:string)=>!!db.prepare('SELECT 1 FROM sessions WHERE model_ref=? LIMIT 1').get(modelId),
    transaction:db.transaction,
  };
}
export type Sessions=ReturnType<typeof createSessions>;
