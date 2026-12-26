import type {Storage} from '../../infra/sqlite/connection.js';
import type {Content,WorldCard} from '../content/card.js';
import type {Json} from '../content/state-validation.js';
type Position={id:string;createdAt:number};
type Page={q?:string|undefined;tags:string[];limit:number;before?:Position|undefined};
type Summary=Position & Pick<Content,'name'|'publication'> & {cover:string|null;revision:number;updatedAt:number;
  coverMosaicEnabled:boolean;sessionCount:number;updateSourceId:string|null;tags:string[]};
const json=(x:unknown)=>x==null?null:JSON.stringify(x);
function metadata(d:Content,id:string){
  return [JSON.stringify(d.publication),d.publication.update_url&&d.id!==id?d.id:null,json(d.presentation),d.cover??null,
    JSON.stringify(d.characters),JSON.stringify(d.openings),json(d.lorebook),json(d.state),json(d.ui),json(d.resources),json(d.extensions)];
}
const summary=`SELECT w.id,w.name,w.cover,w.revision,w.publication_json,w.created_at,w.updated_at,w.update_source_id,
  json_type(w.extensions_json,'$.cover_mosaic_enabled')='true' AS mosaic,
  (SELECT count(*) FROM world_sessions WHERE world_id=w.id) AS saves FROM worlds w`;

