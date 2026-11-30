import {i18n} from '../../i18n/instance.ts';
import type {PresetSummary} from '../presets/types';

export function presetLabel(field: 'narrativePreset' | 'assistPreset', preset?: PresetSummary) {
  const label = i18n.t(`sessions:${field}`);
  if (!preset) return label;
  return i18n.t('sessions:presetWithModel', {label, model: preset.apiModelConfigName ?? i18n.t('sessions:unboundModel')});
}
