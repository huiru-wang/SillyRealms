import { useTranslation } from 'react-i18next';

export function Loading({ text, fill = false }: { text?: string; fill?: boolean }) {
  const { t } = useTranslation('common');
  return <div className="loading-panel" data-fill={fill || undefined} role="status">
    <span className="sr-spinner" aria-hidden="true" />
    {text ?? t('loading')}
  </div>;
}
