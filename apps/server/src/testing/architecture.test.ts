import { readFileSync, readdirSync } from 'node:fs';
import ts from 'typescript';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../', import.meta.url));
const lint = new ESLint({ cwd: root, overrideConfigFile: join(root, 'eslint.config.mjs') });

// Loading ESLint's TypeScript parser is fixture setup, independent of the boundary assertions.
beforeAll(async () => {
  await lint.lintText('', { filePath: join(root, 'src/testing/architecture-fixture.ts') });
}, 15000);

async function boundaryMessages(file: string, source: string) {
  const results = await lint.lintText(source, { filePath: join(root, 'src', file) });
  return results.flatMap(result => result.messages
    .filter(message => message.ruleId === 'architecture/boundaries')
    .map(message => message.messageId));
}

describe('Server architecture boundaries', () => {
  const flow = 'domains/narrative/execute.ts';
  const service = 'domains/state/service.ts';
  const repo = 'domains/worlds/repository.ts';
  const routes = 'domains/state/routes.ts';

  it('allows only the mount to assemble production routes', async () => {
    expect(await boundaryMessages('app/mount.ts', "import { createStateRoutes } from '../domains/state/routes.js';")).toEqual([]);
    for (const file of ['domains/state/index.ts', service, flow, 'domains/worlds/routes.ts']) {
      expect(await boundaryMessages(file, "export { createStateRoutes } from '../state/routes.js';")).toContain('routeEntry');
    }
    expect(await boundaryMessages(routes, "import { Hono } from 'hono';")).toEqual([]);
    expect(await boundaryMessages(service, "import type { Context } from 'hono';")).toContain('reverse');
    expect(await boundaryMessages(routes, "import type { Services } from '../../app/services.js';")).toContain('reverse');
    expect(await boundaryMessages('domains/state/index.ts', "export * from './service.js';")).toContain('wildcard');
  });

  it('requires explicit public entries for all consumers including external tests', async () => {
    for (const file of [flow, 'domains/narrative/execute.test.ts']) {
      for (const [domain, reason] of [['context', 'contextEntry'], ['world-updates', 'worldUpdatesEntry'], ['sessions', 'module']]) {
        for (const statement of [
          `import { fn } from '../${domain}/internal.js';`, `export type { T } from '../${domain}/types.js';`,
          `const target = import('../${domain}/internal.js');`, `type T = import('../${domain}/internal.js').T;`,
          `const target = require('../${domain}/internal.js');`, `import '../${domain}';`,
        ]) expect(await boundaryMessages(file, statement)).toContain(reason);
        expect(await boundaryMessages(file, `import type { T } from '../${domain}/index.js';`)).toEqual([]);
      }
    }
    expect(await boundaryMessages('domains/context/prepare.test.ts', "import { projectHistory } from './stages/history/index.js';")).toEqual([]);
  });

  it('keeps repositories private and ordinary service dependencies read-only', async () => {
    for (const source of [
      "import type { SessionService as Reader } from '../sessions/index.js';",
      "import type * as SessionReader from '../sessions/index.js';",
      "import * as sessions from '../sessions/index.js';",
      "type S = import('../sessions/index.js').SessionService;",
      "type S = typeof import('../sessions/index.js');",
      "const sessions = require('../sessions/index.js');",
      "import { createSessionUsecase } from '../sessions/index.js';",
    ]) expect(await boundaryMessages(service, source)).toContain('readonly');
    expect(await boundaryMessages(service, "import type { SessionReader } from '../sessions/index.js';")).toEqual([]);
    expect(await boundaryMessages(service, "import { narrativeResourceVariables } from '../worlds/index.js';")).toEqual([]);
    for (const [file, path] of [
      ['domains/worlds/routes.ts', './repository.js'], ['domains/worlds/index.ts', './repository.js'],
      ['domains/worlds/operations/delete-world.ts', '../repository.js'], [flow, '../worlds/repository.js'],
    ] as const) expect(await boundaryMessages(file, `import { WorldRepository } from '${path}';`)).toContain('repository');
    expect(await boundaryMessages('domains/worlds/service.ts', "import { WorldRepository as R } from './repository.js'; const Alias = R; export { Alias };")).toContain('repository');
    expect(await boundaryMessages('domains/worlds/service.ts', "import { WorldRepository } from './repository.js';")).toEqual([]);
    expect(await boundaryMessages(repo, "import type { SessionReader } from '../sessions/index.js';")).toContain('reverse');
  });

  it('keeps storage, transaction and table ownership independent of directory depth', async () => {
    expect(await boundaryMessages('infrastructure/database/example.ts', "import { DatabaseSync } from 'node:sqlite'; const db = new DatabaseSync(':memory:'); db.exec('CREATE TABLE example(id TEXT)');")).toEqual([]);
    expect(await boundaryMessages(repo, "import { transaction } from '../../infrastructure/database/transaction.js';")).toEqual([]);
    expect(await boundaryMessages(service, "import type { JsonObject } from '../../infrastructure/database/connection.js';")).toEqual([]);
    expect(await boundaryMessages(flow, "import type { TransactionRunner } from '../../infrastructure/database/transaction.js';")).toEqual([]);
    expect(await boundaryMessages(flow, "import { openDatabase } from '../../infrastructure/database/connection.js';")).toContain('lifecycle');
    for (const file of [routes, service, flow]) {
      expect(await boundaryMessages(file, "import { transaction } from '../../infrastructure/database/transaction.js';")).toContain('storage');
      expect(await boundaryMessages(file, "db.prepare('SELECT * FROM entries');")).toContain('sqlLayer');
    }
    for (const table of ['entries', 'runs', 'plugin_run_data']) {
      expect(await boundaryMessages(repo, `db.prepare('SELECT * FROM ${table}');`)).toContain('table');
    }
    expect(await boundaryMessages('domains/sessions/repository.ts', "db.prepare('DELETE FROM world_tag_order');")).toContain('table');
    expect(await boundaryMessages(repo, "db.prepare('SELECT * FROM world_tag_order');")).toEqual([]);
  });

  it('isolates context from orchestration and events, including through public entries', async () => {
    for (const source of [
      "import { createNarrativeUsecases } from '../narrative/index.js';",
      "import { createSessionUsecase } from '../sessions/index.js';",
      "import type { CreateSession } from '../sessions/operations/create.js';",
      "import type { EventHub } from '../../infrastructure/events/event-hub.js';",
    ]) expect(await boundaryMessages('domains/context/prepare.ts', source)).toContain('contextDependency');
    expect(await boundaryMessages('domains/context/prepare.ts', "import type { SessionService } from '../sessions/index.js'; import { compactHistory } from './stages/compact/index.js';")).toEqual([]);
    for (const file of ['shared/example.ts', 'platform/example.ts']) {
      expect(await boundaryMessages(file, "import type { SessionReader } from '../domains/sessions/index.js';")).toContain('leaf');
      expect(await boundaryMessages(file, "import type { ModelClient } from '../infrastructure/model/client.js';")).toContain('leaf');
    }
    expect(await boundaryMessages('shared/example.ts', "import { readFile } from 'node:fs/promises';")).toContain('leaf');
  });

  it('preserves SDK, infrastructure and adapter boundaries', async () => {
    const pi = 'infrastructure/model/adapters/pi/client.ts';
    for (const target of ['../../../../domains/models/index.js', '../../../../platform/http/response.js', '../../../../app/services.js']) {
      expect(await boundaryMessages(pi, `import type { T } from '${target}';`)).toContain('infrastructure');
    }
    for (const target of ['../../../database/connection.js', '../../../events/event-hub.js']) {
      expect(await boundaryMessages(pi, `import type { T } from '${target}';`)).toContain('pi');
    }
    expect(await boundaryMessages(pi, "import { DatabaseSync } from 'node:sqlite';")).toContain('lifecycle');
    expect(await boundaryMessages(pi, "import { streamSimple } from '@earendil-works/pi-ai';")).toEqual([]);
    const agentPi = 'domains/agent/pi/run.ts';
    const loopImport = "import { runAgentLoop } from '@earendil-works/pi-agent-core';";
    expect(await boundaryMessages(agentPi, loopImport)).toEqual([]);
    const bindingPath = '../../../infrastructure/model/adapters/pi/binding.js';
    expect(await boundaryMessages(agentPi, `import type { BindPiRequest } from '${bindingPath}';`)).toEqual([]);
    expect(await boundaryMessages(agentPi, `import { createPiModels } from '${bindingPath}';`)).toContain('adapter');
    expect(await boundaryMessages(pi, loopImport)).toContain('sdk');
    expect(await boundaryMessages(agentPi, "import type { Model } from '@earendil-works/pi-ai';")).toContain('sdk');
    expect(await boundaryMessages('domains/agent/execute.ts', loopImport)).toContain('sdk');
    for (const file of [flow, routes, 'infrastructure/model/client.ts', 'domains/narrative/execute.test.ts']) {
      for (const source of [
        "import { runAgentLoop } from '@earendil-works/pi-agent-core';",
        "import type { Model } from '@earendil-works/pi-ai';",
        "export type { Context } from '@earendil-works/pi-ai';",
        "const models = import('@earendil-works/pi-ai/providers/all');",
        "type Message = import('@earendil-works/pi-ai').AssistantMessage;",
      ]) expect(await boundaryMessages(file, source)).toContain('sdk');
    }
    expect(await boundaryMessages(flow, "import type { PiClient } from '../../infrastructure/model/adapters/pi/client.js';")).toContain('adapter');
    expect(await boundaryMessages('app/usecases.ts', "import { PiClient } from '../infrastructure/model/adapters/pi/client.js';")).toEqual([]);
    expect(await boundaryMessages('infrastructure/events/event-hub.ts', "import type { Reader } from '../../domains/sessions/index.js';")).toContain('infrastructure');
  });

  it('keeps legacy roots and test fixtures out of production dependencies', async () => {
    expect(await boundaryMessages('modules/example/service.ts', 'export const value = 1;')).toContain('root');
    expect(await boundaryMessages('app/usecases.ts',
      "import { createScriptedProvider } from '../infrastructure/model/adapters/pi/testing/provider.js';")).toContain('reverse');
    expect(await boundaryMessages(service, "import { fixture } from '../../testing/fixtures.js';")).toContain('reverse');
    expect(await boundaryMessages(service, "import type { EventHub } from '../../infrastructure/events/event-hub.js';")).toContain('reverse');
    expect(await boundaryMessages('domains/state/index.ts', "export { routes } from './routes';")).toContain('routeEntry');
  });

  it('loads each public business entry without a runtime cycle or HTTP router', () => {
    const src = join(root, 'src');
    const visited = new Set<string>();
    function visit(file: string, chain: string[]) {
      if (visited.has(file)) return;
      const path = relative(src, file);
      if (chain.includes(path)) throw new Error('Runtime import cycle: ' + [...chain, path].join(' -> '));
      expect(path).not.toMatch(/^(?:domains\/[^/]+\/routes\.ts|platform\/http\/|app\/)/);
      const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
      for (const statement of source.statements) {
        if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
        if (!statement.moduleSpecifier || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
        const specifier = statement.moduleSpecifier.text;
        if (!specifier.startsWith('.')) continue;
        if (ts.isImportDeclaration(statement)) {
          const clause = statement.importClause;
          if (clause?.isTypeOnly || (!clause?.name && clause?.namedBindings && ts.isNamedImports(clause.namedBindings)
            && clause.namedBindings.elements.every(element => element.isTypeOnly))) continue;
        } else if (statement.isTypeOnly || (statement.exportClause && ts.isNamedExports(statement.exportClause)
          && statement.exportClause.elements.every(element => element.isTypeOnly))) continue;
        const target = resolve(dirname(file), specifier.replace(/\.js$/, '.ts'));
        if (target.startsWith(src + '/') && /\.(ts|mjs)$/.test(target)) visit(target, [...chain, path]);
      }
      visited.add(file);
    }
    for (const domain of readdirSync(join(src, 'domains'))) visit(join(src, 'domains', domain, 'index.ts'), []);
  });
});
