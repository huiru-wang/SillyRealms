import {ensure,type Compaction,type Row} from '../types.js';
import type {Store} from '../store/index.js';

export function callsOf(row:Row):{id:string;toolRef:{name:string;provider:string}}[] {
  return row.role==='assistant' && row.type==='message'?JSON.parse(row.ext_data).calls??[]:[];
}
export function closed(s:Store,last:Row) {
  ensure(last.type==='message' && last.status!=='streaming' && !callsOf(last).length,'INVALID_BOUNDARY');
  if(last.role==='toolResult') {
    const {assistantEntryId,order}=JSON.parse(last.ext_data).tool;
    const assistant=s.byId(assistantEntryId);
    ensure(assistant.run_id===last.run_id && callsOf(assistant).length===order+1 && assistant.seq+order+1===last.seq,'INVALID_BOUNDARY');
  }
}
export type Interval={start:number;end:number};
export function validate(s:Store,cut:Compaction,upper:number) {
  ensure(cut.coveredThroughEntryId && cut.summary.trim() && Number.isSafeInteger(cut.estimatedInput),'INVALID_BOUNDARY');
  const last=s.byId(cut.coveredThroughEntryId);
  closed(s,last);
  ensure(last.seq<=upper,'INVALID_BOUNDARY');
  const previous=s.priorBoundary(upper);
  ensure(!previous || previous.through!==null,'INVALID_BOUNDARY');
  const through=previous?.through??0;
  ensure(last.seq>through || (last.seq===through && previous?.retained && !cut.retainedInputEntryId),'INVALID_BOUNDARY');
  const kept=s.page(last.seq+1,upper,1,true)[0];
  ensure((kept?.id??null)===cut.firstKeptEntryId,'INVALID_BOUNDARY');
  const ranges:Interval[]=[];
  if(cut.retainedInputEntryId) {
    const input=s.byId(cut.retainedInputEntryId);
    ensure(input.type==='message' && input.role==='user' && input.run_id===last.run_id &&
      last.role==='toolResult' && input.seq<last.seq && (input.seq>through || previous?.retained===input.id)
      && kept && kept.run_id===input.run_id,'INVALID_BOUNDARY');
    ranges.push({start:s.retained(input.run_id,input.seq),end:input.seq});
  }
  return {ranges,start:last.seq+1};
}

export function effectiveRanges(s:Store,end:number) {
  const row=s.latest(end);
  if(!row) return {ranges:[{start:1,end}]};
  const cut:Compaction=JSON.parse(row.payload);
  const {ranges,start}=validate(s,cut,row.seq-1);
  ranges.push({start,end});
  return {summary:{...cut,entryId:row.id},ranges};
}
