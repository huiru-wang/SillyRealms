import {z} from 'zod';
import type {Storage} from '../../infra/sqlite/connection.js';
export {schema} from './store.js';

const selected=z.string().min(1).refine(s=>s.trim()===s);
const fields=z.strictObject({
  defaultAgentId:selected,defaultApiModelConfigId:selected,
  locale:z.enum(['zh-CN','en','ja']),coverMosaicDensity:z.int().min(8).max(64),
  proxyUrl:z.string().refine(value=>{
    try {
      const url=new URL(value);
      return /^https?:\/\/[^/?#@\s\\]+\/?$/.test(value) && !url.username && !url.password && url.port!=='0';
    } catch {return false;}
  }).nullable(),
});
export type Preferences=Omit<z.infer<typeof fields>,'defaultApiModelConfigId'> & {defaultApiModelConfigId:string|null};
interface Checks {requireText(id:string):void;requireAvailable(id:string):void}
const columns={defaultAgentId:'default_agent_id',defaultApiModelConfigId:'default_api_model_config_id',
  proxyUrl:'proxy_url',locale:'locale',coverMosaicDensity:'cover_mosaic_density'};

export function createSettings(db:Storage,checks:Checks) {
  const read=db.prepare(`SELECT default_agent_id AS defaultAgentId,default_api_model_config_id AS defaultApiModelConfigId,
    locale,cover_mosaic_density AS coverMosaicDensity,proxy_url AS proxyUrl FROM app_settings WHERE id=1`);
  function get():Preferences {
    const row=read.get();
    if(!row) throw Error('SETTINGS_MISSING');
    return row as Preferences;
  }
  return {get,
    ensure(defaults:{defaultAgentId:string}) {
      return db.transaction(()=>{
        if(!read.get()) {
          checks.requireAvailable(defaults.defaultAgentId);
          db.prepare("INSERT INTO app_settings(id,default_agent_id,proxy_url,created_at,updated_at) VALUES(1,?,?,?,?)")
            .run(defaults.defaultAgentId,'http://127.0.0.1:7897',Date.now(),Date.now());
        }
        return get();
      });
    },
    patch(raw:Partial<z.infer<typeof fields>>) {
      const changes=fields.partial().parse(raw);
      return db.transaction(()=>{
        if(changes.defaultAgentId) checks.requireAvailable(changes.defaultAgentId);
        if(changes.defaultApiModelConfigId) checks.requireText(changes.defaultApiModelConfigId);
        const keys=Object.keys(changes) as (keyof typeof changes)[];
        if(!keys.length || keys.some(k=>changes[k]===undefined)) throw Error('INVALID_SETTINGS');
        const assignments=keys.map(k=>columns[k]+'=?').join(',');
        db.prepare('UPDATE app_settings SET '+assignments+',updated_at=? WHERE id=1').run(...keys.map(k=>changes[k]!),Date.now());
        return get();
      });
    },
    clearDefaultModel(id:string) {
      db.prepare('UPDATE app_settings SET default_api_model_config_id=NULL,updated_at=? WHERE id=1 AND default_api_model_config_id=?')
        .run(Date.now(),id);
    },
    setDefaultModelIfEmpty(id:string) {
      checks.requireText(id);
      return db.prepare('UPDATE app_settings SET default_api_model_config_id=?,updated_at=? WHERE id=1 AND default_api_model_config_id IS NULL')
        .run(id,Date.now()).changes===1;
    },
  };
}
