import { prepareStateMaterial } from './state-material.js';
import { DEFAULT_LOCALE } from '@sillyrealms/sdk/locale';
import type { SettingsReader } from '../../../../settings/index.js';
import type { Session } from '../../../../sessions/index.js';
import type { StateService } from '../../../../state/index.js';
import type { WorldService } from '../../../service.js';

type SessionSources = {
  settings: Pick<SettingsReader, 'getOptional'>;
  worlds: Pick<WorldService, 'require'>;
  state: Pick<StateService, 'getViews'>;
};
export type SessionContext = ReturnType<typeof readSessionSources>;

export function readSessionSources(services: SessionSources, session: Omit<Session, 'tipEntryId'>) {
  const locale = services.settings.getOptional()?.locale ?? DEFAULT_LOCALE;
  const world = services.worlds.require(session.worldId);
  const views = services.state.getViews({ worldId: session.worldId, sessionId: session.id });
  const state = prepareStateMaterial(world, views, session.userCharacterId);
  return structuredClone({ locale, session, world, state });
}
