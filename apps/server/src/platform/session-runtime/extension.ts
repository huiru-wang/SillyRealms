import type {RunCompletedContext,RunCompletedInput} from '@sillyrealms/contracts/hooks';
import type {Span} from '@sillyrealms/contracts/observation';
import type {RunDataReader,RunDataWriter} from '../threads/index.js';
import type {Target} from '@sillyrealms/contracts/session';
import type {ComponentDeclaration,ComponentSource,UIContribution} from '@sillyrealms/contracts/stage';
import type {CapabilityProvider} from '../agent/provider.js';
import type {BoundSkill} from '../skills/index.js';
export type Need = Readonly<{ includeVariables:boolean, includeContext: boolean, toolNames: readonly string[], skillNames?:readonly string[] }>
export type Binding = Readonly<{
  executionId: string
  threadId: string  // 本次会话操作已解析的公开 ID
  mode: 'run' | 'execute'
  signal: AbortSignal
  instanceSignal?:AbortSignal
  need: Need
  variablesRunData?: RunDataReader | RunDataWriter
  runData?: RunDataReader | RunDataWriter
}>
export type CompletedHook=(input:RunCompletedInput,ctx:Readonly<Omit<RunCompletedContext,'runData'|'signal'|'pluginData'> & {
  runData:RunDataWriter;signal:AbortSignal;span?:Span;
}>)=>unknown;
type UIResult={ui:UIContribution;styleFailed?:boolean}|undefined;
export interface Source {
  readonly id: string
  readonly title: string
  readonly kind?: 'world'|'plugin'
  readonly runDataNamespace?: string
  readonly tools: readonly { name: string, title: string, description: string }[]
  available(target: Target): boolean
  readUI?(target: Target, signal: AbortSignal): UIResult | Promise<UIResult>
  resourceVersion?(target:Target):string
  components?(target: Target, components: readonly ComponentDeclaration[], signal: AbortSignal): Promise<readonly ComponentSource[]>
  bind?(target: Target, execution: Binding): {
    skills?:Omit<BoundSkill,'signal'>[]
    hooks?: {'run.completed'?:CompletedHook}
    provider?: CapabilityProvider
    revision?: string | number
  }
}

export type HostHookContext=import('@sillyrealms/contracts/hooks').HookSession & Readonly<{
  signal:AbortSignal;captureError:boolean;runData?:RunDataWriter;
}>;
export type LifecycleHooks=import('@sillyrealms/contracts/hooks').NotificationHooks<HostHookContext>;
export type {HookInputs} from '@sillyrealms/contracts/hooks';
