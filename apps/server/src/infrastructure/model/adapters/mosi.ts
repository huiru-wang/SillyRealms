import type { ProviderDeclaration } from '../catalog.js';

export const mosiModels: ProviderDeclaration = {
  providerId: 'mosi',
  name: 'MOSI',
  models: [{
    modelId: 'moss-image-sft-1.0', name: 'MOSS-Image SFT',
    api: 'mosi-images', input: ['text'], taskTags: ['text-to-image'],
  }],
};
