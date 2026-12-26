import type {UIControl} from '@sillyrealms/contracts/frame';

const listeners=new Set<(control:UIControl)=>void>();
export const controls={
  receive(control:UIControl){for(const fn of listeners)fn(control);},
  subscribe(fn:(control:UIControl)=>void){listeners.add(fn);return ()=>{listeners.delete(fn);};},
};
