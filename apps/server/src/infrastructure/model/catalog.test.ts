import { describe, expect, it } from 'vitest';
import { createModelCatalog, type ModelCatalog, type ProviderDeclaration } from './catalog.js';

const base: ModelCatalog = {
  listProviders: () => [{
    providerId: 'existing', name: 'Existing', models: [
      { providerId: 'existing', modelId: 'Chat', name: 'Chat', api: 'chat', input: ['text'] },
    ],
  }],
  resolveTaskTags: (provider, model) => provider === 'existing' && model === 'Chat' ? ['text-generation'] : null,
};
const supplement: ProviderDeclaration = {
  providerId: 'existing', name: 'Another name',
  models: [{ modelId: 'Image', name: 'Image', api: 'images', input: ['text'], taskTags: ['text-to-image'] }],
};

describe('application model catalog', () => {
  it('preserves provider order and names, scopes IDs by provider and returns independent metadata', () => {
    const catalog = createModelCatalog(base, [supplement, { ...supplement, providerId: 'second' }]);
    const groups = catalog.listProviders();
    expect(groups.map(group => [group.providerId, group.name, group.models.map(model => model.modelId)])).toEqual([
      ['existing', 'Existing', ['Chat', 'Image']], ['second', 'Another name', ['Image']],
    ]);
    const image = groups[0]!.models[1]!;
    expect(image).not.toHaveProperty('taskTags');
    image.input.push('image');
    expect(catalog.listProviders()[0]!.models[1]!.input).toEqual(['text']);
    expect(catalog.resolveTaskTags('existing', 'Chat')).toEqual(['text-generation']);
    expect(catalog.resolveTaskTags('second', 'Image')).toEqual(['text-to-image']);
    expect(catalog.resolveTaskTags('second', 'image')).toBeNull();
  });

  it('reports conflicting identities from the base or another declaration', () => {
    expect(() => createModelCatalog(base, [supplement, supplement])).toThrow('existing/Image');
    expect(() => createModelCatalog(base, [{ ...supplement, models: [{ ...supplement.models[0]!, modelId: 'Chat' }] }]))
      .toThrow('existing/Chat');
  });
});
