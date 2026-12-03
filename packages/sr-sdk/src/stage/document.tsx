import {useMemo} from 'react';
import {renderWorldDocument} from '../world-document/render.js';
import {useSRAssetBaseUrl} from '../asset-context.js';

export function WorldDocumentRenderer({content,density='reading',className}:{content:string;density?:'reading'|'chat';className?:string}) {
  const assetBaseUrl=useSRAssetBaseUrl();
  const rendered=useMemo(()=>renderWorldDocument(content,{profile:'document',assetBaseUrl}),[content,assetBaseUrl]);
  return <>{rendered.css&&<style>{rendered.css}</style>}<div data-sr-reading-root="" data-density={density} className={['sr-markdown',className].filter(Boolean).join(' ')} dangerouslySetInnerHTML={{__html:rendered.html}}/></>;
}
