import { cleanInstallStages, stageArchive } from './archive.js';
export { MAX_PLUGIN_ZIP } from './archive.js';
import { AppError } from '../../platform/errors.js';
import { createHmac, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { NarrativeExecution } from '@sillyrealms/plugin-sdk';
import { PluginRepository } from './repository.js';
import { executePlugin } from '../../infrastructure/plugin-runtime/index.js';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { resourceError, type InitialPlugin } from '../../infrastructure/initial-data/catalog.js';
import { comparePluginVersions } from '../../shared/plugin-identity.js';
import { readPlugin, type PluginPackage } from './package.js';

function auditDetail<T>(collect: () => T): T | undefined {
  try {
    return collect();
  } catch {
    return undefined;
  }
}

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
  generation: AbortController;
};
const editsSchema = z
  .object({
    edits: z.array(
      z
        .object({ nodeId: z.string(), messageIndex: z.number().int().nonnegative(), content: z.string() })
        .strict(),
    ),
  })
  .strict();
type NodeView = {
  id: string;
  kind: string;
  enabled: boolean;
  messages: {
    entryId?: string;
    runId?: string;
    message: { role: string; content: string; timestamp?: number };
  }[];
};
type Publish = (event: { event: string; data: Record<string, unknown> }) => void;

export class PluginService {
  private readonly registered: Plugin[] = [];
  private readonly packages = new Map<string, PackageLocation>();
  private readonly confirmationKey = randomUUID();
  private readonly activeAttempts = new Map<string, number>();
  private readonly installing = new Set<string>();
  private readonly errors = new Map<string, string>();
  private auditEpoch = new Map<string, number>();
  private queued = 0;
  private readonly repository: PluginRepository;
  private readonly pendingOutput = new Set<Promise<void>>();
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

  private async initialWrites(id: string, pkg: PluginPackage, hooks: Hooks) {
    const writes = new Map<string, unknown>();
    if (hooks.some(hook => hook.name === 'plugin:installed')) {
      let bytes = 0;
      await executePlugin({main: pkg.manifest.main!, sources: pkg.sources, hook: 'plugin:installed'}, (op, args) => {
        const [key, value] = args;
        if (typeof key !== 'string' || !key.length || key.length > 256) throw Error('无效的键名');
        if (op === 'kv.get') return writes.has(key) ? writes.get(key) : this.repository.get(id, key);
        if (op !== 'kv.set' || value === undefined) throw Error('无效的安装操作');
        bytes += Buffer.byteLength(JSON.stringify(args));
        if (bytes > 1024 * 1024) throw Error('插件初始化数据过大');
        writes.set(key, value);
      });
    }
    return writes;
  }

  private ready(pkg: PluginPackage, hooks: Hooks, location: PackageLocation, enabled: boolean) {
    const id = pkg.manifest.id;
    this.errors.delete(id);
    const previous = this.registered.findIndex(p => p.manifest.id === id);
    if (previous >= 0) {
      this.registered[previous]!.generation.abort();
      this.registered.splice(previous, 1);
    }
    this.registered.push({...pkg, hooks, instance:randomUUID(), enabled, official: location.official, generation: new AbortController()});
    this.registered.sort((a, b) => Buffer.compare(Buffer.from(a.manifest.id), Buffer.from(b.manifest.id)));
  }

