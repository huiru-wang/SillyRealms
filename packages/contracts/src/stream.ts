import type {RunUsage,RunEvent,SessionEventData} from './session-events.js';
export type Accepted={sessionId:string,threadId:string,runId:string,userEntryId:string,tipEntryId:string}
export type AgentPhase = 'run.delta' | 'run.tool' | 'run.summarizing' | 'run.summarized' | 'run.usage'
export type AgentProgress<Id extends string | null = string | null> = {
  [N in AgentPhase]: { event: N, data: Partial<RunEvent> & (
    N extends 'run.summarized' ? { entryId: Id } : Omit<SessionEventData[N], keyof RunEvent>
  ) }
}[AgentPhase]
export type TextResult = { text: string, finishReason: 'stop' | 'length', usage: RunUsage }
export type RunResult = { runId: string, threadId: string, text: string, usage: RunUsage } & (
  | { status: 'completed', stopReason: null }
  | { status: 'stopped', stopReason: string }
)
