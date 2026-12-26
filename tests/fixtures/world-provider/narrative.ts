import {readFileSync} from 'node:fs';
export const narrative=JSON.parse(readFileSync(new URL('../../../distribution/sources/agents/narrative.json',import.meta.url),'utf8')) as {
  id:string; name:string; instructions:{id:string;content:string;name?:string;enabled?:boolean}[];
  version:1;plugins:Record<string,never>;context:{maxContextTokens:number;maxOutputTokens:number;summaryPrompt:string};
};
