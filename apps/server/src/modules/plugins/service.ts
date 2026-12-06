import { cleanInstallStages, stageArchive } from './archive.js';
export { MAX_PLUGIN_ZIP } from './archive.js';
import { AppError } from '../../errors.js';
import { createHmac, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { Hit, PluginRun } from '@sillyrealms/plugin-sdk';
import { PluginRepository } from './repository.js';
import { executePlugin } from '../../infrastructure/plugin-runtime/index.js';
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
    name: z.enum(['plugin:installed', 'context:afterRender', 'run:afterGenerate']),
    tags: z.array(z.string()).optional(),
  }),
);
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
const draftSchema = z.object({ data: z.json().optional() }).strict();
type Draft = { generation: AbortSignal; pluginId: string; version: number; json: string };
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
  private repository: PluginRepository;
  constructor(
    db: DatabaseSync,
    private executionId: (sessionId: string, runId: string) => string | undefined,
    private workspaceRoot: string,
    private distribution?: { root: string; entries: { id: string; official: boolean }[] },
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

  async installStaged(stage: Awaited<ReturnType<typeof stageArchive>>, confirmation?: string) {
    const {id} = stage;
    const existing = this.repository.installation(id);
    if (this.installing.has(id) || (confirmation && !existing) ||
      this.distribution?.entries.some(entry => entry.id === id)) throw new AppError('PLUGIN_INSTALL_CONFLICT');
    this.installing.add(id);
    const location = {root: this.workspaceRoot, official: false};
    try {
      let inspected, hadTarget: boolean;
      try {
        inspected = await this.inspect(stage.sourceRoot, id);
        hadTarget = await stage.checkTarget(!!existing);
      } catch (error) { throw new AppError('INVALID_PLUGIN_PACKAGE', String(error)); }
      if (existing) {
        const incoming = inspected.pkg.manifest;
        const token = createHmac('sha256', this.confirmationKey)
          .update(JSON.stringify([id, existing.version, existing.revision, existing.pending, stage.digest])).digest('hex');
        if (confirmation !== token) {
          return {kind:'confirmation' as const, conflict:{
            id, name:incoming.name, currentVersion:existing.version, incomingVersion:incoming.version,
            pending:existing.pending, token,
          }};
        }
        try {
          const writes = existing.pending ? await this.initialWrites(id, inspected.pkg, inspected.hooks) : new Map<string,unknown>();
          if (this.activeAttempts.has(id)) throw new AppError('PLUGIN_IN_USE');
          const {enabled} = this.repository.installation(id)!;
          const revision = randomUUID();
          const pkg = stage.replace(existing.revision, hadTarget, () => {
            const published = readPlugin(location.root, id);
            this.repository.replaceInstallation(id, incoming.version, revision, writes);
            return published;
          });
          this.packages.set(id, location);
          this.ready(pkg, inspected.hooks, location, enabled);
          return {kind:'replaced' as const, item:this.catalogItem(this.requirePlugin(id))};
        } catch (error) {
          if (error instanceof AppError) throw error;
          throw new AppError('PLUGIN_INSTALL_FAILED', String(error));
        }
      }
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

  async initialize() {
    await cleanInstallStages(this.workspaceRoot, id => this.repository.installation(id)?.revision);
    this.packages.clear();
    this.errors.clear();
    for (const old of this.registered) old.generation.abort();
    this.registered.length = 0;
    for (const id of this.repository.installedIds()) this.packages.set(id, {root: this.workspaceRoot, official: false});
    if (this.distribution) {
      for (const {id, official} of this.distribution.entries) {
        this.packages.set(id, {root: this.distribution.root, official});
      }
    }
    for (const [id, location] of this.packages) {
      if (this.repository.installation(id)?.pending) {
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
      .map((p) => ({ packageId: p.manifest.id, instance:p.instance, official: p.official, items: p.components, extensions:p.manifest.specVersion === 2 ? p.manifest.ui?.stage_extensions ?? [] : [] }));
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
  runRecord(id: string, runId: string) {
    return this.repository.record(id, runId);
  }
  getValue(id: string, key: string) {
    return this.repository.get(id, key);
  }
  setValue(id: string, key: string, value: unknown) {
    this.repository.set(id, key, value);
  }
  reset(runId: string) {
    this.repository.reset(runId);
  }
  clearOldLogs(sessionId: string, runId: string, execution: string) {
    this.enqueue(() => {
      if (this.executionId(sessionId, runId) === execution) this.repository.clearOldLogs(runId, execution);
    });
  }
  save(runId: string, drafts: Draft[]) {
    for (const d of drafts) this.repository.save(runId, d);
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
  freeze(run: PluginRun, signal: AbortSignal, publish: Publish) {
    const plugins = this.registered.filter((p) => p.enabled).map((p) => ({ ...p }));
    const activeIds = plugins.map(p => p.manifest.id);
    for (const id of activeIds) this.activeAttempts.set(id, (this.activeAttempts.get(id) ?? 0) + 1);
    const invoked = new Set<string>();
    const invoke = async (
      plugin: Plugin,
      hook: Hooks[number],
      input: unknown,
      scope: () => Record<string, unknown>,
      accept: (value: unknown, audit: boolean) => unknown,
    ) => {
      const invocationSignal = AbortSignal.any([signal, plugin.generation.signal]);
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
          { main: plugin.manifest.main!, sources: plugin.sources, hook: hook.name, input, run },
          (op, args) => {
            invocationSignal.throwIfAborted();
            const [key, value] = args;
            if (typeof key !== 'string' || !key.length || key.length > 256) throw Error('无效的键名');
            switch (op) {
              case 'kv.get':
                return this.repository.get(id, key);
              case 'kv.set':
                return this.repository.set(id, key, value);
              case 'runData.get':
              case 'runData.getRecord': {
                if (!this.executionId(run.sessionId, key)) throw Error('无法访问该轮次');
                const record = this.runRecord(id, key);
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
                    sessionId: run.sessionId,
                    runId: run.runId,
                    assistantEntryId: run.assistantMessageId,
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
            this.executionId(run.sessionId, run.runId) !== run.assistantMessageId
          )
            return;
          this.repository.audit(
            randomUUID(),
            run.assistantMessageId,
            run.sessionId,
            run.runId,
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
      outputTags: new Set(
        plugins.flatMap((plugin) => plugin.hooks.find((h) => h.name === 'run:afterGenerate')?.tags ?? []),
      ),
      async afterRender(nodes: Map<string, NodeView>, input: PluginRun['input']) {
        run = { ...run, input };
        for (const p of plugins) {
          const hook = p.hooks.find((h) => h.name === 'context:afterRender');
          if (!hook || signal.aborted) continue;
          const delivered = [...nodes.values()].filter(
            (n) => n.enabled && (n.id !== 'userInput' || run.input !== null),
          );
          const input = {
            nodes: delivered.map((n) => ({
              id: n.id,
              kind: n.kind,
              messages: n.messages.map((m) => ({ ...m.message, messageId: m.entryId, runId: m.runId })),
            })),
          };
          const scope = () => ({ deliveredNodeIds: delivered.map((n) => n.id), changes: [] });
          await invoke(p, hook, input, scope, (value, audit) => {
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
      async afterGenerate(text: string, matches: Hit[]) {
        const drafts: Draft[] = [];
        for (const p of plugins) {
          const hook = p.hooks.find((h) => h.name === 'run:afterGenerate');
          if (!hook || signal.aborted) continue;
          const hits = hook.tags && matches.filter((m) => hook.tags!.includes(m.tag));
          const scope = () => ({
            matchesByTag:
              hook.tags &&
              Object.fromEntries(
                hook.tags.map((tag) => [tag, hits?.filter((hit) => hit.tag === tag).length ?? 0]),
              ),
            hasData: false,
          });
          await invoke(
            p,
            hook,
            hits ? { kind: 'matches', matches: hits } : { kind: 'text', text },
            scope,
            (value, audit) => {
              const data = value === undefined ? undefined : draftSchema.parse(value).data;
              if (data !== undefined)
                drafts.push({
                  generation: p.generation.signal,
                  pluginId: p.manifest.id,
                  version: p.manifest.runDataVersion,
                  json: JSON.stringify(data),
                });
              return audit && auditDetail(() => ({ ...scope(), hasData: data !== undefined }));
            },
          );
        }
        return drafts;
      },
    };
  }
}
export type PluginAttempt = ReturnType<PluginService['freeze']>;
