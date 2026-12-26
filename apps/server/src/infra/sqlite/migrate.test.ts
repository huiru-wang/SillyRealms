import {existsSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {expect,it,onTestFinished} from 'vitest';
import {application,type MigrationPlan} from './application.js';
import type {Statements} from './connection.js';

const v7='CREATE TABLE sample(id INTEGER PRIMARY KEY, label TEXT NOT NULL) STRICT;';
const v8="CREATE TABLE sample(id INTEGER PRIMARY KEY, label TEXT NOT NULL, score INTEGER NOT NULL DEFAULT 0) STRICT;";
const index='CREATE INDEX by_score ON sample(score);';
const baseline:MigrationPlan={baseline:7,current:7,steps:[]};
const latest:MigrationPlan={baseline:7,current:9,steps:[
  {from:7,to:8,up(db){
    db.exec('ALTER TABLE sample ADD COLUMN score INTEGER NOT NULL DEFAULT 0');
    db.prepare('UPDATE sample SET score=?').run(41);
  }},
  {from:8,to:9,up(db){
    expect(version(db)).toBe(8);
    db.exec(index);
    db.exec('UPDATE sample SET score=score+1');
  }},
]};
const file='application.sqlite',backup='.migration-backup.sqlite';
const version=(db:Statements)=>db.prepare('PRAGMA user_version').get()?.user_version;
const row=(db:Statements)=>db.prepare('SELECT * FROM sample').get();
function scratch(){
  const root=mkdtempSync(join(tmpdir(),'sr-migrate-'));
  onTestFinished(()=>rmSync(root,{recursive:true,force:true}));
  return root;
}
async function seed(){
  const root=scratch();
  const db=await application(root,[v7],baseline);
  try{db.exec("INSERT INTO sample VALUES (1,'保留')");}finally{db.close();}
  return root;
}
function expectOriginal(path:string){
  const db=new DatabaseSync(path,{readOnly:true});
  try{
    expect(version(db)).toBe(7);
    expect(row(db)).toEqual({id:1,label:'保留'});
    expect(db.prepare('PRAGMA index_list(sample)').all()).toEqual([]);
  }finally{db.close();}
}

it('creates the latest layout directly, without running historical callbacks or backing up',async()=>{
  const root=scratch();
  const db=await application(root,[v8,index],latest);
  try{
    expect(version(db)).toBe(9);
    expect(db.prepare('PRAGMA index_list(sample)').get()?.name).toBe('by_score');
  }finally{db.close();}
  expect(readdirSync(root)).toEqual([file]);
});

it('upgrades 7 → 9 once, protects the old data, and holds the lock throughout backup',async()=>{
  const root=await seed();
  const pending=application(root,[v8,index],latest);
  await expect(application(root,[v8,index],latest)).rejects.toThrow('DATA_ROOT_BUSY');
  const db=await pending;
  try{
    expect(version(db)).toBe(9);
    expect(row(db)).toEqual({id:1,label:'保留',score:42});
  }finally{db.close();}
  const again=await application(root,[v8,index],latest);
  try{expect(row(again)?.score).toBe(42);}finally{again.close();}
  expectOriginal(join(root,backup));
  expect(readdirSync(root).sort()).toEqual([backup,file]);
});

it('runs only the outstanding step for an intermediate version',async()=>{
  const root=await seed();
  const db=await application(root,[v8],{...latest,current:8,steps:latest.steps.slice(0,1)});
  try{db.exec('UPDATE sample SET score=99');}finally{db.close();}
  const next=await application(root,[v8,index],latest);
  try{expect(row(next)?.score).toBe(100);}finally{next.close();}
  const copy=new DatabaseSync(join(root,backup),{readOnly:true});
  try{expect(version(copy)).toBe(8);expect(row(copy)?.score).toBe(99);}finally{copy.close();}
});

it('rolls back the entire chain on a late error, releases the lock and permits retry',async()=>{
  const root=await seed();
  const broken={from:8,to:9,up(db:Statements){
    db.exec(index);
    db.exec('DELETE FROM sample');
    throw Error('STEP_FAILED');
  }};
  await expect(application(root,[v8,index],{...latest,steps:[latest.steps[0]!,broken]})).rejects.toMatchObject({
    message:'DATABASE_MIGRATION_FAILED 8 -> 9',cause:{message:'STEP_FAILED'},
  });
  expectOriginal(join(root,file));
  expectOriginal(join(root,backup));
  const db=await application(root,[v8,index],latest);
  try{expect(row(db)?.score).toBe(42);}finally{db.close();}
});

it('rolls back a successful callback when the final index or column layout differs',async()=>{
  const root=await seed();
  for(const schema of [[v8],[v8,index.replace('score);','id);')],[v8.replace('DEFAULT 0','DEFAULT 1'),index]]){
    await expect(application(root,schema,latest)).rejects.toThrow('DATABASE_SCHEMA_MISMATCH');
    expectOriginal(join(root,file));
  }
});

it('rejects deferred foreign key violations before committing a new version',async()=>{
  const root=await seed();
  const child='CREATE TABLE child(parent INTEGER REFERENCES sample(id) DEFERRABLE INITIALLY DEFERRED);';
  const step={from:7,to:8,up(db:Statements):undefined{db.exec(child+'INSERT INTO child VALUES (2)');}};
  await expect(application(root,[v7,child],{baseline:7,current:8,steps:[step]})).rejects.toThrow('DATABASE_INTEGRITY');
  expectOriginal(join(root,file));
});

it('rejects incomplete, duplicated, reversed or skipping plans before touching the database',async()=>{
  const root=await seed();
  const first=latest.steps[0]!,last=latest.steps[1]!;
  const before=readFileSync(join(root,file));
  for(const steps of [[first],[first,first],[last,first],[{...first,to:9},last]]){
    await expect(application(root,[v8,index],{...latest,steps})).rejects.toThrow('INVALID_MIGRATION_PLAN');
  }
  expect(readFileSync(join(root,file))).toEqual(before);
  expect(readdirSync(root)).toEqual([file]);
});

it('blocks migration if the backup cannot be published and cleans up staging files',async()=>{
  const root=await seed();
  mkdirSync(join(root,backup));
  await expect(application(root,[v8,index],latest)).rejects.toThrow('DATABASE_BACKUP_FAILED');
  expectOriginal(join(root,file));
  expect(readdirSync(root).sort()).toEqual([backup,file]);
});

it('refuses downgrades before writing or creating a backup',async()=>{
  const root=scratch();
  (await application(root,[v8,index],latest)).close();
  const before=readFileSync(join(root,file));
  await expect(application(root,[v7],baseline)).rejects.toThrow('DATABASE_IDENTITY');
  expect(readFileSync(join(root,file))).toEqual(before);
  expect(existsSync(join(root,backup))).toBe(false);
});
