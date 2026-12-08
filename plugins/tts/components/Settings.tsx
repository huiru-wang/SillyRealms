import React from 'react';
import {SR, useSRCapabilities, useSRPlugin} from '@sillyrealms/sdk';
import Playback from './Playback';
import useProfiles from './Profiles';
import useLabels from './Labels';

const empty = () => ({id:'', name:'', modelConfigId:'', providerId:'', modelId:'', options:{}});
const styles = `
.voice-settings {container-type:inline-size;color:var(--text);font:var(--font-14)/var(--line-body) var(--font-ui)}
.voice-layout,.voice-editor,.voice-saved {display:grid;min-width:0;gap:var(--space-3)}
.voice-layout {gap:var(--space-5)}
.voice-heading,.voice-actions {display:flex;align-items:center;flex-wrap:wrap;gap:var(--space-2)}
.voice-heading {justify-content:space-between}
.voice-heading h2 {margin:0;font-size:var(--font-16)}
.voice-editor fieldset {display:grid;gap:var(--space-3);margin:0;border:0;padding:0;min-width:0}
.voice-params {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--space-3)}
.voice-field,.voice-test {display:grid;align-content:start;min-width:0;gap:var(--space-2)}
.voice-editor .sr-input {width:100%;box-sizing:border-box}
.voice-saved {border-top:1px solid var(--stroke);padding-top:var(--space-4)}
.voice-list {display:grid;gap:var(--space-2)}
.voice-list button {display:grid;justify-content:stretch;text-align:start;white-space:normal;overflow-wrap:anywhere}
.voice-list small,.voice-empty {color:var(--text-secondary)}
.voice-empty {margin:0}
@container(max-width:34rem){.voice-params{grid-template-columns:minmax(0,1fr)}}
`;
export default function Settings() {
  const t = useLabels();
  const {kv} = useSRPlugin();
  const {models} = useSRCapabilities();
  const profiles = useProfiles();
  const [connections, setConnections] = React.useState([]);
  const [loading, setLoading] = React.useState(true);
  const [reload, setReload] = React.useState(0);
  const [draft, setDraft] = React.useState(empty);
  const [extensions, setExtensions] = React.useState('{}');
  const [text, setText] = React.useState(() => t('sample'));
  const [error, setError] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const busy = React.useRef(false);
  const [confirm, setConfirm] = React.useState(false);
  const [saved, setSaved] = React.useState(false);
  const form = React.useRef(null);
  React.useEffect(() => {
    const controller = new AbortController();
    (async () => {
      setLoading(true);
      setError('');
      const items = [];
      let cursor;
      do {
        const page = await models.list({task:'text-to-speech', limit:100, cursor, signal:controller.signal});
        items.push(...page.items);
        cursor = page.nextCursor;
      } while (cursor);
      if (!controller.signal.aborted) setConnections(items);
    })().catch(e => { if (!controller.signal.aborted) setError(e.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [models,reload]);

  const model = connections.find(m => m.id === draft.modelConfigId && m.providerId === draft.providerId && m.modelId === draft.modelId);
  const spec = model?.tts;
  const fields = spec?.parameters?.properties ?? {};
  const required = spec?.parameters?.required ?? [];
  const reference = spec?.probeInput === 'referenceAudio';
  const stale = !!draft.modelConfigId && !model;
  const format = [...(spec?.outputs.sync ?? []), ...(spec?.outputs.stream ?? [])].find(f => ['mp3','wav','ogg','opus','aac','flac'].includes(f.format));
  let extra;
  try { const parsed = JSON.parse(extensions || '{}'); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) extra = parsed; } catch {}
  const options = {...draft.options, ...(extra && Object.keys(extra).length ? {extensions:extra} : {}), ...(format && {output:{format:format.format}})};
  const valid = !!spec && !reference && !!format && !!extra && required.every(key => options[key] !== undefined);
  const current = {...draft, options};
  function select(profile) {
    const {extensions: ext, output: _output, ...rest} = profile.options ?? {};
    setDraft({...profile, options:rest});
    setExtensions(JSON.stringify(ext ?? {}, null, 2));
    setConfirm(false); setError(''); setSaved(false);
  }
  function openEditor(profile) {
    select(profile);
    form.current?.querySelector('input')?.focus();
  }
  function edit(patch) {setDraft(previous => ({...previous,...patch})); setSaved(false);}
  function setOption(key, value) {
    const next = {...draft.options};
    if (value === '') delete next[key]; else next[key] = value;
    edit({options:next});
  }
  function chooseModel(id) {
    const m = connections.find(row => row.id === id);
    const {extensions: ext, ...defaults} = m?.tts?.probe ?? {};
    edit({modelConfigId:id, providerId:m?.providerId ?? '', modelId:m?.modelId ?? '', options:defaults});
    setExtensions(JSON.stringify(ext ?? {}, null, 2));
  }
  async function persist(deleting) {
    if (busy.current) return;
    if (!deleting && (!valid || !draft.name.trim() || !form.current.reportValidity())) {setError(t('invalid'));return;}
    busy.current = true; setSaving(true); setError('');
    try {
      if (deleting) {await kv.delete('profile.' + draft.id); select(empty());}
      else {
        const id = draft.id || crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8,'0')).join('');
        const {modelConfigId,providerId,modelId} = draft;
        await kv.set('profile.' + id, {name:draft.name.trim(),modelConfigId,providerId,modelId,options});
        setDraft(previous => ({...previous,id})); setSaved(true);
      }
      await profiles.refresh();
    } catch (e) { setError(e.message); }
    finally {busy.current=false; setSaving(false);}
  }
  const field = (key, control) => <label className="voice-field"><span className="sr-field-caption">{t(key)}</span>{control}</label>;
  const param = (key, label) => {
    const schema = fields[key];
    if (!schema) return null;
    const attrs = {className:'sr-input',value:draft.options[key] ?? '',required:required.includes(key)};
    return field(label,schema.enum ?
      <select {...attrs} onChange={e => setOption(key,e.target.value)}><option value="">{t('choose')}</option>
        {schema.enum.map(item => <option key={item}>{item}</option>)}</select> :
      <input {...attrs} type={key === 'speed' ? 'number' : 'text'} min={schema.minimum} max={schema.maximum} step="any"
        onChange={e => setOption(key,key === 'speed' && e.target.value ? Number(e.target.value) : e.target.value)}/>);
  };
  const extFields = fields.extensions?.properties ?? {};
  const styleKey = Object.keys(extFields).find(key => extFields[key]?.properties?.style);
  const styleRequired = styleKey && extFields[styleKey].required?.includes('style') && required.includes('extensions');
  const styleValue = extra?.[styleKey]?.style ?? '';
  return <div className="voice-settings"><style>{styles}</style>
    {(error || profiles.error) && <SR.ErrorNotification message={error || profiles.error}/>}
    <div className="voice-layout">
      <section className="voice-editor" aria-labelledby="voice-editor-title">
        <div className="voice-heading"><h2 id="voice-editor-title">{t('parameters')}</h2></div>
        <form ref={form} onInvalid={() => setError(t('invalid'))}>
          <fieldset disabled={saving}>
            <div className="voice-params">
              {field('name',<input className="sr-input" required value={draft.name} onChange={e => edit({name:e.target.value})}/>)}
              {field('model',<select className="sr-input" required value={stale ? 'stale' : draft.modelConfigId} onChange={e => chooseModel(e.target.value)}>
                <option value="">{t(loading ? 'loading' : 'choose')}</option>
                {stale && <option value="stale" disabled>{t('missing')} · {draft.modelId}</option>}
                {connections.map(m => <option key={m.id} value={m.id}>{m.name} · {m.providerId} / {m.modelId}</option>)}
              </select>)}
              {param('voiceId','voice')}{param('language','language')}{param('speed','speed')}
            </div>
            {!loading && !connections.length && <small>{t('noModels')}</small>}
            {reference && <small>{t('reference')}</small>}
            {styleKey && field('style',<textarea className="sr-input" rows={2} required={styleRequired} value={styleValue}
              onChange={e => {setExtensions(JSON.stringify({...extra,[styleKey]:{...extra?.[styleKey],style:e.target.value}},null,2));setSaved(false);}}/>)}
            {fields.extensions && !reference && <details><summary>{t('options')}</summary>
              <textarea aria-label={t('options')} className="sr-input" rows={4} value={extensions} aria-invalid={!extra}
                onChange={e => {setExtensions(e.target.value);setSaved(false);}}/></details>}
            <div className="voice-test">{field('test',<textarea className="sr-input" rows={3} value={text} onChange={e => setText(e.target.value)}/>)}
              <Playback draft={current} text={text} disabled={!valid || (styleRequired && !styleValue.trim())}/>
            </div>
            <div className="voice-actions"><button type="button" className="sr-button" data-variant="primary"
              disabled={!valid} onClick={() => void persist(false)}>{t('save')}</button>
              {draft.id && <button type="button" className="sr-button" data-intent="danger"
                onClick={() => confirm ? void persist(true) : setConfirm(true)}>{t(confirm ? 'confirm' : 'remove')}</button>}
              {confirm && <button type="button" className="sr-button" onClick={() => setConfirm(false)}>{t('cancel')}</button>}
              {saved && <span role="status">{t('saved')}</span>}
            </div>
          </fieldset>
        </form>
        {(!connections.length || error || profiles.error) && <button className="sr-button" type="button" disabled={loading}
          onClick={() => {setReload(n => n+1);void profiles.refresh();}}>{t('refresh')}</button>}
      </section>
      <section className="voice-saved" aria-labelledby="voice-saved-title">
        <div className="voice-heading">
          <h2 id="voice-saved-title">{t('savedProfiles')}</h2>
          <button type="button" className="sr-button" disabled={saving} onClick={() => openEditor(empty())}>{t('create')}</button>
        </div>
        <div className="voice-list" aria-busy={profiles.loading}>
          {profiles.items.map(profile => <button type="button" className="sr-button" key={profile.id}
            aria-pressed={profile.id === draft.id} disabled={saving} onClick={() => openEditor(profile)}>
            <strong>{profile.name}</strong>
            <small>{[profile.providerId, profile.modelId, profile.options?.voiceId].filter(Boolean).join(' · ')}</small>
          </button>)}
          {!profiles.items.length && !profiles.error && <p className="voice-empty">{t(profiles.loading ? 'loading' : 'emptyProfiles')}</p>}
        </div>
      </section>
    </div>
  </div>;
}
