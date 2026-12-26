import {z} from 'zod';
import type {PluginDataAPI,PluginRow} from '@sillyrealms/contracts/plugin';
import type {Storage} from '../../infra/sqlite/connection.js';

const str=z.string().refine(s=>!s.includes('\0')&&Buffer.from(s).toString()===s);
const name=str.min(1);
const identifier=z.string().regex(/^[1-9][0-9]{0,18}$/).refine(s=>BigInt(s)<=9223372036854775807n);
const match=z.strictObject({id:identifier,version:z.int().positive()});
const group=z.strictObject({scope:name,scopeId:str});
const address=group.extend({key:name});
const del=address.extend({ifMatch:match.optional()});
const set=del.extend({value:z.json(),sort:z.int().optional()});
const page=group.extend({cursor:str.optional(),limit:z.int().positive().default(50)});
const position=z.tuple([name,name,str,z.int(),identifier]);
const select=`SELECT CAST(id AS TEXT) AS rowId,scope,scope_id,key,value_json,sort,version,created_at,updated_at FROM plugin_data
  WHERE plugin_id=? AND scope=? AND scope_id=?`;
function decode(r:Record<string,unknown>):PluginRow {
  return {id:String(r.rowId),scope:String(r.scope),scopeId:String(r.scope_id),key:String(r.key),value:JSON.parse(String(r.value_json)),
    sort:Number(r.sort),version:Number(r.version),createdAt:Number(r.created_at),updatedAt:Number(r.updated_at)};
}
// Management only. Never expose cross-scope operations on PluginDataAPI.
export function hasPrivateData(db:Storage,id:string){
  return !!db.prepare('SELECT 1 FROM plugin_data WHERE plugin_id=? LIMIT 1').get(id);
}
export function clearPrivateData(db:Storage,id:string){
  db.prepare('DELETE FROM plugin_data WHERE plugin_id=?').run(id);
}
export function privateData(db:Storage,plugin:string):PluginDataAPI{
  function get(raw:unknown){
    const a=address.parse(raw);
    const row=db.prepare(select+' AND key=?').get(plugin,a.scope,a.scopeId,a.key);
    return row?decode(row):null;
  }
  return {async get(raw){return get(raw);},
    async list(raw) {
      const {scope,scopeId,limit,cursor}=page.parse(raw);
      const values:(string|number|bigint)[]=[plugin,scope,scopeId];
      if(cursor!==undefined){
        const [id,s,g,sort,rowId]=position.parse(JSON.parse(Buffer.from(cursor,'base64url').toString()));
        if(id!==plugin||scope!==s||scopeId!==g) throw Error('INVALID_CURSOR');
        values.push(sort,BigInt(rowId));
      }
      const items=db.prepare(select+(cursor!==undefined?' AND (sort,plugin_data.id)>(?,?)':'')+' ORDER BY sort,plugin_data.id LIMIT ?')
        .all(...values,limit+1).map(decode);
      if(items.length<=limit)return {items,nextCursor:null};
      items.pop();
      const last=items.at(-1)!;
      return {items,nextCursor:Buffer.from(JSON.stringify([plugin,scope,scopeId,last.sort,last.id])).toString('base64url')};
    },
    async set(raw) {
      const {scope,scopeId,key,ifMatch,sort,value}=set.parse(raw);
      return db.transaction(()=>{
        const json=JSON.stringify(value),now=Date.now();
        if(ifMatch){
          const result=db.prepare(`UPDATE plugin_data SET value_json=?,sort=coalesce(?,sort),version=version+1,updated_at=?
            WHERE plugin_id=? AND scope=? AND scope_id=? AND key=? AND id=? AND version=?`)
            .run(json,sort??null,now,plugin,scope,scopeId,key,BigInt(ifMatch.id),ifMatch.version);
          if(!result.changes) throw Error('VERSION_CONFLICT');
        }else db.prepare(`INSERT INTO plugin_data(plugin_id,scope,scope_id,key,value_json,sort,created_at,updated_at)
          VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(plugin_id,scope,scope_id,key) DO UPDATE SET
          value_json=excluded.value_json,sort=coalesce(?,sort),version=version+1,updated_at=excluded.updated_at`)
          .run(plugin,scope,scopeId,key,json,sort??0,now,now,sort??null);
        return get({scope,scopeId,key})!;
      });
    },
    async delete(raw) {
      const {scope,scopeId,key,ifMatch}=del.parse(raw);
      const result=db.prepare('DELETE FROM plugin_data WHERE plugin_id=? AND scope=? AND scope_id=? AND key=?'+(ifMatch?' AND id=? AND version=?':''))
        .run(plugin,scope,scopeId,key,...(ifMatch?[BigInt(ifMatch.id),ifMatch.version]:[]));
      if(ifMatch&&!result.changes)throw Error('VERSION_CONFLICT');
    }};
}
