import {mkdir,readFile} from 'node:fs/promises';
import {expect,it} from 'vitest';
import {start} from '@sillyrealms/server';
import {openDatabase} from '@sillyrealms/server/testing';
import {launch} from './fixtures/server.js';

function storedLayout(root:string){
  const db=openDatabase({root,file:'application.sqlite'});
  try{
    return {
      version:db.prepare('PRAGMA user_version').get()?.user_version,
      objects:db.prepare("SELECT type,name,sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY type,name").all(),
    };
  }finally{db.close();}
}

it('opens a frozen v7 workspace through the public server and matches a fresh installation',async()=>{
  const old=await launch(),fresh=await launch();
  const sql=await readFile(new URL('./fixtures/schema-v7.sql',import.meta.url),'utf8');
  await mkdir(old.dataRoot);
  const db=openDatabase({root:old.dataRoot,file:'application.sqlite'});
  try{
    db.exec(sql);
    db.exec(`INSERT INTO app_settings(id,default_agent_id,locale,created_at,updated_at)
      VALUES (1,'narrative','ja',100,100);
      INSERT INTO plugins(id,version,source,enabled,deleted) VALUES ('example/removed','1.0.0','local',0,1);`);
  }finally{db.close();}

  await (await start(fresh)).close();
  const expected=storedLayout(fresh.dataRoot);
  for(let attempt=0;attempt<2;attempt++){
    const app=await start(old);
    try{
      const response=await app.fetch(new Request('http://localhost/api/v1/app-settings'));
      expect(await response.json()).toMatchObject({success:true,data:{locale:'ja',defaultAgentId:'narrative'}});
    }finally{await app.close();}
    expect(storedLayout(old.dataRoot)).toEqual(expected);
    const reopened=openDatabase({root:old.dataRoot,file:'application.sqlite'});
    try{
      expect(reopened.prepare("SELECT enabled,deleted FROM plugins WHERE id='example/removed'").get())
        .toEqual({enabled:0,deleted:1});
    }finally{reopened.close();}
  }
});
