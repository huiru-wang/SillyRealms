import {randomUUID} from 'node:crypto';
import {reader} from '../run-data.js';
import type {HistoryEntry,FullEntry} from '../../agent/history.js';
import {ensure,pageSize,type ThreadHistory,type Anchor,type Row} from '../types.js';
import type {Store} from '../store/index.js';
import {project,visible} from './transcript.js';
import {effectiveRanges,closed,callsOf} from './boundary.js';

export function windowAt(s:Store,anchor:Anchor,signal:AbortSignal):ThreadHistory {
  signal.throwIfAborted();
  s.thread();
  const lastId=anchor.kind==='latest'?s.tip()?.entryId??null:anchor.entryId;
  const last=lastId?s.byId(lastId):undefined;
  const run=last && s.run(last.run_id);
  const end=last?.seq??0;
  const {summary,ranges}=effectiveRanges(s,end);
  const target=Object.freeze({threadId:s.target.threadId,throughEntryId:lastId});
  const prefix=randomUUID();
  const check=()=>{
    signal.throwIfAborted();
    if(lastId) ensure(s.present(lastId,end),'INVALID_WINDOW');
    else s.thread();
  };
  const frozen=(row:Row)=>last?.id===row.id?last:row;
  function read(effective:boolean,after:number,limit:number,publicOnly:boolean) {
    check();
    if(effective && last && (last.role==='toolResult'||callsOf(last).length)) closed(s,last);
    const items:FullEntry[]=[];
    for(const range of effective?ranges:[{start:1,end}]) {
      let seq=Math.max(range.start,after+1);
      while(seq<=range.end && items.length<limit) {
        const rows=s.page(seq,range.end,limit-items.length,effective);
        if(!rows.length) break;
        for(const row of rows) {
          const item=project(frozen(row),publicOnly,effective);
          if(item) items.push(item);
          seq=row.seq+1;
        }
      }
    }
    return items;
  }
  function* pages() {
    let after=0;
    while(after<end) {
      const items=read(true,after,32,false) as HistoryEntry[];
      if(!items.length) break;
      yield items;
      after=items.at(-1)!.seq;
    }
  }
  return {target,
    runData:namespace=>reader(s,run?.seq??0,prefix,check,namespace),
    effective(){check();return {pages:pages(),...(summary && {summary:structuredClone(summary)})};},
    reader:{
      recent(turns) {
        check();
        if(turns===0||!run) return [];
        const ids=s.list(run.seq+1,pageSize(turns)).map(r=>r.id);
        return visible(s.dialogue(ids,end).map(frozen));
      },
      run(id) {
        check();
        const found=id===run?.id?run:s.run(id);
        ensure(run && found.seq<=run.seq,'INVALID_RUN');
        return {status:found.status,stopReason:found.stop_reason,messages:visible(s.dialogue([id],end).map(frozen))};
      },
      page({view,cursor,limit=32}) {
        pageSize(limit);
        ensure(view==='effective'||view==='full','INVALID_VIEW');
        const key=prefix+':'+view+':';
        const after=cursor===undefined?0:Number(cursor.slice(key.length));
        ensure(cursor===undefined || cursor===key+after && Number.isSafeInteger(after) && after>0 && after<=end,'INVALID_CURSOR');
        const items=read(view==='effective',after,limit+1,true);
        const more=items.length>limit;
        if(more) items.pop();
        return {items,...(more && {cursor:key+items.at(-1)!.seq}),
          ...(!cursor && view==='effective' && summary && {summary:structuredClone(summary)})};
      },
    }};
}
