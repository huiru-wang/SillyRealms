import type {Storage} from '../../infra/sqlite/connection.js';
export function labels(db:Storage){
  function list(){
    return db.prepare(`SELECT t.name,count(*) AS worldCount FROM tags t JOIN world_tags a ON t.id=a.tag_id
      GROUP BY t.id ORDER BY t.position IS NULL,t.position,t.id`).all() as {name:string;worldCount:number}[];
  }
  function change(name:string,next?:string){
    const tag=db.prepare('SELECT id FROM tags WHERE name=?').get(name);
    if(!tag) throw Error('TAG_NOT_FOUND');
    db.prepare('UPDATE worlds SET revision=revision+1,updated_at=? WHERE id IN (SELECT world_id FROM world_tags WHERE tag_id=?)')
      .run(Date.now(),Number(tag.id));
    if(next) db.prepare('UPDATE tags SET name=? WHERE id=?').run(next,Number(tag.id));
    else db.prepare('DELETE FROM tags WHERE id=?').run(Number(tag.id));
  }
  function move(names:string[]){
    const all=list();
    if(all.length!==names.length||new Set(names).size!==all.length||!all.every(t=>names.includes(t.name))) throw Error('TAG_CONFLICT');
    names.forEach((name,i)=>db.prepare('UPDATE tags SET position=? WHERE name=?').run(i,name));
  }
  return {list,change,move};
}