  private async publishPackage(stage: StagedPlugin, inspected: {pkg:PluginPackage; hooks:Hooks},
    existing: ReturnType<PluginRepository['installation']>, target: string | null, location: PackageLocation) {
    const {id} = stage;
    const writes = !existing || existing.pending ? await this.initialWrites(id, inspected.pkg, inspected.hooks) : new Map<string,unknown>();
    if (this.activeAttempts.has(id)) throw new AppError('PLUGIN_IN_USE');
    const enabled = this.repository.installation(id)?.enabled ?? true;
    const revision = randomUUID();
    const pkg = stage.replace(existing?.revision ?? null, target, () => {
      const published = readPlugin(location.root, id);
      this.repository.publishReplacement(id, inspected.pkg.manifest.version, revision, writes, !!existing, location.official);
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
          await this.publishPackage(stage, inspected, existing, target, location);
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
        this.repository.completeInstallation(id, await this.initialWrites(id, pkg, inspected.hooks));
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
    if (pending) this.repository.completeInstallation(id, await this.initialWrites(id, pkg, hooks));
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
      await this.publishPackage(stage, inspected, existing, await stage.checkTarget(),
        {root:this.workspaceRoot, official:entry.official});
    } finally { await stage.cleanup(); }
  }

  async initialize() {
    await cleanInstallStages(this.workspaceRoot, id => this.repository.installation(id)?.revision);
    this.packages.clear();
    this.errors.clear();
    for (const old of this.registered) old.generation.abort();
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
    p.generation.abort();
    p.generation = new AbortController();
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
  async drainOutput() {
    await Promise.all(this.pendingOutput);
  }
  configureAudit(id: string, enabled: boolean) {
    if (!this.registered.some((p) => p.manifest.id === id)) throw Error('未知插件');
    this.repository.configureAudit(id, enabled);
  }
  clearLogs(id: string) {
    this.auditEpoch.set(id, (this.auditEpoch.get(id) ?? 0) + 1);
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
  freeze(execution: NarrativeExecution, signal: AbortSignal, publish: Publish) {
    const plugins = this.registered.filter((p) => p.enabled).map((p) => ({ ...p }));
    const activeIds = plugins.map(p => p.manifest.id);
    for (const id of activeIds) this.activeAttempts.set(id, (this.activeAttempts.get(id) ?? 0) + 1);
    const { sessionId, latestRunId: runId, executionId: assistantEntryId } = execution;
    const invoked = new Set<string>();
    const invoke = async (
      plugin: Plugin,
      hook: Hooks[number],
      input: unknown,
      scope: () => Record<string, unknown>,
      accept: (value: unknown, audit: boolean) => unknown,
    ) => {
      const invocationSignal = AbortSignal.any([signal, plugin.generation.signal]);
      const assertCurrentOutput = () => {
        invocationSignal.throwIfAborted();
        if (this.executionId(sessionId, runId) !== assistantEntryId) throw Error('插件执行来源已失效');
      };
      const key = plugin.manifest.id + ':' + hook.name;
      if (invocationSignal.aborted || invoked.has(key)) return;
      invoked.add(key);
      const id = plugin.manifest.id;
      const epoch = this.auditEpoch.get(id);
      let audit = false,
        sends = 0;
      try {
        audit = this.repository.auditEnabled(id);
      } catch {
        /* Audit cannot affect execution. */
      }
      const started = performance.now();
      let outcome = 'accepted',
        summary: unknown;
      try {
        const result = await executePlugin(
          { main: plugin.manifest.main!, sources: plugin.sources, hook: hook.name, input, execution },
          (op, args) => {
            invocationSignal.throwIfAborted();
            if (op === 'runData.save') {
              if (hook.name !== 'output.afterGenerate' || args.length !== 1) throw Error('无效的轮次写入');
              this.repository.save(sessionId, runId, id, plugin.manifest.runDataVersion, args[0], assertCurrentOutput);
              try {
                publish({event:'plugin.runData.committed', data:{sessionId,runId,assistantEntryId,pluginId:id}});
              } catch { /* Observer failure cannot roll back a committed record. */ }
              return;
            }
            if (hook.name === 'output.afterGenerate') assertCurrentOutput();
            const [key, value] = args;
            if (typeof key !== 'string' || !key.length || key.length > 256) throw Error('无效的键名');
            switch (op) {
              case 'kv.get':
                return this.repository.get(id, key);
              case 'kv.set':
                return this.repository.set(id, key, value);
              case 'runData.get':
              case 'runData.getRecord': {
                if (!this.executionId(sessionId, key)) throw Error('无法访问该轮次');
                const record = this.runRecord(id, sessionId, key);
                return op === 'runData.get' ? (record?.data ?? null) : record;
              }
              case 'events.emit':
                if (
                  key.length > 128 ||
                  /[:*\s\p{Cc}]/u.test(key) ||
                  ++sends > 32 ||
                  Buffer.byteLength(JSON.stringify(value)) > 65536
                )
                  throw Error('无效的插件事件');
                publish({
                  event: 'plugin:' + id,
                  data: {
                    pluginId: id,
                    sessionId, runId, assistantEntryId,
                    timestamp: Date.now(),
                    name: key,
                    payload: value,
                  },
                });
                return;
              default:
                throw Error('未知的插件操作');
            }
          },
          invocationSignal,
        );
        invocationSignal.throwIfAborted();
        summary = accept(result, audit);
      } catch (error) {
        outcome = invocationSignal.aborted
          ? 'cancelled'
          : error instanceof Error && error.name === 'TimeoutError'
            ? 'timedOut'
            : 'failed';
        if (audit)
          summary = {
            ...auditDetail(scope),
            errorCode:
              outcome === 'failed'
                ? 'PLUGIN_HOOK_FAILED'
                : outcome === 'timedOut'
                  ? 'PLUGIN_HOOK_TIMEOUT'
                  : 'PLUGIN_HOOK_CANCELLED',
          };
      }
      if (audit) {
        const durationMs = Math.round(performance.now() - started),
          now = Date.now();
        this.enqueue(() => {
          if (
            this.auditEpoch.get(id) !== epoch ||
            this.executionId(sessionId, runId) !== assistantEntryId
          )
            return;
          this.repository.audit(
            randomUUID(),
            assistantEntryId,
            sessionId,
            runId,
            id,
            hook.name,
            outcome,
            durationMs,
            summary,
            now,
          );
        });
      }
    };
    return {
      release: () => {
        for (const id of activeIds.splice(0)) {
          const count = this.activeAttempts.get(id)!;
          if (count === 1) this.activeAttempts.delete(id);
          else this.activeAttempts.set(id, count - 1);
        }
      },
      hasContextListener: plugins.some((p) => p.hooks.some((h) => h.name === 'context:afterRender')),
      async afterRender(nodes: Map<string, NodeView>, input: NarrativeExecution['input']) {
        for (const p of plugins) {
          const hook = p.hooks.find((h) => h.name === 'context:afterRender');
          if (!hook || signal.aborted) continue;
          const delivered = [...nodes.values()].filter(
            (n) => n.enabled && (n.id !== 'userInput' || input !== null),
          );
          const payload = {
            nodes: delivered.map((n) => ({
              id: n.id,
              kind: n.kind,
              messages: n.messages.map((m) => ({ ...m.message, messageId: m.entryId, runId: m.runId })),
            })),
          };
          const scope = () => ({ deliveredNodeIds: delivered.map((n) => n.id), changes: [] });
          await invoke(p, hook, payload, scope, (value, audit) => {
            const seen = new Set<object>();
            const edits = value === undefined ? [] : editsSchema.parse(value).edits;
            const targets = edits.map((edit) => {
              const target = delivered.find((n) => n.id === edit.nodeId)?.messages[edit.messageIndex];
              if (!target || seen.has(target)) throw Error('无效的编辑目标');
              seen.add(target);
              return { target, edit };
            });
            const changes = audit
              ? auditDetail(() =>
                  targets
                    .filter(({ target, edit }) => target.message.content !== edit.content)
                    .map(({ target, edit }) => ({
                      nodeId: edit.nodeId,
                      messageIndex: edit.messageIndex,
                      messageId: target.entryId,
                      before: target.message.content,
                      after: edit.content,
                    })),
                )
              : undefined;
            for (const { target, edit } of targets)
              target.message = { ...target.message, content: edit.content };
            return audit && auditDetail(() => ({ ...scope(), changes }));
          });
        }
      },
      notifyOutput: (text: string) => {
        const dispatch = async () => {
          for (const plugin of plugins) {
            const hook = plugin.hooks.find(h => h.name === 'output.afterGenerate');
            if (!hook || (hook.sources && !hook.sources.includes(execution.kind))) continue;
            await invoke(plugin, hook, {text}, () => ({}), () => undefined);
          }
        };
        const pending = dispatch().catch(() => { /* Best-effort notification after settlement. */ });
        this.pendingOutput.add(pending);
        void pending.finally(() => this.pendingOutput.delete(pending));
      },
    };
  }
}
