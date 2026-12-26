import {useTranslation} from 'react-i18next';
import { modelFacts } from './catalog.js';
import type { CatalogModel } from '../../client/model-types.js';
import styles from './ModelsPage.module.css';

export function ModelMetadata({ model }: { model: CatalogModel }) {
  const {t} = useTranslation('models');
  return <section className={styles.metadata} aria-label={t('modelParameters')}>
    <h3>{t('modelParameters')}</h3>
    <dl className={styles.modelSpecs} data-model-parameters>
      {modelFacts(model).map(fact => <div key={fact.field} data-model-field={fact.field}>
        <dt title={fact.field}>
          {fact.label}
          {fact.showField && fact.label !== fact.field && <code>{fact.field}</code>}
        </dt>
        <dd>
          <span>{fact.field==='api' && fact.value==='openai-completions' ? t('compatibleCompletions') : fact.value.trim() || t('notProvided')}</span>
          {fact.detail && <small>{fact.detail}</small>}
        </dd>
      </div>)}
    </dl>
  </section>;
}
