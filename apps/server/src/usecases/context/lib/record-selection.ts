import type { IdSelection } from '@sillyrealms/sdk/id-selector';

export function selectById<T extends { id: string }>(items: ReadonlyMap<string, T>, selection: IdSelection, project: (item: T) => unknown) {
  if (selection.ids === '*') return Array.from(items.values(), project);
  if (!selection.multiple) {
    const item = items.get(selection.ids[0]!);
    return item === undefined ? undefined : project(item);
  }
  return selection.ids.filter(id => items.has(id)).map(id => project(items.get(id)!));
}

export function renderProjection(value: unknown): string {
  return value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value, null, 4);
}
