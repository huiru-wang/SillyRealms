import {useState} from 'react';
import {ChevronRight} from 'lucide-react';
import css from './Trace.module.css';

type Branch={value:object;label:string;depth:number};
function Group({value,label,depth}:Branch){
  const [open,setOpen]=useState(depth<8);
  const array=Array.isArray(value);
  const [left,right]=array?['[',']']:['{','}'];
  const count=array?value.length:Object.keys(value).length;
  if(!count)return <>{label}{left}{right}</>;
  return <>
    {depth===0?left:<button type="button" className={css.fold} aria-expanded={open} onClick={()=>setOpen(!open)}>
      <ChevronRight size={13}/>
      {label}{left}{!open&&<span> … {count} {right}</span>}
    </button>}
    {open&&<>
      {Object.entries(value).map(([key,item],i)=>{
        const prefix=array?'':JSON.stringify(key)+': ';
        return <span className={css.member} key={key}>
          {item!==null&&typeof item==='object'?<Group value={item} label={prefix} depth={depth+1}/>:prefix+JSON.stringify(item)}
          {i<count-1?',':''}
        </span>;
      })}
      {right}
    </>}
  </>;
}

export function JsonView({value}:{value:unknown}){
  return <pre className={css.payload}>{value!==null&&typeof value==='object'?
    <Group value={value} label="" depth={0}/>:JSON.stringify(value)}</pre>;
}
