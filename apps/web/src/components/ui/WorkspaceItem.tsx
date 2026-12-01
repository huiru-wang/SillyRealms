import {Link,type LinkProps} from 'react-router-dom';

/** A library item opens a route. Only a split workspace shows its active row. */
export function WorkspaceItem({selected,...props}:LinkProps&{selected:boolean}){
 return <Link {...props} className="sr-workspace-item" aria-current={selected?'page':undefined}/>;
}
