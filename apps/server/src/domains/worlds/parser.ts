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
    messageRender: data.ui?.message_rules ? { rules: data.ui.message_rules } : null, components: data.ui?.components ?? null,
    stageExtensions: data.ui?.stage_slots ?? null, stageComponent: data.ui?.stage_main ?? null, extensions: (data.extensions as JsonValue) ?? null,
    tags: data.tags ?? [], state: initialCardState(card, 'global'),
  };
}

export function worldToCard(world: WorldContent & { id: string; tags: readonly string[] }): WorldCard {
  const ui = {
    ...(world.components && { components: world.components }),
    ...(world.stageComponent && { stage_main: world.stageComponent }),
    ...(world.stageExtensions && { stage_slots: world.stageExtensions }),
    ...(world.messageRender && { message_rules: (world.messageRender as JsonObject).rules }),
  };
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
      ...(Object.keys(ui).length ? { ui } : {}),
      ...(world.extensions !== null ? { extensions: world.extensions } : {}),
    },
  });
}
