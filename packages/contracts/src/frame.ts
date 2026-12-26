import {z} from 'zod';
import {id,formal,temporary,direct} from './agent-ui.js';
import {runtimeConfig,storyExpansion,type StoryExpansion,type SessionRuntimeView} from './session.js';
import {uiSchema,type ComponentSource} from './stage.js';
import {eventEnvelope,type RunPage} from './session-events.js';

const active=z.strictObject({runId:id,status:z.enum(['running','stopping'])});
const base=z.strictObject({sessionId:id,title:z.string().nullable(),runtimeConfig,effectiveAgentId:id.nullable(),
  main:z.strictObject({threadId:z.literal('main'),tipEntryId:id.nullable(),latestRunId:id.nullable(),activeRun:active.nullable()})});
export const view=base.extend({ui:z.record(id,uiSchema)});
const prepared=view.extend({...storyExpansion.shape,observationEnabled:z.boolean(),uiErrors:z.array(z.strictObject({providerId:id,kind:z.enum(['source','style']),code:id}))});
function checkTarget<T extends {sessionId:string}>(result:T,id:string){
  if(result.sessionId!==id)throw Error('VIEW_TARGET');
  return result;
}
export const readView=(data:unknown,id:string)=>checkTarget(base.parse(data),id);
export const readPrepared=(data:unknown,id:string)=>checkTarget(prepared.parse(data),id);
export const protocol=7;
export type Locale='zh-CN'|'en'|'ja';
export type Theme={id:string;mode:string;colors:Record<string,string>;frame:string;host:string;reading?:string};
export type SourceFile=ComponentSource & {flat?:boolean;providerId:string;ownerKind:'plugin'|'world';ownerId:string;scope:string};
export type Draft={text:string;revision:number};
export type Recovery={id:string;text:string};
export type Surface={locale:Locale;theme?:Theme;api:string};
const target=z.strictObject({providerId:id,id,version:id});
const contribution=target.extend({kind:z.enum(['slot','rule'])});
export const layout=z.strictObject({side:z.enum(['left','right']),narrow:z.boolean(),open:z.boolean(),selected:z.string(),width:z.int().min(200).max(100000)});
export type SidebarLayout=z.infer<typeof layout>;
export type Contribution=z.infer<typeof contribution>;
export type StageUpdate={view:SessionRuntimeView};
const control=z.discriminatedUnion('type',[
  z.strictObject({type:z.literal('ui.locate'),target:target.nullable()}),
  z.strictObject({type:z.literal('ui.retry'),instance:z.uuid()}),
]);
const feedback=z.discriminatedUnion('type',[
  z.strictObject({type:z.literal('ui.located'),target,status:z.enum(['found','empty','closed','narrow'])}),
  z.strictObject({type:z.literal('ui.layout.changed'),layout}),
  z.strictObject({type:z.literal('ui.story.expanded'),key:storyExpansion.keyof(),expanded:z.boolean()}),
  z.strictObject({type:z.literal('ui.storyAfter.selected'),target}),
  z.strictObject({type:z.literal('ui.storyRunAside.selected'),target}),
  z.strictObject({type:z.literal('ui.instance.error'),instance:z.uuid(),target:contribution,phase:z.enum(['load','compile','render','stale','clear'])}),
]);
export type UIControl=z.infer<typeof control>;
export type Feedback=z.infer<typeof feedback>;
export type Boot=Surface&({kind:'session';storyExpansion:StoryExpansion;layouts:SidebarLayout[];storyAfterSelection?:string;storyRunAsideSelection?:string;draft:Draft;recoveries?:Recovery[];history:RunPage;stage:StageUpdate}
  |{kind:'settings'|'introduction';entry:string;files:SourceFile[];catalog?:readonly {id:string;path:string}[]});
