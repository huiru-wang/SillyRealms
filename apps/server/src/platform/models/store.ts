export const schema = `CREATE TABLE api_model_configs (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) > 0),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  provider_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  task_tags_json TEXT NOT NULL
    CHECK (json_valid(task_tags_json) AND json_type(task_tags_json) = 'array'),
  use_proxy INTEGER NOT NULL DEFAULT 0 CHECK (use_proxy IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX idx_models_name ON api_model_configs(name, id);`;

import type {Storage} from '../../infra/sqlite/connection.js';
import {taskTagsSchema,type ModelTaskTag} from './tags.js';
import {AppError} from './errors.js';

export type Config={id:string;name:string;providerId:string;modelId:string;useProxy:boolean;taskTags:ModelTaskTag[]};
export type Query={limit?:number;offset?:number;identity?:boolean};
export function store(db:Storage) {
  const select='SELECT id,name,provider_id AS providerId,model_id AS modelId,task_tags_json AS tags,use_proxy AS useProxy FROM api_model_configs';
  const decode=(r:Record<string,unknown>):Config=>({id:String(r.id),name:String(r.name),modelId:String(r.modelId),
    providerId:String(r.providerId),useProxy:r.useProxy===1,taskTags:taskTagsSchema.parse(JSON.parse(String(r.tags)))});
  function get(id:string){
    const row=db.prepare(select+' WHERE id=?').get(id);
    if(!row) throw new AppError('CONFIG_NOT_FOUND');
    return decode(row);
  }
  function save(config:Config,create:boolean) {
    const {name,providerId,modelId,taskTags,useProxy,id}=config;
    const args=[name,providerId,modelId,JSON.stringify(taskTags),Number(useProxy),Date.now(),id] as const;
    const result=create?db.prepare('INSERT INTO api_model_configs(name,provider_id,model_id,task_tags_json,use_proxy,updated_at,id,created_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(...args,Date.now()):db.prepare('UPDATE api_model_configs SET name=?,provider_id=?,model_id=?,task_tags_json=?,use_proxy=?,updated_at=? WHERE id=?').run(...args);
    if(result.changes!==1) throw new AppError('CONFIG_NOT_FOUND');
  }
  function list({limit=50,offset=0}:Query,options=false) {
    if(!Number.isSafeInteger(limit)||limit<1||!Number.isSafeInteger(offset)||offset<0) throw new AppError('INVALID_PAGE');
    const query=options?select.replace('use_proxy AS useProxy','0 AS useProxy'):select;
    const where=options?` WHERE json_array_length(task_tags_json)=0 OR EXISTS (
      SELECT 1 FROM json_each(task_tags_json) WHERE value IN ('text-generation','image-text-to-text')
    )`:'';
    return db.prepare(query+where+' ORDER BY name,id LIMIT ? OFFSET ?').all(limit+1,offset).map(decode);
  }
  return {get,save,list,
    has:(id:string)=>!!db.prepare('SELECT 1 FROM api_model_configs WHERE id=?').get(id),
    remove(id:string){
      if(!db.prepare('DELETE FROM api_model_configs WHERE id=?').run(id).changes) throw new AppError('CONFIG_NOT_FOUND');
    },
  };
}
