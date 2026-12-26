import type {Storage} from '../../../infra/sqlite/connection.js';
import {statements} from './sql.js';
import {entries} from './entries.js';
import {catalog,runs} from './runs.js';
import {ensure,id,type ThreadRef} from '../types.js';
import {runData,dataRows} from './run-data.js';

export function store(storage:Storage) {
  const sql=statements(storage);
  return {...catalog(sql),transaction:sql.transaction,at(t:ThreadRef){
    const target=Object.freeze({sessionId:id(t.sessionId),threadId:id(t.threadId)});
    const records=runs(sql,target);
    return {...records,...entries(sql,target),target,transaction:sql.transaction,
      dataRows:dataRows(sql,target),
      data:(runId:string,namespace:string,through=Number.MAX_SAFE_INTEGER)=>runData(sql,()=>{
        ensure(records.run(runId).seq<=through,'INVALID_RUN');
      },runId,id(namespace))};
  }};
}
export type Store=ReturnType<ReturnType<typeof store>['at']>;
