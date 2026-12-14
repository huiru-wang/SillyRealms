import type { PluginService } from '../service.js';
import { createInstallPlugin } from './install.js';

export function createPluginUsecases(plugins: PluginService) {
  return { install: createInstallPlugin(plugins) };
}

export type PluginUsecases = ReturnType<typeof createPluginUsecases>;
