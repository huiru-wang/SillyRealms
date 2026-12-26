import {Download} from 'lucide-react';
import {useTranslation} from 'react-i18next';
import {i18n} from '../../i18n/instance.js';
import {useRef,type ButtonHTMLAttributes,type AnchorHTMLAttributes,type InputHTMLAttributes,type Ref,type ReactNode} from 'react';
export type ButtonVariant='primary'|'secondary'|'ghost'|'text'|'tab';
export type ButtonSize='compact'|'standard'|'prominent';
type Appearance={variant?:ButtonVariant;intent?:'neutral'|'danger';size?:ButtonSize};
type Props=ButtonHTMLAttributes<HTMLButtonElement>&{ref?:Ref<HTMLButtonElement>}&Appearance&{icon?:ReactNode;children?:ReactNode;loading?:boolean|undefined;};
export function Button({children,icon,variant='secondary',intent='neutral',size='standard',loading=false,disabled,className='',type='button',...rest}:Props){
 return <button {...rest} type={type} disabled={disabled||loading} data-busy-label={loading&&!icon&&!!children||undefined} aria-busy={loading||undefined} className={'sr-button '+className} data-variant={variant} data-intent={intent} data-size={size}>
  {loading?<span className="sr-spinner" aria-hidden="true"/>:icon&&<span className="sr-button-icon" aria-hidden="true">{icon}</span>}<span className="sr-button-label">{children}</span>
  {variant==='tab'&&<span className="sr-tab-indicator" aria-hidden="true"/>}
 </button>;
}
export function IconButton({children,icon,variant='ghost',className='',inset=false,...props}:Omit<Props,'children'>&{'aria-label':string;children?:ReactNode;inset?:boolean}){
 return <Button {...props} variant={variant} className={'sr-icon-button '+className} data-inset={inset||undefined} icon={icon??children}/>;
}
export function ActionLink({children,variant='secondary',intent='neutral',size='standard',className='',...props}:AnchorHTMLAttributes<HTMLAnchorElement>&Appearance){
 return <a {...props} className={'sr-button '+className} data-variant={variant} data-intent={intent} data-size={size}>{children}</a>;
}
export function UploadButton({children,accept,onChange,disabled,loading,...props}:Omit<Props,'onChange'|'icon'>&Pick<InputHTMLAttributes<HTMLInputElement>,'accept'|'onChange'>){
  useTranslation();
 const input=useRef<HTMLInputElement>(null);
 const openPicker:ButtonHTMLAttributes<HTMLButtonElement>['onClick']=event=>{
  if(import.meta.env?.VITE_SR_ANDROID==='true' && event.nativeEvent.isTrusted)
    document.documentElement.dataset.srFilePicker=String(performance.now());
  input.current?.click();
 };
 const trigger={...props,icon:<Download size={16}/>,disabled,loading,onClick:openPicker};
 return <>{children==null
  ? <IconButton {...trigger} aria-label={props['aria-label']??i18n.t("common:chooseImportFile")}/>
  : <Button {...trigger}>{children}</Button>}
 <input ref={input} type="file" hidden disabled={disabled||loading} accept={accept} aria-label={props['aria-label']??i18n.t("common:chooseImportFile")} onChange={event=>{onChange?.(event);event.currentTarget.value='';}}/></>;
}

/** Compound rows lay out their own children and share the button interaction states. */
export function RowButton({className='',type='button',...props}:ButtonHTMLAttributes<HTMLButtonElement>){
 return <button {...props} type={type} className={'sr-row-button '+className}/>;
}
