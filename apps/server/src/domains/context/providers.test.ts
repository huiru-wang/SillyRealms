import { expect, it, vi } from 'vitest';
import { renderTemplates } from '../../infrastructure/template-runtime/index.js';
import { ProviderRegistry, type ContextScope } from './index.js';

const scope = { sessionId: 'first', threadId: 'main', signal: new AbortController().signal };

it('assembles only the sources loaded in this session and passes an immutable, minimal scope', async () => {
  const registry = new ProviderRegistry();
  const resolve = vi.fn((context: ContextScope) => ({
    relationship: { scores: [{ title: context.sessionId!, value: 3 }] },
  }));
  const release = registry.registerProvider(
    { id: 'relationship', variables: ['relationship.scores'], resolve },
    (s) => s.sessionId === 'first',
  );
  expect(registry.variables).toEqual(['relationship.scores']);
  expect(resolve).not.toHaveBeenCalled();
  const request = { ...scope, pluginId: 'other', input: 'private', history: ['secret'] };
  const [data, inactive, absent] = await Promise.all([
    registry.resolve(request),
    registry.resolve({ ...scope, sessionId: 'second' }),
    registry.resolve({ signal: scope.signal }),
  ]);
  expect(inactive).toEqual({});
  expect(absent).toEqual({});
  expect(resolve).toHaveBeenCalledOnce();
  expect(resolve.mock.calls[0]![0]).toStrictEqual(scope);
  expect(Object.isFrozen(resolve.mock.calls[0]![0])).toBe(true);
  expect(
    await renderTemplates({
      data,
      bodies: [],
      nodes: [
        {
          id: 'read',
          prompt:
            '<% for (const row of relationship.scores) { %><%- row.title %> <%- row["value"] %> <%- Object.isFrozen(row) %><% } %>',
        },
      ],
    }),
  ).toEqual(['first 3 true']);
  release();
  expect(await registry.resolve(scope)).toEqual({});
});

it('pins the sources before awaiting, and unregisters only the matching registration', async () => {
  const registry = new ProviderRegistry();
  registry.registerProvider({ id: 'async', resolve: async () => ({ first: true }) });
  const remove = registry.registerProvider({ id: 'note', resolve: () => ({ note: 'old' }) });
  const pending = registry.resolve(scope);
  remove();
  registry.registerProvider({ id: 'note', resolve: () => ({ note: 'new' }) });
  remove();
  expect(await pending).toEqual({ first: true, note: 'old' });
  expect(await registry.resolve(scope)).toEqual({ first: true, note: 'new' });
});

it('rejects duplicate sources, collisions, non-JSON and executable keys without invoking accessors', async () => {
  const registry = new ProviderRegistry();
  const provider = { id: 'notes', resolve: () => ({ key: 'first' }) };
  registry.registerProvider(provider);
  expect(() => registry.registerProvider(provider)).toThrow('Duplicate');
  await expect(registry.resolve(scope, [provider])).rejects.toThrow('Duplicate');
  const getter = vi.fn(() => 'unsafe');
  const cases: Record<string, string | number>[] = [
    { key: 'second' },
    { input: 'private' },
    { yaml: 1 },
    { 'x); throw Error();//': 2 },
    { bad: NaN },
    {
      get x() {
        return getter();
      },
    },
  ];
  for (const data of cases)
    await expect(registry.resolve(scope, [{ id: 'extra', resolve: () => data }])).rejects.toThrow();
  expect(getter).not.toHaveBeenCalled();
});

it('cancels only the requested invocation while resolving the same thread', async () => {
  const registry = new ProviderRegistry();
  const controller = new AbortController();
  registry.registerProvider({
    id: 'slow',
    resolve: ({ signal }) => (signal === controller.signal ? new Promise<never>(() => {}) : { ready: true }),
  });
  const pending = registry.resolve({ ...scope, signal: controller.signal });
  const other = registry.resolve(scope);
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(await other).toEqual({ ready: true });
});
