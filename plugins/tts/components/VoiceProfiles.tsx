import React from 'react';
import {SR} from '@sillyrealms/sdk';
import useProfiles from './Profiles';
import useLabels from './Labels';

export default function VoiceProfiles({value, onChange, children}) {
  const {items, loading, error, refresh} = useProfiles();
  const t = useLabels();
  const choices = items.map(({id,name}) => ({id,name}));
  const missing = value && !loading && !choices.some(row => row.id === value);
  return <>
    {error && <SR.ErrorNotification message={error}/>}
    {typeof children === 'function' ? children({items:choices, loading, error, refresh}) :
      <label className="sr-field"><span className="sr-field-caption">{t('profiles')}</span>
        <select className="sr-input" value={value ?? ''} onChange={e => onChange?.(e.target.value || null)}>
          <option value="">{loading ? t('loading') : t('choose')}</option>
          {missing && <option value={value} disabled>{t('missing')}</option>}
          {choices.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
      </label>}
    {error && !children && <button className="sr-button" onClick={refresh}>{t('refresh')}</button>}
  </>;
}
