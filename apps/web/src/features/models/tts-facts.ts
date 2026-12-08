import {i18n} from '../../i18n/instance.ts';
import {formatNumber} from '../../i18n/format.ts';
import type {ModelFact} from './catalog.ts';
import type {SpeechSpec, ParameterSchema} from './types.ts';

function parameterFacts(schema: ParameterSchema, prefix = ''): ModelFact[] {
  return Object.entries(schema.properties ?? {}).flatMap(([name, field]): ModelFact[] => {
    const path = prefix + name;
    if (field.properties) return parameterFacts(field, path + '.');
    const label = i18n.t('models:ttsFields.' + name, {defaultValue: name});
    const bounds = [
      field.minimum === undefined ? undefined : '≥ ' + field.minimum,
      field.exclusiveMinimum === undefined ? undefined : '> ' + field.exclusiveMinimum,
      field.maximum === undefined ? undefined : '≤ ' + field.maximum,
    ].filter(Boolean).join(' · ');
    const requirement = schema.required?.includes(name) ? i18n.t('models:ttsRequired') : i18n.t('models:ttsOptional');
    return [{field: path, label, value: [requirement, field.enum?.join(' / ') || bounds].filter(Boolean).join(' · '), showField: true},
      ...(field.items?.properties ? parameterFacts(field.items, path + '[].') : [])];
  });
}
export function speechFacts(spec: SpeechSpec): ModelFact[] {
  const modes = Object.keys(spec.outputs);
  const formats = Object.values(spec.outputs).flat();
  const localizedMode = (mode: string) => i18n.t(mode === 'sync' ? 'models:ttsSync' : 'models:ttsStream');
  const probeFormat = (spec.outputs.sync ?? spec.outputs.stream)?.[0];
  const probeValues = (settings: Record<string, unknown>): string[] => Object.entries(settings).flatMap(([name,value]): string[] => {
    if (value && typeof value === 'object' && !Array.isArray(value)) return probeValues(value as Record<string, unknown>);
    return [i18n.t('models:ttsFields.' + name, {defaultValue: name}) + ' ' + String(value)];
  });
  const detection = {...spec.probe, ...(spec.probeInput ? {[spec.probeInput]: i18n.t('models:ttsSupplyAtTest')} : {})};
  return [
    {field: 'tts.inputKinds', label: i18n.t('models:inputModalities'), value: spec.inputKinds.join(' / ')},
    {field: 'tts.maxCharacters', label: i18n.t('models:ttsTextLimit'), value: formatNumber(spec.maxCharacters)},
    {field: 'tts.outputs', label: i18n.t('models:ttsNativeModes'), value: modes.map(localizedMode).join(' / '),
      detail: modes.length !== 1 ? undefined : i18n.t(modes[0] === 'sync' ? 'models:ttsBufferStream' : 'models:ttsCollectStream')},
    ...[...new Set(formats.map(profile => profile.format))].map(encoding => {
      const profiles = formats.filter(profile => profile.format === encoding);
      const rates = [...new Set(profiles.map(profile => profile.sampleRateHz).filter(Boolean))];
      const bitrates = [...new Set(profiles.flatMap(profile => profile.bitrateBps ? [profile.bitrateBps / 1000] : []))];
      const native = Object.entries(spec.outputs).filter(([, group]) => group.some(profile => profile.format === encoding));
      return {field: 'tts.format.' + encoding, label: i18n.t('models:ttsEncoding'), value: encoding + ' · ' + native.map(([mode]) => localizedMode(mode)).join(' / '),
        detail: [rates.length ? rates.join(' / ') + ' Hz' : '', bitrates.length ? bitrates.join(' / ') + ' kbps' : '', i18n.t('models:ttsMono')].filter(Boolean).join(' · ')};
    }),
    ...parameterFacts(spec.parameters),
    ...(spec.parameters.description ? [{field: 'tts.condition', label: i18n.t('models:ttsCondition'), value: spec.parameters.description}] : []),
    {field: 'tts.probe', label: i18n.t('models:ttsProbe'), value: [...probeValues(detection), probeFormat?.format, probeFormat?.sampleRateHz && probeFormat.sampleRateHz + ' Hz',
      probeFormat?.bitrateBps && probeFormat.bitrateBps / 1000 + ' kbps'].filter(Boolean).join(' · ')},
  ];
}
