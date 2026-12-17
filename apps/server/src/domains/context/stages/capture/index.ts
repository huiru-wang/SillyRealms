import { prepareStateMaterial } from './state-material.js';
import { DEFAULT_LOCALE } from '@sillyrealms/sdk/locale';
import type { SettingsReader } from '../../../settings/index.js';
import { readHistoryAt } from '../history/index.js';
import type { ThreadHistoryReader } from '../../../threads/index.js';
import type { Session, SessionService } from '../../../sessions/index.js';
import type { StateService } from '../../../state/index.js';
import type { WorldService } from '../../../worlds/index.js';

type SessionSources = {
  settings: Pick<SettingsReader, 'getOptional'>;
  worlds: Pick<WorldService, 'require'>;
  state: Pick<StateService, 'getViews'>;
};
export type SessionContextReaders = SessionSources & {
  sessions: Pick<SessionService, 'require'>;
  threads: ThreadHistoryReader;
};
export type SessionContext = ReturnType<typeof getSessionContext>;

export function readSessionSources(services: SessionSources, session: Session) {
  const locale = services.settings.getOptional()?.locale ?? DEFAULT_LOCALE;
  const world = services.worlds.require(session.worldId);
  const views = services.state.getViews({ worldId: session.worldId, sessionId: session.id });
  const state = prepareStateMaterial(world, views, session.userCharacterId);
  return structuredClone({ locale, session, world, state });
}

export function getSessionContext(services: SessionContextReaders, sessionId: string, options?: { throughEntryId?: string; strategyKey?: string }) {
  const session = services.sessions.require(sessionId);
  const boundary = options?.throughEntryId ?? session.tipEntryId;
  const history = readHistoryAt(services.threads, session.id, boundary, options?.strategyKey);
  const sources = readSessionSources(services, session);
  return { ...sources, ...history, throughEntryId: boundary, agentId: session.runtimeConfig.agentId };
}