export function worlds(db:Storage) {
  function tags(ids:string[]) {
    const result=new Map<string,string[]>();
    for(const row of db.prepare(`SELECT a.world_id,t.name FROM world_tags a JOIN tags t ON t.id=a.tag_id
      WHERE world_id IN (SELECT value FROM json_each(?)) ORDER BY a.world_id,a.sort_order`).all(JSON.stringify(ids))){
      const id=String(row.world_id);
      if(!result.has(id)) result.set(id,[]);
      result.get(id)!.push(String(row.name));
    }
    return result;
  }
  function query(filter:string,args:(string|number)[],limit?:number):Summary[] {
    const rows=db.prepare(summary+filter+' ORDER BY w.created_at DESC,w.id DESC'+(limit?' LIMIT ?':''))
      .all(...args,...(limit?[limit]:[]));
    const byId=tags(rows.map(row=>String(row.id)));
    return rows.map(r=>({id:String(r.id),name:String(r.name),revision:Number(r.revision),cover:r.cover as string|null,
      publication:JSON.parse(String(r.publication_json)),tags:byId.get(String(r.id))??[],coverMosaicEnabled:r.mosaic===1,
      sessionCount:Number(r.saves),createdAt:Number(r.created_at),updatedAt:Number(r.updated_at),updateSourceId:r.update_source_id as string|null}));
  }
  function page({q,tags,limit,before}:Page) {
    const filters:string[]=[],args:(string|number)[]=[];
    if(q){ filters.push('instr(lower(w.name),lower(?))>0');args.push(q); }
    if(tags.length){
      filters.push(`w.id IN (SELECT a.world_id FROM world_tags a JOIN tags t ON t.id=a.tag_id
        WHERE t.name IN (SELECT value FROM json_each(?)) GROUP BY a.world_id HAVING count(*)=?)`);
      args.push(JSON.stringify(tags),tags.length);
    }
    if(before){filters.push('(w.created_at,w.id)<(?,?)');args.push(before.createdAt,before.id);}
    return query(filters.length?' WHERE '+filters.join(' AND '):'',args,limit);
  }
  function get(id:string) {
    const row=query(' WHERE w.id=?',[id])[0];
    if(!row) throw Error('WORLD_NOT_FOUND');
    return row;
  }
  function content(id:string):WorldCard {
    const row=db.prepare(`SELECT id,spec_version,name,publication_json,presentation_json,cover,characters_json,
      openings_json,lorebook_json,state_definition_json,ui_json,resources_json,extensions_json FROM worlds WHERE id=?`).get(id);
    if(!row) throw Error('WORLD_NOT_FOUND');
    const data:Record<string,unknown>={id,name:row.name,tags:tags([id]).get(id)??[]};
    if(row.cover!==null) data.cover=row.cover;
    for(const k of ['publication','presentation','characters','openings','lorebook','state_definition','ui','resources','extensions']){
      const raw=row[k+'_json'];
      if(raw!=null) data[k==='state_definition'?'state':k]=JSON.parse(String(raw));
    }
    return {spec_version:row.spec_version,data} as WorldCard;
  }
  function presentation(id:string) {
    const row=db.prepare(`SELECT revision,name,cover,ui_json,resources_json,
      (SELECT json_group_array(json_object('id',c.value->>'id','name',c.value->>'name','avatar',c.value->>'avatar'))
       FROM json_each(w.characters_json) c) AS characters FROM worlds w WHERE id=?`).get(id);
    if(!row) throw Error('WORLD_NOT_FOUND');
    return {id,revision:Number(row.revision),name:String(row.name),cover:row.cover as string|null,ui:JSON.parse(String(row.ui_json)) as NonNullable<Content['ui']>|null,
      resources:JSON.parse(String(row.resources_json)) as NonNullable<Content['resources']>|null,
      characters:JSON.parse(String(row.characters)) as {id:string;name:string;avatar:string|null}[]};
  }
  function setTags(id:string,names:string[]){
    db.prepare('DELETE FROM world_tags WHERE world_id=?').run(id);
    for(const [index,name] of [...new Set(names)].entries()){
      db.prepare('INSERT INTO tags(name) VALUES(?) ON CONFLICT(name) DO NOTHING').run(name);
      db.prepare('INSERT INTO world_tags(world_id,tag_id,sort_order) SELECT ?,id,? FROM tags WHERE name=?').run(id,index,name);
    }
    prune();
  }
  function prune(){db.exec('DELETE FROM tags WHERE NOT EXISTS (SELECT 1 FROM world_tags a WHERE a.tag_id=tags.id)');}
  function insert(id:string,card:WorldCard,state:Record<string,Json>){
    const now=Date.now(),d=card.data;
    db.prepare(`INSERT INTO worlds(id,spec_version,name,publication_json,update_source_id,presentation_json,cover,
      characters_json,openings_json,lorebook_json,state_definition_json,ui_json,resources_json,extensions_json,state,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id,card.spec_version,d.name,...metadata(d,id),JSON.stringify(state),now,now);
    setTags(id,d.tags??[]);
  }
  function replace(current:Summary,card:WorldCard) {
    const d=card.data;
    const fields=metadata({...d,extensions:{...d.extensions,cover_mosaic_enabled:current.coverMosaicEnabled}},current.id);
    if(!db.prepare(`UPDATE worlds SET spec_version=?,publication_json=?,update_source_id=?,presentation_json=?,cover=?,
      characters_json=?,openings_json=?,lorebook_json=?,state_definition_json=?,ui_json=?,resources_json=?,extensions_json=?,
      revision=revision+1,updated_at=? WHERE id=? AND revision=?`).run(card.spec_version,...fields,Date.now(),current.id,current.revision).changes)
      throw Error('WORLD_CONFLICT');
  }
  function patch(id:string,revision:number,name:string,mosaic:boolean|undefined,labels:string[]|undefined){
    if(!db.prepare(`UPDATE worlds SET revision=revision+1,name=?,extensions_json=CASE WHEN ? IS NULL THEN extensions_json
      ELSE json_set(coalesce(extensions_json,'{}'),'$.cover_mosaic_enabled',json(?)) END, updated_at=? WHERE id=? AND revision=?`)
      .run(name,json(mosaic),json(mosaic),Date.now(),id,revision).changes) throw Error('WORLD_CONFLICT');
    if(labels) setTags(id,labels);
    return get(id);
  }
  function revision(id:string){
    const row=db.prepare('SELECT revision FROM worlds WHERE id=?').get(id);
    if(!row)throw Error('WORLD_NOT_FOUND');
    return Number(row.revision);
  }
  function ui(id:string){
    const row=db.prepare('SELECT ui_json FROM worlds WHERE id=?').get(id);
    if(!row)throw Error('WORLD_NOT_FOUND');
    return JSON.parse(String(row.ui_json)) as NonNullable<Content['ui']>|null;
  }
  return {get,page,content,presentation,revision,ui,patch,insert,replace,
    candidates:(id:string,name:string)=>query(' WHERE w.id=? OR w.name=?',[id,name]),
    remove(id:string){if(!db.prepare('DELETE FROM worlds WHERE id=?').run(id).changes)throw Error('WORLD_NOT_FOUND');prune();}};
}
