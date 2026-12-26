import {liftSortable} from '../../../ui/components/ui/lift-sortable.js';

export function liftWorldTag(strip:HTMLElement,source:HTMLElement,names:string[],startX:number,startY:number){
  const drag=liftSortable(strip,source,startX,startY,'data-library-tag',row=>names.includes(row.dataset.libraryTag!));
  return {
    ...drag,
    drop(x:number,y:number,commit:(target:string,after:boolean)=>void){
      drag.drop(x,y,(target,after)=>commit(target.dataset.libraryTag!,after));
    },
  };
}
