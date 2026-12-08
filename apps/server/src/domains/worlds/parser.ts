import type { StateScope } from '@sillyrealms/sdk/state-validation';
import type { JsonObject, JsonValue } from '../../infrastructure/database/connection.js';
import type { CreateWorld, WorldContent } from './types.js';
import { CardError, validateCard, type WorldCard } from './validation.js';

/** Parse a decoded author document through the shared validation rules. */
export function parseCard(raw: unknown): WorldCard {
  return validateCard(raw);
}

/** Decode file bytes here; archive handling does not own JSON parsing. */
export function parseCardBytes(bytes: Uint8Array): WorldCard {
  let raw: unknown;
  try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new CardError('$', 'Invalid UTF-8 JSON'); }
  return parseCard(raw);
}

export function initialCardState(card: WorldCard, scope: StateScope): JsonObject {
  return Object.fromEntries((card.data.state?.[scope] ?? [])
    .map(({ id, value }) => [id, structuredClone(value)]));
}

export function cardToWorld(card: WorldCard): CreateWorld & { id: string } {
  const data = card.data;
  return {
    id: data.id, specVersion: card.spec_version, publication: data.publication, name: data.name, presentation: data.presentation ?? null, cover: data.cover ?? null,
    characters: data.characters as JsonValue[], openings: data.openings as JsonValue[],
    resources: data.resources ?? null,
    lorebook: (data.lorebook as JsonValue) ?? null, stateDefinition: (data.state as JsonValue) ?? null,
    messageRender: (data.message_render as JsonValue) ?? null, components: (data.components as JsonValue[]) ?? null,
    stageExtensions: data.ui?.stage_extensions ?? null, stageComponent: data.ui?.stage_component ?? null, extensions: (data.extensions as JsonValue) ?? null,
    tags: data.tags ?? [], state: initialCardState(card, 'global'),
  };
}

export function worldToCard(world: WorldContent & { id: string; tags: readonly string[] }): WorldCard {
  return parseCard({
    spec_version: world.specVersion,
    data: {
      id: world.id, publication: world.publication,
      name: world.name, characters: world.characters, openings: world.openings, tags: world.tags,
      ...(world.presentation !== null ? { presentation: world.presentation } : {}),
      ...(world.cover !== null ? { cover: world.cover } : {}),
      ...(world.resources != null ? { resources: world.resources } : {}),
      ...(world.lorebook !== null ? { lorebook: world.lorebook } : {}),
      ...(world.stateDefinition !== null ? { state: world.stateDefinition } : {}),
      ...(world.messageRender !== null ? { message_render: world.messageRender } : {}),
      ...(world.components !== null ? { components: world.components } : {}),
      ...(world.stageComponent || world.stageExtensions ? {ui: {
        ...(world.stageComponent ? {stage_component:world.stageComponent} : {}),
        ...(world.stageExtensions ? {stage_extensions:world.stageExtensions} : {})
      }} : {}),
      ...(world.extensions !== null ? { extensions: world.extensions } : {}),
    },
  });
}
