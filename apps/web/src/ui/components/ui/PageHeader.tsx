import type {ReactNode} from 'react';
import {SidebarToggle} from './SidebarToggle.js';
export function PageHeader({title,titleHint,description,actions,className='',identityClassName=''}:{title:string;titleHint?:string;description?:string;actions?:ReactNode;className?:string|undefined;identityClassName?:string|undefined}){
 return <header className={'sr-page-header '+className} data-page-header>
  <div className={'sr-page-title '+identityClassName}><SidebarToggle/><h1 title={titleHint}>{title}</h1></div>
  {actions&&<div className="sr-page-actions">{actions}</div>}
  {description&&<p className="sr-page-description">{description}</p>}
 </header>;
}
