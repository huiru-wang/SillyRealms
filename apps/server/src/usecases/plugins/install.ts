import type { PluginService } from '../../modules/plugins/service.js';

export function createInstallPlugin(plugins: PluginService) {
  return async (bytes: Uint8Array, confirmation?: string) => {
    const stage = await plugins.stageInstall(bytes);
    try { return await plugins.installStaged(stage, confirmation); }
    finally { await stage.cleanup(); }
  };
}
