import type {Runtime} from '@sillyrealms/sdk/runtime';
import type {SessionCommand,CommandText} from '@sillyrealms/sdk';
import type {Locale} from '@sillyrealms/contracts/frame';
export function label(value:CommandText|undefined,lang:Locale){
  return typeof value==='string'?value:value?.translations?.[lang]??value?.default??'';
}
export type PanelId='usage'|'status';
type SystemCommand={group:'system';ownerId:'platform';item:Omit<SessionCommand,'execute'|'id'>&{id:PanelId}};
export function systemCommands(translate:(key:PanelId|'usageHint'|'statusHint')=>string):SystemCommand[]{
  return (['usage','status'] as const).map(id=>({group:'system',ownerId:'platform',item:{id,title:translate(id),description:translate(id==='usage'?'usageHint':'statusHint')}}));
}
type ExtensionCommand={group:'plugin'|'world';ownerId:string;item:SessionCommand;execute:(text:string,signal:AbortSignal)=>Promise<void>;controller:AbortController};
export type Command=SystemCommand|ExtensionCommand;
export function commands(onChange:()=>void){
  let list:ExtensionCommand[]=[];
  const register:Runtime['register']=(owner,item,execute)=>{
    if(owner.ownerKind==='platform')throw Error('PACKAGE_REQUIRED');
    if(!/^[a-z][a-z0-9_-]*$/.test(item.id)||!label(item.title,'zh-CN')||typeof item.execute!=='function'||list.some(c=>c.item.id===item.id))throw Error('INVALID_COMMAND');
    const entry={group:owner.ownerKind,ownerId:owner.ownerId,item,execute,controller:new AbortController()};
    list=[...list,entry];onChange();
    return ()=>{list=list.filter(c=>c!==entry);entry.controller.abort();onChange();};
  };
  return {register,read:()=>list};
}

// Acceptance ends at dispatch. Only the registration owns the task lifetime.
export function dispatchCommand(command:ExtensionCommand,args:string,report:Runtime['report']){
  const {signal}=command.controller;
  if(signal.aborted)return false;
  void Promise.resolve().then(()=>{
    if(!signal.aborted)return command.execute(args,signal);
  }).catch(error=>{
    if(!signal.aborted)report(error);
  });
  return true;
}

export function isCommandDraft(text:string) { return text.startsWith('/') && !text.startsWith('//'); }

export function parseCommand(text:string, entries:readonly Command[], locale:Locale, savedArgs:string) {
  if (!isCommandDraft(text)) return {matches:[],query:'',args:'',editingArgs:false};
  const head = text.slice(0,text.length - savedArgs.length);
  // Separate a slash-leading argument from the command without turning it into an escaped // draft.
  const input = savedArgs.startsWith('/') && head.endsWith(' ') ? head.slice(0,-1) : head;
  let length = 0;
  let matches:Command[] = [];
  for (const entry of entries) {
    const heads = ['/'+entry.item.id,'/'+label(entry.item.title,locale)];
    for (const head of heads) {
      if (head.length < length || input.slice(0,head.length).toLocaleLowerCase(locale) !== head.toLocaleLowerCase(locale)) continue;
      if (input.length > head.length && !/\s/u.test(input[head.length]!)) continue;
      if (head.length > length) { matches = []; length = head.length; }
      if (!matches.includes(entry)) matches.push(entry);
    }
  }
  if (length) return {matches,query:input.slice(1,length),args:input.slice(length + 1) + savedArgs,editingArgs:input.length > length};

  const fragment = input.slice(1);
  const boundary = fragment.search(/\s/u);
  const normalized = fragment.toLocaleLowerCase(locale);
  // Allow partial localized titles such as "/Action su" while typing a command.
  const partialTitle = boundary > 0 && entries.some(entry =>
    label(entry.item.title,locale).toLocaleLowerCase(locale).startsWith(normalized));
  if (boundary < 0 || partialTitle) return {matches,query:fragment,args:savedArgs,editingArgs:false};
  const args = boundary === 0 ? fragment : fragment.slice(boundary + 1);
  return {matches,query:fragment.slice(0,boundary),args:args + savedArgs,editingArgs:false};
}

export function resolveCommand(matches:Command[],query:string,token?:string){
  // Only explicitly chosen extensions own editor chips, even if their ID is also built in.
  if(token)return matches.find(c=>c.group!=='system'&&'/'+c.item.id===token);
  return matches.find(c=>c.group==='system'&&c.item.id===query.toLowerCase())??
    (matches.length===1?matches[0]:undefined);
}
