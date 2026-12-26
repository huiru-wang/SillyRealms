import type {Storage} from '../../infra/sqlite/connection.js';
import type {Json,StoredScope,StateScope,StateSchema} from '../content/state-validation.js';
type State=Record<string,Json>;

export function saves(db:Storage){
  function owner(id:string) {
    const r=db.prepare('SELECT world_id FROM world_sessions WHERE session_id=?').get(id);
    if(!r) throw Error('WORLD_SESSION_NOT_FOUND');
    return String(r.world_id);
  }
  function owners(ids:string[]){
    return new Map(db.prepare('SELECT session_id,world_id FROM world_sessions WHERE session_id IN (SELECT value FROM json_each(?))')
      .all(JSON.stringify(ids)).map(r=>[String(r.session_id),String(r.world_id)]));
  }
  function worldNames(sessionIds:string[]) {
    return new Map(db.prepare(`SELECT s.session_id,w.name FROM world_sessions s JOIN worlds w ON w.id=s.world_id
      WHERE s.session_id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(sessionIds))
      .map(row=>[String(row.session_id),String(row.name)]));
  }
  function members(ids:string[]) {
    return db.prepare(`SELECT b.world_id AS worldId,b.session_id AS sessionId,w.name,w.cover
      FROM world_sessions b JOIN worlds w ON b.world_id=w.id WHERE b.world_id IN (SELECT value FROM json_each(?))`)
      .all(JSON.stringify(ids)) as {worldId:string;sessionId:string;name:string;cover:string|null}[];
  }
  function ids(worldId:string){
    return db.prepare('SELECT session_id FROM world_sessions WHERE world_id=? ORDER BY session_id').all(worldId).map(r=>String(r.session_id));
  }
  function associate(sessionId:string,worldId:string,state:State) {
    db.prepare('INSERT INTO world_sessions(session_id,world_id,state) VALUES(?,?,?)').run(sessionId,worldId,JSON.stringify(state));
  }
  function capture(sessionId:string,worldId:string){
    const row=db.prepare(`SELECT w.state AS global,b.state AS local,w.revision FROM world_sessions b JOIN worlds w ON w.id=b.world_id
      WHERE b.session_id=? AND w.id=?`).get(sessionId,worldId);
    if(!row) throw Error('WORLD_SESSION_NOT_FOUND');
    return {revision:Number(row.revision),global:JSON.parse(String(row.global)) as State,session:JSON.parse(String(row.local)) as State};
  }
  function resolve(target:string|{worldId:string},scope:StoredScope){
    if(scope!=='session'&&scope!=='global')throw Error('INVALID_STATE');
    if(typeof target==='string')return owner(target);
    if(scope!=='global')throw Error('SESSION_REQUIRED');
    if(!db.prepare('SELECT 1 FROM worlds WHERE id=?').get(target.worldId))throw Error('WORLD_NOT_FOUND');
    return target.worldId;
  }
  function state(target:string|{worldId:string},scope:StoredScope,roots?:string[]){
    const worldId=resolve(target,scope);
    const table=scope==='session'?'world_sessions':'worlds';
    const key=scope==='session'?'session_id':'id';
    const id=scope==='session'&&typeof target==='string'?target:worldId;
    const sql=' FROM '+table+' WHERE '+key+'=?';
    let snapshot:State;
    if(!roots) snapshot=JSON.parse(String(db.prepare('SELECT state'+sql).get(id)!.state));
    else {
      const paths=roots.map(root=>'$.'+JSON.stringify(root));
      snapshot=Object.fromEntries(db.prepare(`SELECT p.key,state -> p.value AS value FROM ${table}, json_each(?) p
        WHERE ${table}.${key}=? AND state -> p.value IS NOT NULL`).all(JSON.stringify(paths),id)
        .map(row=>[roots[Number(row.key)]!,JSON.parse(String(row.value))]));
    }
    return {snapshot,worldId};
  }
  function definition(worldId:string,scope:StateScope,root:string):StateSchema{
    const row=db.prepare(`SELECT d.value FROM worlds w,json_each(w.state_definition_json,?) d WHERE w.id=? AND d.value->>'id'=?`)
      .get('$.'+scope,worldId,root);
    return row?{[scope]:[JSON.parse(String(row.value))]}:{};
  }
  function write(target:string|{worldId:string},worldId:string,scope:StoredScope,root:string,value:Json){
    if(scope!=='session'&&scope!=='global')throw Error('INVALID_STATE');
    if(scope==='session'&&typeof target!=='string')throw Error('SESSION_REQUIRED');
    const path='$.'+JSON.stringify(root);
    const result=scope==='global'?
      db.prepare('UPDATE worlds SET state=json_set(state,?,json(?)),updated_at=max(updated_at+1,?) WHERE id=?')
        .run(path,JSON.stringify(value),Date.now(),worldId):
      db.prepare('UPDATE world_sessions SET state=json_set(state,?,json(?)) WHERE session_id=? AND world_id=?')
        .run(path,JSON.stringify(value),typeof target==='string'?target:null,worldId);
    if(!result.changes) throw Error('WORLD_SESSION_NOT_FOUND');
  }
  function candidates(worldId?:string){
    return worldId?ids(worldId):db.prepare('SELECT session_id FROM world_sessions').all().map(row=>String(row.session_id));
  }
  return {resolve,associate,candidates,ids,owner,owners,worldNames,members,capture,state,definition,write};
}
