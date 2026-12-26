import type {WriteResult,RunStateTarget,RunWriteResult,StateWriteTarget,useSRState} from './index.js';

type Assert<T extends true>=T;
type Stored=WriteResult<{scope:'session'}>;
type Run=RunStateTarget & {runId:string;expectedVersion:number};
type HookWrite=Awaited<ReturnType<ReturnType<typeof useSRState<RunStateTarget>>['set']>>;

export type StateChecks=[
  Assert<'statePath' extends keyof Stored?true:false>,
  Assert<RunStateTarget extends StateWriteTarget?false:true>,
  Assert<Omit<Run,'runId'> extends StateWriteTarget?false:true>,
  Assert<Omit<Run,'expectedVersion'> extends StateWriteTarget?false:true>,
  Assert<WriteResult<Run> extends RunWriteResult?true:false>,
  Assert<HookWrite extends RunWriteResult?true:false>
];
