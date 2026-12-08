import type { ProviderDeclaration } from '../catalog.js';

// The provider uses distinct model IDs for masked inpainting. V5 Curated
// shares V4.5 Curated's inpainting model, so it has no separate entry.
function diffusion(name: string, modelId: string, inpaintingId?: string): ProviderDeclaration['models'] {
  const common: Pick<ProviderDeclaration['models'][number], 'api' | 'input'> = {
    api: 'novelai-images', input: ['text', 'image'],
  };
  const models: ProviderDeclaration['models'] = [{
    ...common, modelId, name, taskTags: ['text-to-image', 'image-text-to-image'],
  }];
  if (inpaintingId) {
    models.push({
      ...common, modelId: inpaintingId, name: name + ' Inpainting', taskTags: ['image-text-to-image'],
    });
  }
  return models;
}

export const novelAiModels: ProviderDeclaration = {
  providerId: 'novelai',
  name: 'NovelAI',
  models: [
    ...diffusion('NovelAI Diffusion V5 Full', 'nai-diffusion-5-full', 'nai-diffusion-5-full-inpainting'),
    ...diffusion('NovelAI Diffusion V5 Full (Medium Effort)', 'nai-diffusion-5-full-medium', 'nai-diffusion-5-full-medium-inpainting'),
    ...diffusion('NovelAI Diffusion V5 Curated', 'nai-diffusion-5-curated'),
    ...diffusion('NovelAI Diffusion V4.5 Full', 'nai-diffusion-4-5-full', 'nai-diffusion-4-5-full-inpainting'),
    ...diffusion('NovelAI Diffusion V4.5 Curated', 'nai-diffusion-4-5-curated', 'nai-diffusion-4-5-curated-inpainting'),
    ...diffusion('NovelAI Diffusion V4 Full', 'nai-diffusion-4-full', 'nai-diffusion-4-full-inpainting'),
    ...diffusion('NovelAI Diffusion V4 Curated', 'nai-diffusion-4-curated-preview', 'nai-diffusion-4-curated-inpainting'),
    ...diffusion('NovelAI Diffusion Anime V3', 'nai-diffusion-3', 'nai-diffusion-3-inpainting'),
    ...diffusion('NovelAI Diffusion Furry V3', 'nai-diffusion-furry-3', 'nai-diffusion-furry-3-inpainting'),
  ],
};
