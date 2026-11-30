import { AppError } from '../errors.js';

export function requireNarrativeModelId(id: string | null): string {
  if (!id) throw new AppError('NARRATIVE_MODEL_NOT_CONFIGURED');
  return id;
}
