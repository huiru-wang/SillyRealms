import {useContext,useLayoutEffect, useMemo, useRef} from 'react';
import {useTranslation} from 'react-i18next';
import {ErrorNotification} from '../error-notification.js';
import {ResourceOriginContext,useSRAssetBaseUrl} from '../asset-context.js';
import {localizeDocumentTasks, renderWorldDocument} from './render.js';

export function WorldDocumentRenderer({content, title, density='reading', className='', showStyleWarning=true}: {
  content: string; title?: string; density?: 'reading' | 'chat'; className?: string; showStyleWarning?: boolean;
}) {
  const {t, i18n} = useTranslation('stage');
  const assetBaseUrl = useSRAssetBaseUrl();
  const origin=useContext(ResourceOriginContext);
  const element = useRef<HTMLDivElement>(null);
  const rendered = useMemo(() => renderWorldDocument(content, {profile:'document', assetBaseUrl,origin}), [content, assetBaseUrl,origin]);
  useLayoutEffect(() => {
    if (element.current) localizeDocumentTasks(element.current, t('document.taskComplete'), t('document.taskIncomplete'));
  }, [rendered, t, i18n.resolvedLanguage]);
  return <>
    {rendered.assetErrors.length > 0 && <ErrorNotification message={t('document.invalidAsset')+' · '+rendered.assetErrors.join('；')}/>}
    {showStyleWarning && rendered.removedStyles && <ErrorNotification message={t('document.stylesHidden')}/>}
    {rendered.css && <style>{rendered.css}</style>}
    <div ref={element} aria-label={title} className={'sr-markdown '+className} data-sr-reading-root="" data-density={density}
      dangerouslySetInnerHTML={{__html:rendered.html}}/>
  </>;
}