export type Identity={providerId:string;scope:string;ownerKind:'plugin'|'world'|'platform';ownerId:string};
export type Controls<S>={signal?:S;progress?:(event:string,value:unknown)=>void};
export type Invoke<S>=<T>(scope:string,method:Method,input:unknown,controls?:Controls<S>)=>Promise<T>;
const thread=z.strictObject({threadId:id.optional()});
const run=thread.extend({runId:id});
const field=run.extend({key:id});
const mutable=field.extend({version:z.int().nonnegative().optional()});
const page={limit:z.int().positive().optional(),cursor:id.optional()};
// Keep original keys for World validation, including keys that record parsers strip.
const stateValue=z.custom<import('./stage.js').Json>(value=>z.json().safeParse(value).success);
const storedState=z.strictObject({scope:z.enum(['global','session'])});
const runState=z.strictObject({scope:z.literal('run'),threadId:z.literal('main').optional(),runId:id.optional()});
const group=z.strictObject({scope:id,scopeId:z.string()});
const addr=group.extend({key:id});
const change=addr.extend({ifMatch:z.strictObject({id,version:z.int().positive()}).optional()});
export const methods={
  'component.load':z.strictObject({providerId:id,id,path:id,version:id,instance:z.uuid(),contribution:contribution.optional()}),
  'component.release':z.strictObject({instance:z.uuid()}),
  'agent.run':formal,'agent.execute':temporary,'agent.complete':direct,
  'threads.create':z.strictObject({id}),'threads.get':z.strictObject({id}),'threads.delete':z.strictObject({id}),
  'threads.list':z.strictObject(page),'runs.query':thread.extend(page),'runs.get':run,'runs.delete':z.strictObject({threadId:id}),'usage':thread,'stop':run,
  'runData.get':field,'runData.set':mutable.extend({value:z.json()}),'runData.delete':mutable,
  'state.query':z.strictObject({target:z.union([storedState,runState]),paths:z.array(z.string()).optional()}),
  'state.update':z.strictObject({target:z.union([storedState,runState.extend({runId:id,expectedVersion:z.int().positive()})]),updates:z.array(z.strictObject({path:id,value:stateValue}))}),
  'plugin.get':addr,'plugin.list':group.extend(page),'plugin.set':change.extend({value:z.json(),sort:z.int().optional()}),'plugin.delete':change,
  'models.list':z.strictObject(page),'models.describe':z.strictObject({modelConfigId:id,operation:z.literal('tts')}),
  'media.image':z.record(z.string(),z.json()),'media.tts':z.record(z.string(),z.json()),
  'assets.write':z.strictObject({path:id,bytes:z.instanceof(ArrayBuffer)}),
  'recovery.save':z.strictObject({id,text:z.string().min(1)}),
  'recovery.clear':z.strictObject({id,revision:z.int().nonnegative().optional()}),
  'voice':z.strictObject({locale:id}),'voice.stop':z.strictObject({}),
};
export type Method=keyof typeof methods;
export const outgoing=z.discriminatedUnion('type',[
  z.strictObject({type:z.literal('call'),id,scope:id,method:z.enum(Object.keys(methods) as [Method,...Method[]]),input:z.unknown()}),
  z.strictObject({type:z.literal('abort'),id}),
  z.strictObject({type:z.literal('draft'),text:z.string(),revision:z.int().nonnegative()}),
  ...feedback.options,
  z.strictObject({type:z.literal('connected')}),
  z.strictObject({type:z.literal('content.height'),height:z.number().nonnegative()}),
  z.strictObject({type:z.literal('stage.escape')}),
  z.strictObject({type:z.literal('composer.anchor'),rect:z.strictObject({
    x:z.number().nonnegative(),y:z.number().nonnegative(),width:z.number().nonnegative(),height:z.number().nonnegative()
  }).nullable()}),
  z.strictObject({type:z.literal('frame-leaving')}),
]);
export const incoming=z.discriminatedUnion('type',[
  ...control.options,
  z.strictObject({type:z.literal('success'),id,data:z.unknown()}),
  z.strictObject({type:z.literal('failure'),id,message:z.string(),uncertain:z.boolean().optional()}),
  z.strictObject({type:z.literal('progress'),id,event:id,data:z.unknown()}),
  eventEnvelope.extend({type:z.literal('notification')}),
  z.strictObject({type:z.literal('stage'),data:z.strictObject({view})}),
  z.strictObject({type:z.literal('init'),data:z.unknown()}),
  z.strictObject({type:z.literal('disconnected')}),
]);
export type FrameRequest=z.infer<typeof outgoing>;
export type FrameReply=Exclude<z.infer<typeof incoming>,{type:'stage'}>|{type:'stage';data:StageUpdate};
