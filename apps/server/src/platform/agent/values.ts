export type Json = string | number | boolean | null | readonly Json[] | JsonObject;
export type JsonObject = { readonly [name:string]:Json };

export function freeze<T>(value:T): T {
  if(value && typeof value==='object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for(const child of Object.values(value)) freeze(child);
  }
  return value;
}

// Check descriptors before traversing values. Never invoke an extension's getters or toJSON.
export function copyJson<T>(input:T):T {
  const active = new Set<object>();
  function visit(value:unknown):void {
    if(value===null || typeof value==='string' || typeof value==='boolean' || Number.isFinite(value)) return;
    if(typeof value!=='object' || active.has(value)) throw Error('INVALID_DATA');
    active.add(value);
    const array=Array.isArray(value);
    if(array ? Object.keys(value).length!==value.length :
       ![null,Object.prototype].includes(Object.getPrototypeOf(value))) throw Error('INVALID_DATA');
    for(const key of Reflect.ownKeys(value)) {
      if(array && key==='length') continue;
      const desc=Object.getOwnPropertyDescriptor(value,key)!;
      if(typeof key!=='string' || ['constructor','prototype','__proto__'].includes(key)
        || !desc.enumerable || !('value' in desc)) throw Error('INVALID_DATA');
      visit(desc.value);
    }
    active.delete(value);
  }
  visit(input);
  return freeze(structuredClone(input));
}

export function safeCode(error:unknown, fallback:string) {
  return error instanceof Error && /^[A-Z][A-Z0-9_]*$/.test(error.message) ? error.message : fallback;
}

export async function cancellable<T>(signal:AbortSignal,fn:()=>T|Promise<T>):Promise<T> {
  signal.throwIfAborted();
  let cancel!:()=>void;
  const stop=new Promise<never>((_,reject)=>{
    cancel=()=>reject(new Error('RUN_STOPPED'));
    signal.addEventListener('abort',cancel,{once:true});
  });
  try { return await Promise.race([stop,Promise.resolve().then(()=>{signal.throwIfAborted();return fn()})]); }
  finally { signal.removeEventListener('abort',cancel); }
}
