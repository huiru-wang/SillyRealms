import {closeSync,existsSync,lstatSync,mkdirSync,openSync,readFileSync,readdirSync,readSync,unlinkSync,writeFileSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {openDatabase} from './connection.js';
import {checkIntegrity,migrate,validatePlan,type MigrationPlan} from './migrate.js';
export type {MigrationPlan} from './migrate.js';

const id=0x53525633;
function identify(path:string,plan:MigrationPlan){
  if(!lstatSync(path).isFile())throw Error('INVALID_DATABASE');
  const fd=openSync(path,'r');
  try {
    const header=Buffer.alloc(100);
    const size=readSync(fd,header);
    const version=header.readUInt32BE(60);
    if(size!==100||header.readUInt32BE(68)!==id||version<plan.baseline||version>plan.current)
      throw Error('DATABASE_IDENTITY');
  }finally{closeSync(fd);}
}
function claim(root:string){
  const path=join(root,'.sr-v3.pid');
  if(existsSync(path)){
    if(!lstatSync(path).isFile())throw Error('DATA_ROOT_BUSY');
    const pid=Number(readFileSync(path,'utf8'));
    if(!Number.isSafeInteger(pid)||pid<=0)throw Error('DATA_ROOT_BUSY');
    try {process.kill(pid,0);throw Error('DATA_ROOT_BUSY');}
    catch(error){if((error as NodeJS.ErrnoException).code!=='ESRCH')throw Error('DATA_ROOT_BUSY');}
    unlinkSync(path);
  }
  writeFileSync(path,String(process.pid),{flag:'wx',mode:0o600});
  return ()=>unlinkSync(path);
}
export async function application(root:string,schemas:readonly string[],plan:MigrationPlan){
  if(!isAbsolute(root))throw Error('INVALID_DATA_ROOT');
  validatePlan(plan);
  mkdirSync(root,{recursive:true,mode:0o700});
  const file='application.sqlite',path=join(root,file);
  const names=readdirSync(root);
  const fresh=!names.includes(file);
  if(fresh&&names.some(name=>name!=='.sr-v3.pid'))throw Error('FOREIGN_DATA_ROOT');
  if(!fresh)identify(path,plan);
  const release=claim(root);
  try {
    if(fresh===existsSync(path))throw Error('DATA_ROOT_BUSY');
    const db=openDatabase({root,file});
    try {
      if(fresh)db.transaction(()=>{
        for(const schema of schemas)db.exec(schema);
        db.exec('PRAGMA application_id='+id+'; PRAGMA user_version='+plan.current);
        checkIntegrity(db);
      });
      else {
        const version=db.prepare('PRAGMA user_version').get()?.user_version;
        if(db.prepare('PRAGMA application_id').get()?.application_id!==id||
          typeof version!=='number'||version<plan.baseline||version>plan.current)throw Error('DATABASE_IDENTITY');
        if(version<plan.current)await migrate(db,root,schemas,plan,version);
        else {
          checkIntegrity(db);
          const actual=new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(row=>row.name));
          for(const [,name] of schemas.join('\n').matchAll(/CREATE TABLE (?:IF NOT EXISTS )?(\w+)/gi))
            if(!name||!actual.has(name))throw Error('DATABASE_INCOMPLETE');
        }
      }
      let closed=false;
      return {exec:db.exec,prepare:db.prepare,transaction:db.transaction,
        close(){if(closed)return;closed=true;try{db.close();}finally{release();}}};
    }catch(error){db.close();throw error;}
  }catch(error){release();throw error;}
}
