import type {Observation,Span} from '@sillyrealms/contracts/observation';
import type {RunRecorder} from './history.js';

// Keep business write failures visible to the original caller. Streaming updates
// are represented by the provider events and a single final message snapshot.
export function observeWrites(record:RunRecorder,trace:Observation):RunRecorder{
  function write<T>(node:Span,input:unknown,commit:()=>T){
    node.put('input',input);
    try{
      const result=commit();
      node.put('result',result);
      node.end();
      return result;
    }catch(error){node.fail(error);throw error;}
  }
  return {
    accept:input=>write(trace.begin('accept'),input,()=>record.accept(input)),
    assistant:input=>input.status==='streaming'?record.assistant(input):
      write(trace.begin('assistant'),input,()=>record.assistant(input)),
    toolResult:input=>write(trace.begin('toolResult'),input,()=>record.toolResult(input)),
    settle:input=>write(trace.begin('settle'),input,()=>record.settle(input)),
    compaction:cut=>record.compaction(cut),
    progress:(usage,checkpoint)=>record.progress(usage,checkpoint),
  };
}
