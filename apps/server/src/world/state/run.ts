import {StateValidationError,validateStateValue,validateStateJson,type StateDefinition,type Json} from '../content/state-validation.js';

import {parseStatePath,readSnapshotPath,prepareStatePatch} from './paths.js';

export type Values=Record<string,Json>;
export function snapshot(raw:unknown,fields?:readonly StateDefinition[]):Values{
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).length!==1||!Object.hasOwn(raw,'values'))
    throw new StateValidationError('INVALID_STATE','run');
  const values=(raw as {values:unknown}).values;
  if(!values||typeof values!=='object'||Array.isArray(values))throw new StateValidationError('INVALID_STATE','run');
  if(fields){
    if(Object.keys(values).length!==fields.length)throw new StateValidationError('STATE_SCHEMA_MISMATCH','run');
    for(const field of fields){
      if(!Object.hasOwn(values,field.id))throw new StateValidationError('STATE_NOT_FOUND','run',field.id);
      validateStateValue(field,(values as Values)[field.id],field.id,'run');
    }
  }else validateStateJson(values,-1,'run');
  return values as Values;
}

function invalid(path:string):never{throw new StateValidationError('INVALID_STATE_PATH','run',path);}
export function fieldsOf(values:Values,paths=Object.keys(values)){
  return paths.map(path=>{
    const value=readSnapshotPath(values,parseStatePath(path,'run'),()=>invalid(path));
    return {path,value:value??null,exists:value!==undefined};
  });
}

// Check against the original shape. Only validate final roots after merging siblings.
export function patchRun(values:Values,updates:{path:string;value:unknown}[],definition:(id:string)=>StateDefinition|undefined){
  const edits=new Map<string,Json>();
  const seen=new Set<string>(),ancestors=new Set<string>();
  for(const {path,value} of updates){
    const parts=parseStatePath(path,'run');
    for(let i=1;i<parts.length;i++){
      const prefix=JSON.stringify(parts.slice(0,i));
      if(seen.has(prefix))invalid(path);
      ancestors.add(prefix);
    }
    const token=JSON.stringify(parts);
    if(seen.has(token)||ancestors.has(token))invalid(path);
    seen.add(token);
    if(readSnapshotPath(values,parts,()=>invalid(path))===undefined)
      throw new StateValidationError('STATE_NOT_FOUND','run',path);
    validateStateJson(value,0,'run',path);
    const [root,...nested]=parts;
    if(!nested.length){edits.set(root,value);continue;}
    if(!edits.has(root))edits.set(root,structuredClone(values[root]!));
    let container=edits.get(root) as Values;
    for(const segment of nested.slice(0,-1))container=container[segment] as Values;
    container[nested.at(-1)!]=value;
  }
  let result=values;
  for(const [root,value] of edits){
    const field=definition(root);
    if(!field)throw new StateValidationError('STATE_NOT_FOUND','run',root);
    result=prepareStatePatch(result,{run:[field]},'run',{path:root,value}).snapshot;
  }
  return result;
}
