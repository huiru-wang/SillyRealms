import { cleanInstallStages, stageArchive } from './archive.js';
export { MAX_PLUGIN_ZIP } from './archive.js';
import { AppError } from '../../platform/errors.js';
import { createHmac, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { PluginRepository } from './repository.js';
import { executePlugin } from '../../infrastructure/plugin-runtime/index.js';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { resourceError, type InitialPlugin } from '../../infrastructure/initial-data/catalog.js';
import { comparePluginVersions } from '../../shared/plugin-identity.js';
import { readPlugin, type PluginPackage } from './package.js';

const hookSchema = z.array(
  z.object({
    name: z.enum(['plugin:installed', 'context:afterRender', 'output.afterGenerate']),
    sources: z.array(z.enum(['narrative', 'plugin'])).optional(),
  }),
);
type StagedPlugin = Awaited<ReturnType<typeof stageArchive>>;
type Hooks = z.infer<typeof hookSchema>;
type PackageLocation = { root: string; official: boolean };
type Plugin = PluginPackage & {
  instance:string;
  hooks: Hooks;
  official: boolean;
  enabled: boolean;
};
export class PluginService {
  private readonly registered: Plugin[] = [];
  private readonly packages = new Map<string, PackageLocation>();
  private readonly confirmationKey = randomUUID();
  private readonly installing = new Set<string>();
  private readonly errors = new Map<string, string>();
  private queued = 0;
  private readonly repository: PluginRepository;
  constructor(
    db: DatabaseSync,
    private executionId: (sessionId: string, runId: string) => string | undefined,
    private workspaceRoot: string,
    private initialPlugins: InitialPlugin[] = [],
  ) {
    this.repository = new PluginRepository(db);
  }

  async stageInstall(bytes: Uint8Array) {
    try { return await stageArchive(this.workspaceRoot, bytes); }
    catch (error) { throw new AppError('INVALID_PLUGIN_PACKAGE', String(error)); }
  }

  private async inspect(root: string, id: string) {
    const pkg = readPlugin(root, id);
    const hooks = pkg.manifest.main
      ? hookSchema.parse(await executePlugin({main: pkg.manifest.main, sources: pkg.sources}))
      : [];
    return {pkg, hooks};
  }

  private ready(pkg: PluginPackage, hooks: Hooks, location: PackageLocation, enabled: boolean) {
    const id = pkg.manifest.id;
    this.errors.delete(id);
    const previous = this.registered.findIndex(p => p.manifest.id === id);
    if (previous >= 0) {
      this.registered.splice(previous, 1);
    }
    this.registered.push({...pkg, hooks, instance:randomUUID(), enabled, official: location.official});
    this.registered.sort((a, b) => Buffer.compare(Buffer.from(a.manifest.id), Buffer.from(b.manifest.id)));
  }

  private publishPackage(stage: StagedPlugin, inspected: {pkg:PluginPackage; hooks:Hooks},
    existing: ReturnType<PluginRepository['installation']>, target: string | null, location: PackageLocation) {
    const {id} = stage;
    const enabled = this.repository.installation(id)?.enabled ?? true;
    const revision = randomUUID();
    const pkg = stage.replace(existing?.revision ?? null, target, () => {
      const published = readPlugin(location.root, id);
      this.repository.publishReplacement(id, inspected.pkg.manifest.version, revision, !!existing, location.official);
      return published;
    });
    this.packages.set(id, location);
    this.ready(pkg, inspected.hooks, location, location.official || enabled);
  }

  async installStaged(stage: StagedPlugin, confirmation?: string) {
    const {id} = stage;
    const existing = this.repository.installation(id);
    if (this.installing.has(id) ||
      this.initialPlugins.some(entry => entry.id === id && entry.official)) throw new AppError('PLUGIN_INSTALL_CONFLICT');
    this.installing.add(id);
    const location = {root: this.workspaceRoot, official: false};
    try {
      let inspected, target: string | null;
      try {
        inspected = await this.inspect(stage.sourceRoot, id);
        target = await stage.checkTarget();
      } catch (error) { throw new AppError('INVALID_PLUGIN_PACKAGE', String(error)); }
      if (existing || target !== null) {
        const incoming = inspected.pkg.manifest;
        const token = createHmac('sha256', this.confirmationKey)
          .update(JSON.stringify([id, existing?.version, existing?.revision, existing?.pending, existing ? null : target, stage.digest])).digest('hex');
        if (confirmation !== token) {
          return {kind:'confirmation' as const, conflict:{
            id, name:incoming.name, currentVersion:existing?.version ?? null, incomingVersion:incoming.version,
            pending:existing?.pending ?? false, token,
          }};
        }
        try {
          this.publishPackage(stage, inspected, existing, target, location);
          return {kind:existing ? 'replaced' as const : 'installed' as const, item:this.catalogItem(this.requirePlugin(id))};
        } catch (error) {
          if (error instanceof AppError) throw error;
          throw new AppError('PLUGIN_INSTALL_FAILED', String(error));
        }
      }
      if (confirmation) throw new AppError('PLUGIN_INSTALL_CONFLICT');
      const {enabled} = this.repository.register(id, inspected.pkg.manifest.version, 'import');
      this.packages.set(id, location);
      try {
        await stage.publish();
        // Locale files are lazy, so bind the loader to the published directory.
        const pkg = readPlugin(location.root, id);
        this.repository.completeInstallation(id);
        this.ready(pkg, inspected.hooks, location, enabled);
      } catch (error) {
        this.errors.set(id, String(error));
        throw new AppError('PLUGIN_INSTALL_FAILED', String(error));
      }
      return {kind:'installed' as const, item:this.catalogItem(this.requirePlugin(id))};
    } finally { this.installing.delete(id); }
  }

  private async loadRegistered(id: string, location: PackageLocation) {
    const {pkg, hooks} = await this.inspect(location.root, id);
    const {pending, enabled} = this.repository.register(id, pkg.manifest.version, location.official ? 'official' : 'registered');
    if (pending) this.repository.completeInstallation(id);
    this.ready(pkg, hooks, location, enabled);
  }

  private async initializePackage(entry: InitialPlugin) {
    const existing = this.repository.installation(entry.id);
    if (existing) {
      const order = comparePluginVersions(entry.version, existing.version);
      // Older releases kept official code outside the workspace. Restore a missing
      // directory from the matching ZIP, but never replace a newer installation.
      if (order < 0 || (order === 0 && existsSync(join(this.workspaceRoot, entry.id)))) return;
    }
    const stage = await this.stageInstall(await entry.readBytes());
    try {
      if (stage.id !== entry.id) throw Error('插件 ID 与初始化清单不一致');
      const inspected = await this.inspect(stage.sourceRoot, entry.id);
      if (inspected.pkg.manifest.version !== entry.version) throw Error('插件版本与初始化清单不一致');
      this.publishPackage(stage, inspected, existing, await stage.checkTarget(),
        {root:this.workspaceRoot, official:entry.official});
    } finally { await stage.cleanup(); }
  }

  async initialize() {
    await cleanInstallStages(this.workspaceRoot, id => this.repository.installation(id)?.revision);
    this.packages.clear();
    this.errors.clear();
    this.registered.length = 0;
    for (const entry of this.initialPlugins) {
      try { await this.initializePackage(entry); }
      catch (error) { throw resourceError('plugins/' + entry.file + ' (' + entry.id + ')', error); }
    }
    for (const id of this.repository.installedIds()) {
      if (this.packages.has(id)) continue;
      const installation = this.repository.installation(id)!;
      const official = installation.official && this.initialPlugins.some(entry => entry.id === id && entry.official);
      const location = {root:this.workspaceRoot, official};
      this.packages.set(id, location);
      if (installation.pending) {
        this.errors.set(id, '插件安装未完成，请重试或重新导入安装包');
        continue;
      }
      try { await this.loadRegistered(id, location); }
      catch (error) { this.errors.set(id, String(error)); }
    }
  }

  async retry(id: string) {
    if (this.installing.has(id)) throw new AppError('PLUGIN_INSTALL_CONFLICT');
    const location = this.packages.get(id);
    if (!location || !this.errors.has(id)) throw new AppError('INVALID_REQUEST');
    this.installing.add(id);
    try { await this.loadRegistered(id, location); }
    catch (error) {
      this.errors.set(id, String(error));
      throw new AppError('PLUGIN_INSTALL_FAILED', String(error));
    } finally { this.installing.delete(id); }
  }

  private catalogItem({manifest, hooks, official, enabled, getTranslations}: Plugin) {
    return {...manifest, translations: getTranslations(), hooks: hooks.map(h => h.name), official,
      hookAuditEnabled: this.repository.auditEnabled(manifest.id), enabled};
  }
  list() {
    return [
      ...this.registered.map(plugin => this.catalogItem(plugin)),
      ...Array.from(this.errors, ([id, error]) => ({ id, error, enabled: false })),
    ];
  }
  components() {
    return this.registered
      .filter((p) => p.enabled)
      .map((p) => ({ packageId: p.manifest.id, instance:p.instance, official: p.official, items: p.components, exports: (p.manifest.components ?? []).map(item => item.id), extensions:p.manifest.ui?.stage_extensions ?? [] }));
  }
  enable(id: string, enabled: boolean) {
    const p = this.requirePlugin(id);
    if (p.official && !enabled) throw new AppError('INVALID_REQUEST', '官方插件不可停用');
    if (enabled === p.enabled) return;
    this.repository.enable(id, enabled);
    p.enabled = enabled;
    p.instance = randomUUID();
  }
  requirePlugin(id: string) {
    const p = this.registered.find((p) => p.manifest.id === id);
    if (!p) throw new AppError('NOT_FOUND');
    return p;
  }
  setting(id: string) {
    return this.registered.find((p) => p.manifest.id === id)?.setting ?? [];
  }
  requireStagePlugin(id: string) {
    const plugin = this.requirePlugin(id);
    if (!plugin.enabled || !plugin.components.length) throw new AppError('PLUGIN_RUN_DATA_UNAVAILABLE', id);
    return plugin;
  }
  runRecord(id: string, sessionId: string, runId: string) {
    return this.repository.record(id, sessionId, runId);
  }
  deleteValue(id: string, key: string) {
    this.repository.deleteValue(id, key);
  }
  listValues(id: string, pattern: string) {
    return this.repository.listValues(id, pattern);
  }
  getValue(id: string, key: string) {
    return this.repository.get(id, key);
  }
  setValue(id: string, key: string, value: unknown) {
    this.repository.set(id, key, value);
  }
  reset(sessionId: string, runId: string) {
    this.repository.reset(sessionId, runId);
  }
  clearOldLogs(sessionId: string, runId: string, execution: string) {
    this.enqueue(() => {
      if (this.executionId(sessionId, runId) === execution) this.repository.clearOldLogs(runId, execution);
    });
  }
  configureAudit(id: string, enabled: boolean) {
    if (!this.registered.some((p) => p.manifest.id === id)) throw Error('未知插件');
    this.repository.configureAudit(id, enabled);
  }
  clearLogs(id: string) {
    this.repository.clearLogs(id);
  }
  private enqueue(write: () => unknown) {
    if (this.queued >= 256) return;
    this.queued++;
    setImmediate(() => {
      try {
        write();
      } catch {
        /* Best-effort log sink. */
      } finally {
        this.queued--;
      }
    });
  }
}
