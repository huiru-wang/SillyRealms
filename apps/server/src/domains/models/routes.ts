import type { ModelCatalog } from '../../infrastructure/model/catalog.js';
import { modelTaskSchema } from '../../shared/model-task-tags.js';
import { z } from 'zod';
import { bodyLimit } from 'hono/body-limit';
import { Hono } from 'hono';
import { AppError } from '../../platform/errors.js';
import { offsetPage, readOffsetPagination } from '../../platform/http/pagination.js';
import { readJson, success } from '../../platform/http/response.js';
import type { CredentialService } from '../credentials/index.js';
import type { ModelConfig, ModelService } from './service.js';
import type { TestModel } from './operations/test-model.js';
import type { CreateModelConfig, ModelConfigUsecases, UpdateModelConfig } from './operations/model-config.js';

export function createModelRoutes(
  models: ModelService, credentials: Pick<CredentialService, 'status'>, usecases: ModelConfigUsecases,
  testModel: TestModel, shutdownSignal: AbortSignal,
) {
  const routes = new Hono();
  const view = async (model: ModelConfig) => ({
    id: model.id, name: model.name, providerId: model.providerId, modelId: model.modelId, taskTags: model.taskTags,
    createdAt: model.createdAt, updatedAt: model.updatedAt,
    credentialStatus: await credentials.status(model.credentialRef),
  });
  routes.get('/', async c => {
    const task = modelTaskSchema.optional().parse(c.req.query('task'));
    const scope = task ? 'models:' + task : 'models';
    const pagination = readOffsetPagination(c, scope, { defaultLimit: 50, maxLimit: 1000 });
    const { items, hasMore } = models.listPage({...pagination, task});
    // Bound OS credential-store calls instead of spawning one process for every row at once.
    const result: Awaited<ReturnType<typeof view>>[] = [];
    for (let offset = 0; offset < items.length; offset += 8) {
      result.push(...await Promise.all(items.slice(offset, offset + 8).map(view)));
    }
    return success(c, offsetPage(result, hasMore, pagination, scope));
  });
  const probe = z.strictObject({voiceId: z.string().min(1).max(256).optional(), referenceAudio: z.string().max(14000000).optional()});
  routes.post('/:id/test', bodyLimit({maxSize: 15 * 1024 * 1024, onError: () => {throw new AppError('PAYLOAD_TOO_LARGE');}}), async c => success(c, await testModel(
    c.req.param('id'), AbortSignal.any([c.req.raw.signal, shutdownSignal]),
    c.req.raw.body ? probe.parse(await readJson(c)) : undefined,
  )));
  routes.get('/options/text', c => {
    const scope = 'models:text-options';
    const page = readOffsetPagination(c,scope,{defaultLimit:100,maxLimit:1000});
    const {items,hasMore} = models.textOptions(page.limit,page.offset);
    return success(c,offsetPage(items,hasMore,page,scope));
  });
  routes.get('/:id', async c => success(c, { item: await view(models.require(c.req.param('id'))) }));
  routes.post('/', async c => success(c, {
    item: await view(await usecases.create(await readJson<CreateModelConfig>(c))),
  }, 201));
  routes.patch('/:id', async c => success(c, {
    item: await view(await usecases.update(c.req.param('id'), await readJson<UpdateModelConfig>(c))),
  }));
  routes.delete('/:id', async c => {
    const id = c.req.param('id');
    if (!await usecases.delete(id)) throw new AppError('MODEL_CONFIG_NOT_FOUND');
    return success(c, { id });
  });
  return routes;
}

export function createProviderRoutes(catalog: Pick<ModelCatalog, 'listProviders'>) {
  const routes = new Hono();
  routes.get('/models', c => success(c, { items: catalog.listProviders() }));
  return routes;
}
