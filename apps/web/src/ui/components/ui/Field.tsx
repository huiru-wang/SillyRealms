import {cloneElement,useId,type ReactElement,type InputHTMLAttributes,type TextareaHTMLAttributes,type HTMLAttributes,type Ref} from 'react';
type ControlProps={id?:string;'aria-describedby'?:string|undefined;'aria-invalid'?:boolean};
export function Field({label,description,error,children,width}:{width?:'number'|'name'|'secret'|'url'|'summary';label:string;description?:string;error?:string|undefined;children:ReactElement<ControlProps>}){
 const generated=useId(),id=children.props.id??generated;
 const described=[children.props['aria-describedby'],description?id+'-description':null,error?id+'-error':null].filter(Boolean).join(' ')||undefined;
 return <div className="sr-field" data-width={width}><label className="sr-field-caption" htmlFor={id}>{label}</label>{cloneElement(children,{id,'aria-describedby':described,'aria-invalid':!!error})}{description&&<p id={id+'-description'} className="sr-field-description">{description}</p>}{error&&<span className="sr-field-error" role="alert" id={id+'-error'}>{error}</span>}</div>;
}
export function Input({className='',...props}:InputHTMLAttributes<HTMLInputElement>&{ref?:Ref<HTMLInputElement>}){return <input {...props} className={'sr-input '+className}/>;}
export function Textarea({className='',...props}:TextareaHTMLAttributes<HTMLTextAreaElement>&{ref?:Ref<HTMLTextAreaElement>}){return <textarea {...props} className={'sr-input sr-textarea '+className}/>;}
export function Panel({className='',...props}:HTMLAttributes<HTMLElement>){return <section {...props} className={'sr-panel '+className}/>;}
export function Badge({intent='neutral',overflow,className,...props}:HTMLAttributes<HTMLSpanElement>&{intent?:'neutral'|'success'|'danger'|'warning';overflow?:'wrap'|'truncate'}){
  return <span {...props} className={['sr-badge',className].filter(Boolean).join(' ')} data-intent={intent} data-overflow={overflow}/>;
}
