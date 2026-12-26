import type {PluginSource,PluginTranslations} from './plugins.js';
export type Node={id:string;name?:string;content:string;enabled?:boolean};
export type Choice={enabled?:false;variables?:false;context?:false;disabledTools?:string[];disabledSkills?:string[]};
export type Definition={version:1;id:string;name:string;plugins:Record<string,Choice>;instructions:Node[];
  context:{maxContextTokens:number;maxOutputTokens:number;summaryPrompt?:string}};
export type Provider={id:string;source:PluginSource;translations?:PluginTranslations;title:string;author?:string;variables:string[];context:boolean;hooks:string[];
  tools:{name:string;title:string;description:string}[];
  skills:{name:string;description:string;disableModelInvocation:boolean}[];
  enabled:boolean;failed?:boolean};

export function setChoice(d:Definition,id:string,value:Choice):Definition{
  const plugins={...d.plugins};
  const choice:Choice={};
  for(const k of ['enabled','variables','context'] as const)if(value[k]===false)choice[k]=false;
  for(const k of ['disabledTools','disabledSkills'] as const)if(value[k]?.length)choice[k]=[...value[k]].sort();
  if(Object.keys(choice).length)plugins[id]=choice;
  else delete plugins[id];
  return {...d,plugins:Object.fromEntries(Object.keys(plugins).sort().map(key=>[key,plugins[key]!]))};
}
