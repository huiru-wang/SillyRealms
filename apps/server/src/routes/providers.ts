import { Hono } from 'hono';
import { success } from '../http/response.js';
import type { ModelCatalog } from '../infrastructure/model/catalog.js';

export function createProviderRoutes(catalog: Pick<ModelCatalog, 'listProviders'>) {
  const routes = new Hono();
  routes.get('/models', c => success(c, { items: catalog.listProviders() }));
  return routes;
}
