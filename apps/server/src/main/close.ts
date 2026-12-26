export function lifecycle(){
  const controller=new AbortController();
  const pending=new Set<Promise<unknown>>();
  const cleanup:(()=>void|Promise<void>)[]=[];
  let closing:Promise<void>|undefined;
  async function drain(){
    controller.abort();
    const errors=[];
    for(const fn of cleanup.reverse()){
      try{await fn();}catch(error){errors.push(error);}
    }
    if(errors.length)throw new AggregateError(errors,'CLOSE_FAILED');
  }
  return {signal:controller.signal,own:(dispose:()=>void|Promise<void>)=>{cleanup.push(dispose);},
    track<T>(task:Promise<T>){
      pending.add(task);
      const remove=()=>pending.delete(task);
      void task.then(remove,remove);
      return task;
    },
    async finish(){while(pending.size)await Promise.allSettled(pending);},
    close(){return closing??=drain();}};
}
