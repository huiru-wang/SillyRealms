import {WorldDocumentRenderer as DocumentContent} from '../world-document/WorldDocumentRenderer.js';

export function WorldDocumentRenderer(props: {content:string; density?:'reading'|'chat'; className?:string}) {
  return <DocumentContent {...props} showStyleWarning={false}/>;
}
