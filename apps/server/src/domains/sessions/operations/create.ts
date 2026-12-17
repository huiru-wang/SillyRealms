import { replayAssistant } from '../../../shared/transcript.js';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { renderUserName } from '../../../shared/prompt-template.js';
import { AppError } from '../../../platform/errors.js';
import type { TransactionRunner } from '../../../infrastructure/database/transaction.js';
import type { EventHub } from '../../../infrastructure/events/event-hub.js';
import { createSessionSchema, type RunMessage, type SessionService } from '../service.js';
import { StateValidationError, type StateService } from '../../state/index.js';
import type { ModelService } from '../../models/index.js';
import type { SettingsReader } from '../../settings/index.js';
import type { WorldService } from '../../worlds/index.js';

const initialConfig = createSessionSchema.shape.runtimeConfig;
const inputSchema = createSessionSchema.omit({ state: true }).extend({
  openingId: createSessionSchema.shape.worldId,
  runtimeConfig: initialConfig.omit({ openingId: true }).extend({ agentId: initialConfig.shape.agentId.optional() }).prefault({}),
});
export type CreateSessionInput = z.input<typeof inputSchema>;
export type SessionCreatedEvent = {
  event: 'session.created';
  data: { sessionId: string; tipEntryId: string; timestamp: number; opening: {threadId:'main'; runId: string; message: RunMessage } };
};

/** One local transaction: ready session, initialized state and its first saved message. */
export function createSessionUsecase({ agents, worlds, sessions, state, models, settings, transaction, events }: {
  agents:{defaultId():string};
  worlds: Pick<WorldService, 'require' | 'requireOpening'>;
  sessions: Pick<SessionService, 'create' | 'require' | 'createOpening'>;
  models: Pick<ModelService, 'initialTextModelId'>;
  settings: Pick<SettingsReader, 'getOptional'>;
  state: Pick<StateService, 'prepareSessionState'>;
  transaction: TransactionRunner;
  events: EventHub;
}) {
  return (input: CreateSessionInput) => {
    const value = inputSchema.parse(input);
    const result = transaction(() => {
      const world = worlds.require(value.worldId);
      const opening = worlds.requireOpening(world.id, value.openingId);
      const character = world.characters.find(item => item !== null && typeof item === 'object' && !Array.isArray(item)
        && item.id === value.userCharacterId && item.user_selectable === true);
      if (!character || typeof character !== 'object' || Array.isArray(character) || typeof character.name !== 'string'
        || (opening.user_character_ids && !opening.user_character_ids.includes(value.userCharacterId))) {
        throw new AppError('INVALID_SESSION_CHARACTER');
      }
      let sessionState;
      try { sessionState = state.prepareSessionState(world.stateDefinition); }
      catch (error) {
        if (error instanceof StateValidationError) throw new AppError(error.code, error.scope + (error.path ? '.' + error.path : ''));
        throw error;
      }
      const apiModelConfigId = value.runtimeConfig.apiModelConfigId
        ?? models.initialTextModelId(settings.getOptional()?.defaultApiModelConfigId ?? null);
      const agentId = value.runtimeConfig.agentId ?? agents.defaultId();
      const session = sessions.create({
        id: value.id, worldId: world.id, userCharacterId: value.userCharacterId,
        runtimeConfig: { ...value.runtimeConfig, apiModelConfigId, agentId, openingId: opening.id },
        title: value.title === undefined ? opening.name : value.title, state: sessionState,
      });
      const timestamp = Date.now();
      const content = renderUserName(opening.content, character.name);
      const runId = randomUUID();
      const message = sessions.createOpening(session.id, runId, {
        id: randomUUID(), parentId: null, timestamp,
        payload: { message: replayAssistant(content, timestamp) },
      });
      return { item: sessions.require(session.id), opening: { threadId: 'main' as const, runId, message } };
    });
    const event: SessionCreatedEvent = { event: 'session.created', data: {
      sessionId: result.item.id, tipEntryId: result.opening.message.id, timestamp: result.opening.message.timestamp,
      opening: structuredClone(result.opening),
    } };
    events.publish(result.item.id, event);
    return result;
  };
}

export type CreateSession = ReturnType<typeof createSessionUsecase>;
