import { CardError, validateCard, type WorldCard } from './validation.js';
export type {WorldCard} from './validation.js';
export type Content=WorldCard['data'];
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

