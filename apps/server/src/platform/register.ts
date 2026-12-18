import { AppError } from './errors.js';

export function register<T>(registry: Map<string, T>, id: string, entry: T) {
  if (!id.trim() || registry.has(id)) throw new AppError('INVALID_REQUEST', 'Duplicate or empty ID: ' + id);
  registry.set(id, entry);
  return () => {
    if (registry.get(id) === entry) registry.delete(id);
  };
}
