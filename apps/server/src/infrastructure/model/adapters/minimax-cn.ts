import type { ProviderDeclaration } from '../catalog.js';

export const minimaxCnModels: ProviderDeclaration = {
  providerId: 'minimax-cn',
  name: 'MiniMax CN',
  models: [{
    modelId: 'MiniMax-H3-Image', name: 'MiniMax H3 Image',
    api: 'minimax-images', input: ['text', 'image'], taskTags: ['text-to-image', 'image-text-to-image'],
  }],
};
