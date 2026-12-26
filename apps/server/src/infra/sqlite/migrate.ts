import {randomUUID} from 'node:crypto';
import {closeSync,openSync,renameSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {isDeepStrictEqual} from 'node:util';
import type {Connection,Statements} from './connection.js';

export type MigrationPlan = {
  readonly baseline:number;
  readonly current:number;
  readonly steps:readonly {from:number;to:number;up:(db:Statements)=>undefined}[];
};

export function validatePlan({baseline,current,steps}:MigrationPlan){
  if(!Number.isInteger(baseline)||baseline<1||!Number.isInteger(current)||current>0x7fffffff||
    current-baseline!==steps.length)throw Error('INVALID_MIGRATION_PLAN');
  for(const [i,step] of steps.entries()){
    if(step.from!==baseline+i||step.to!==step.from+1||typeof step.up!=='function')
      throw Error('INVALID_MIGRATION_PLAN');
  }
}

export function checkIntegrity(db:Statements){
  if(db.prepare('PRAGMA quick_check').get()?.quick_check!=='ok'||db.prepare('PRAGMA foreign_key_check').get())
    throw Error('DATABASE_INTEGRITY');
}

// Compare the migrated layout with a fresh database only on upgrades.
function layout(db:Statements){
  const objects=db.prepare("SELECT type,name,sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY type,name").all();
  return objects.map(({type,name,sql})=>{
    if(type!=='table')return {type,name,sql};
    const columns=db.prepare('SELECT * FROM pragma_table_xinfo(?) ORDER BY cid').all(name!);
    const keys=db.prepare('SELECT * FROM pragma_foreign_key_list(?) ORDER BY id,seq').all(name!);
    const indexes=db.prepare('SELECT name,origin FROM pragma_index_list(?) ORDER BY name').all(name!).map(index=>({
      ...index,columns:db.prepare('SELECT * FROM pragma_index_xinfo(?) ORDER BY seqno').all(index.name!),
    }));
    const flags=db.prepare("SELECT wr,strict FROM pragma_table_list WHERE schema='main' AND name=?").get(name!);
    return {name,columns,keys,indexes,flags};
  });
}

function checkLayout(db:Statements,schemas:readonly string[]){
  const fresh=new DatabaseSync(':memory:');
  try{
    for(const sql of schemas)fresh.exec(sql);
    if(!isDeepStrictEqual(layout(fresh),layout(db)))throw Error('DATABASE_SCHEMA_MISMATCH');
  }finally{fresh.close();}
}

async function snapshot(db:Connection,root:string){
  const target=join(root,'.migration-backup.sqlite');
  const temp=target+'.'+randomUUID();
  closeSync(openSync(temp,'wx',0o600));
  try{
    await db.backup(temp);
    const copy=new DatabaseSync(temp,{readOnly:true});
    try{checkIntegrity(copy);}finally{copy.close();}
    renameSync(temp,target);
  }catch(error){
    rmSync(temp,{force:true});
    throw error;
  }
}

export async function migrate(db:Connection,root:string,schemas:readonly string[],plan:MigrationPlan,source:number){
  checkIntegrity(db);
  try{await snapshot(db,root);}
  catch(cause){throw Error('DATABASE_BACKUP_FAILED',{cause});}
  const statements={prepare:db.prepare,exec:db.exec};
  db.transaction(()=>{
    if(db.prepare('PRAGMA user_version').get()?.user_version!==source)throw Error('DATABASE_IDENTITY');
    for(const step of plan.steps.slice(source-plan.baseline)){
      // Use the synchronous transaction guard for each callback, including thenable results.
      try{db.transaction(step.up.bind(undefined,statements));}
      catch(cause){throw Error(`DATABASE_MIGRATION_FAILED ${step.from} -> ${step.to}`,{cause});}
      db.exec('PRAGMA user_version='+step.to);
    }
    checkIntegrity(db);
    checkLayout(db,schemas);
  });
}
