import type {MessageRule} from '@sillyrealms/contracts/stage';
export type {MessageRule};
export type MessageMatch={start:number;end:number;ruleId:string;replacement:MessageRule['replacement'];match:string;groups:Array<string|undefined>;namedGroups:Record<string,string|undefined>};
