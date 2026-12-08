import './inline-root.css';
import {bindDocumentTouch} from './document-touch';
import {WorldDocumentRenderer} from '@sillyrealms/sdk/world-document';
import {SRAssetProvider} from '../../../../packages/sr-sdk/src/asset-context';
import type {FrameRoot} from './frame-contract';

export function documentRoot(root: Extract<FrameRoot,{kind:'document'}>, channel: MessagePort, signal: AbortSignal) {
  bindDocumentTouch(channel,signal);
  return <SRAssetProvider baseUrl={root.assetBaseUrl}><div onClick={event => {
    const link = (event.target as Element).closest('a[href]');
    if (!link) return;
    event.preventDefault();
    const href = link.getAttribute('href')!;
    if (href.startsWith('#')) {
      try { document.getElementById(decodeURIComponent(href.slice(1)))?.scrollIntoView(); } catch { /* Invalid fragment. */ }
    } else channel.postMessage({type:'external-link', href});
  }}>
    <WorldDocumentRenderer content={root.content} showStyleWarning={root.showStyleWarning}/>
  </div></SRAssetProvider>;
}
