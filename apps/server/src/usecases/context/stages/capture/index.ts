import { prepareStateMaterial } from './state-material.js';
import { requireNarrativeModelId } from '../../../../lib/narrative-model.js';
import { DEFAULT_LOCALE } from '@sillyrealms/sdk/locale';
import type { SettingsReader } from '../../../../modules/settings/service.js';
import type { restoreContextHistory } from '../history/index.js';
import type { ModelService } from '../../../../modules/models/service.js';
import type { PresetService } from '../../../../modules/presets/service.js';
import type { SessionService } from '../../../../modules/sessions/service.js';
import type { StateService } from '../../../../modules/state/service.js';
import type { WorldService } from '../../../../modules/worlds/service.js';

export type ContextSources = {
  settings: Pick<SettingsReader, 'getOptional'>;
  sessions: Pick<SessionService, 'require' | 'getContextAttempt'>;
  worlds: Pick<WorldService, 'require' | 'getCharacterSpriteCatalog'>;
  presets: Pick<PresetService, 'require'>;
  models: Pick<ModelService, 'require'>;
  state: Pick<StateService, 'getViews' | 'evaluateWhen'>;
};
export type ContextSnapshot = ReturnType<typeof captureContextSources> & ReturnType<typeof restoreContextHistory>;

/** Capture the current session once, independently of the caller's operation. */
export function captureContextSources(services: ContextSources, sessionId: string) {
  const session = services.sessions.require(sessionId);
  const locale = services.settings.getOptional()?.locale ?? DEFAULT_LOCALE;
  const attempt = session.tipEntryId ? services.sessions.getContextAttempt(sessionId, session.tipEntryId) : null;
  const runConfig = attempt?.config;
  const world = services.worlds.require(session.worldId);
  const preset = services.presets.require(runConfig?.presetId ?? session.runtimeConfig.narrativePresetId, 'narrative');
  const characterSpriteCatalog = services.worlds.getCharacterSpriteCatalog(session.worldId).items;
  const modelId = requireNarrativeModelId(runConfig?.modelConfigId ?? session.runtimeConfig.apiModelConfigId ?? preset.apiModelConfigId);
  const modelConfig = services.models.require(modelId);
  const views = services.state.getViews({
    worldId: session.worldId, sessionId: session.id,
  });
  const captured = structuredClone({ locale, session, world, preset, modelConfig, characterSpriteCatalog });
  if (runConfig) captured.preset.config.contextStrategy = runConfig.contextStrategy;
  const modelLimits = runConfig?.contextWindow && runConfig.modelMaxTokens
    ? { contextWindow: runConfig.contextWindow, maxTokens: runConfig.modelMaxTokens } : null;
  return { ...captured, modelLimits, runId: attempt?.runId ?? null, assistantEntryId: attempt?.assistantEntryId ?? null,
    state: prepareStateMaterial(captured.world, views, captured.session.userCharacterId) };
}
