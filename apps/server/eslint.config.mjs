import { isBuiltin } from 'node:module';
import { basename, dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import tseslint from 'typescript-eslint';

const sourceRoot = fileURLToPath(new URL('./src/', import.meta.url));
const tables = {
  plugins: ['plugins','plugin_data'],
  models: ['api_model_configs'],
  settings: ['app_settings'],
  worlds: ['worlds', 'world_tags', 'tags'],
  sessions: ['sessions'],
  agent: ['agent_definitions'],
  threads: ['threads','runs','entries','run_data'],
  state: [],
};
const businessTables = new Set(Object.values(tables).flat());
const sourcePath = file => relative(sourceRoot, file).split(sep).join('/');
const domainOwner = path => /^domains\/([^/]+)(?:\/|$)/.exec(path)?.[1] ?? null;
const flowDomains = new Set(['context', 'capabilities', 'initialize']);
const isOperation = path => flowDomains.has(domainOwner(path)) || path.startsWith('domains/worlds/updates/') || /^domains\/[^/]+\/operations\//.test(path);
const isRoutes = path => /^(?:domains|module)\/[^/]+\/routes\.ts$/.test(path);
const isHttp = path => path.startsWith('platform/http/') || isRoutes(path) || path === 'domains/threads/run-query.ts';
// Named public contracts that a service may consume without acquiring a writer.
// Readers are structural interfaces with compile-time negative tests in testing/reader-contracts.
const pureExports = new Set(['models:providerErrorCode','models:hasInputUsageReport','models:normalizeUsage','agent:parseAgent','worlds:narrativeResourceVariables']);
const readerTypes = new Set(['agent:AgentReader','agent:ExecutionStats','agent:RunUsage','models:ModelReader', 'models:ModelThinkingReader', 'settings:SettingsReader',
  'threads:RunMessage','threads:RunUsage','threads:RunOptions','threads:ThreadLifecycle', 'threads:MessageInput','threads:LoadedMaterial','threads:SessionEntry','sessions:SessionReader', 'worlds:WorldReader', 'worlds:World', 'worlds:WorldCard', 'sessions:Session']);
const contextValues = new Set(['agent:bindTool','agent:emptyUsage','agent:measuredStream','agent:summarize','agent:toPiMessage','worlds:narrativeResourceVariables', 'models:supportsMidConversationSystemMessages']);
const contextTypes = new Set([
  'threads:Checkpoint','threads:SessionEntry','agent:AgentDefinition','agent:AgentRegistry','agent:ToolDisplays','agent:ExecutionStats','agent:SRToolDefinition',
  'models:ChatModel', 'models:ModelConfig', 'models:ModelService',
  'threads:ThreadHistoryReader', 'sessions:LoadedMaterial', 'sessions:Session', 'sessions:SessionEntry', 'sessions:SessionService',
  'settings:SettingsReader', 'state:StateService', 'state:StateViews', 'worlds:World', 'worlds:WorldCard', 'worlds:WorldService',
]);
const composition = path => path.startsWith('app/');
const jsonTypes = new Set(['JsonObject', 'JsonValue']);

function typeOnly(node) {
  return node.importKind === 'type' || node.exportKind === 'type'
    || (node.specifiers?.length > 0 && node.specifiers.every(item => item.importKind === 'type' || item.exportKind === 'type'));
}
function importedName(specifier) {
  return specifier.imported?.name ?? specifier.imported?.value ?? specifier.local?.name;
}

const boundaries = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      root: 'Server production files belong to app, domains, module, infrastructure, shared or platform.',
      routeEntry: 'Only app/mount.ts mounts domain routes.',
      leaf: 'Shared and platform utilities must remain independent of higher layers.',
      repository: 'Repository and stored row types are private to the owning module.',
      infrastructure: 'Infrastructure cannot depend on business modules, usecases, HTTP or composition.',
      sdk: 'Import Pi SDKs at their model, agent or composition boundary.',
      module: 'Cross-domain imports must use the explicit domain index.ts.',
      worldUpdatesEntry: 'World update consumers must import only domains/worlds/index.ts, including public types.',
      contextEntry: 'Context consumers must import only domains/context/index.ts, including public types.',
      contextDependency: 'Context preparation cannot depend on other usecases or event transport infrastructure.',
      readonly: 'Cross-module module dependencies must be named type-only domain types or explicit Readers, never a full Service.',
      wildcard: 'Export explicit public types and capabilities; wildcard exports can leak module internals.',
      reverse: 'Dependency reverses the domain, HTTP, or composition boundary.',
      storage: 'Database capabilities belong in Repositories; usecases may receive only TransactionRunner.',
      lifecycle: 'Only server/database infrastructure may open or close the database.',
      sqlLayer: 'SQL belongs in the owning Repository, not routes, usecases or Services.',
      table: '{{module}} Repository cannot implement SQL for table {{table}}.',
    },
  },
  create(context) {
    const filename = context.filename;
    const localPath = sourcePath(filename);
    const owner = domainOwner(localPath);
    const isTransport = isHttp(localPath);
    const isUsecase = isOperation(localPath) && !isTransport;
    const isModule = owner !== null && !isTransport && !isUsecase && localPath !== 'domains/' + owner + '/index.ts';
    const isTest = /\.test\.ts$/.test(filename) || localPath.startsWith('testing/');
    const isRepository = localPath === 'domains/' + owner + '/repository.ts';
    const isService = localPath === 'domains/' + owner + '/service.ts';
    const isContext = owner === 'context';
    const isShared = localPath.startsWith('shared/');
    const isPlatform = localPath.startsWith('platform/');
    const isDatabase = localPath.startsWith('infrastructure/database/');
    const isInfrastructure = localPath.startsWith('infrastructure/');
    const threadExecution = localPath.startsWith('domains/threads/operations/');
    const contextBudget = ['domains/context/build-messages.ts','domains/context/input-budget.ts'].includes(localPath);
    const agentRuntime = owner === 'agent';
    const readsPiModels = (isTest && (isContext || owner === "sessions")) || agentRuntime || threadExecution || owner === 'models' || localPath === 'app/usecases.ts'
      || localPath === 'domains/capabilities/stage-plugin.test.ts';
    const isServer = localPath === 'app/server.ts';
    const privateImports = new Set();

    function checkImport(node, source, exporting = false, explicitTypes) {
      if (typeof source !== 'string') return;
      const typesOnly = explicitTypes !== undefined || typeOnly(node);
      const names = explicitTypes ?? node.specifiers?.map(importedName) ?? [];
      const transcriptTypes = typesOnly && ['domains/threads/repository.ts', 'domains/context/stages/render/index.ts'].includes(localPath);
      if ((!readsPiModels && !transcriptTypes && /^@earendil-works\/pi-ai(?:\/|$)/.test(source))
        || (!agentRuntime && !contextBudget && /^@earendil-works\/pi-coding-agent(?:\/|$)/.test(source))
        || (!threadExecution && !agentRuntime && !(isContext && typesOnly) && /^@earendil-works\/pi-agent-core(?:\/|$)/.test(source))) {
        context.report({ node, messageId: 'sdk' });
        return;
      }
      if (!isTest && isShared && isBuiltin(source) && !['util', 'path'].includes(source.replace(/^node:/, ''))) {
        context.report({ node, messageId: 'leaf' });
        return;
      }
      if (!isTest && !isTransport && (owner || isShared || isInfrastructure) && (source === 'hono' || source.startsWith('hono/'))) {
        context.report({ node, messageId: 'reverse' });
      }
      if (!isTest && source === 'node:sqlite' && !isDatabase && !isServer) {
        if (isTransport || isUsecase || !typesOnly || (!isService && !isRepository && localPath !== 'app/services.ts')) {
          context.report({ node, messageId: 'lifecycle' });
        }
      }
      if (!source.startsWith('.') && !source.startsWith('/')) return;
      const targetPath = resolve(dirname(filename), source);
      const resolved = sourcePath(targetPath).replace(/\.js$/, '.ts');
      const target = ['routes', 'repository', 'service'].includes(basename(resolved)) ? resolved + '.ts' : resolved;
      const targetOwner = domainOwner(target);
      const targetIndex = target === 'domains/' + targetOwner + '/index.ts';
      const targetService = target === 'domains/' + targetOwner + '/service.ts';
      const repository = target === 'domains/' + targetOwner + '/repository.ts';
      if (isRoutes(target) && localPath !== 'app/mount.ts' && !(isTest && owner === targetOwner)) {
        context.report({ node, messageId: 'routeEntry' });
        return;
      }
      if (!isTest && (isShared || isPlatform) && (targetOwner || composition(target) || target.startsWith('infrastructure/') ||
          (!isTransport && isHttp(target)) || (isPlatform && target.startsWith('shared/')))) {
        context.report({ node, messageId: 'leaf' });
        return;
      }
      if (repository && (exporting || targetOwner !== owner || (!isService && !isTest))) {
        context.report({ node, messageId: 'repository' });
        return;
      }
      if (repository && node.specifiers) {
        for (const specifier of node.specifiers) privateImports.add(specifier.local.name);
      }
      const contextImportsFlow = targetOwner && targetOwner !== owner && (
        isOperation(target) || (targetIndex && (!names.length || names.some((name, i) => {
          const specifier = node.specifiers?.[i];
          if (specifier && specifier.type !== 'ImportSpecifier') return true;
          const allowed = typesOnly || specifier?.importKind === 'type' ? contextTypes : contextValues;
          return !allowed.has(targetOwner + ':' + name);
        }))));
      if (!isTest && isContext && (contextImportsFlow || target.startsWith('infrastructure/events/'))) {
        context.report({ node, messageId: 'contextDependency' });
        return;
      }
      if (!isTest && isInfrastructure && (targetOwner || isHttp(target) || composition(target))) {
        context.report({ node, messageId: 'infrastructure' });
        return;
      }
      if (targetOwner && targetOwner !== owner && !targetIndex && !isRoutes(target)) {
        const messageId = targetOwner === 'context' ? 'contextEntry' : target.startsWith('domains/worlds/updates/') ? 'worldUpdatesEntry' : 'module';
        context.report({ node, messageId });
        return;
      }
      if (!isTest && ((target.startsWith('module/') && (owner || isShared || isPlatform || isInfrastructure)) ||
          (localPath.startsWith('module/') && composition(target)))) {
        context.report({ node, messageId: 'reverse' });
        return;
      }
      if (isTest) return;
      if (target.startsWith('testing/') || target.includes('/testing/') || target.endsWith('.test.ts')) {
        context.report({ node, messageId: 'reverse' });
        return;
      }
      if ((owner && !isTransport && (isHttp(target) || composition(target)))
        || (isModule && isOperation(target)) || (isTransport && composition(target))
        || (owner && target === 'domains/' + owner + '/index.ts' && !isTransport)) {
        context.report({ node, messageId: 'reverse' });
        return;
      }
      if (owner && targetOwner !== owner && targetOwner && exporting) {
        context.report({ node, messageId: 'reverse' });
        return;
      }
      if ((isRepository && targetService) || (isModule && target.startsWith('infrastructure/events/'))) {
        context.report({ node, messageId: 'reverse' });
        return;
      }
      if (target.startsWith('infrastructure/database/') && !isDatabase && !isServer) {
        if (names.includes('openDatabase')) {
          context.report({ node, messageId: 'lifecycle' });
          return;
        }
        if (isTransport) {
          context.report({ node, messageId: 'storage' });
          return;
        }
        if (owner && !isUsecase && !isRepository) {
          if (target !== 'infrastructure/database/connection.ts' || !typesOnly || !names.length || names.some(name => !jsonTypes.has(name))) {
            context.report({ node, messageId: 'storage' });
          }
          return;
        }
        if (isUsecase) {
          const json = target === 'infrastructure/database/connection.ts' && names.length > 0 && names.every(name => jsonTypes.has(name));
          const transaction = target === 'infrastructure/database/transaction.ts' && names.length === 1 && names[0] === 'TransactionRunner';
          if (!typesOnly || (!json && !transaction)) context.report({ node, messageId: 'storage' });
          return;
        }
      }
      if (targetOwner !== null && targetOwner !== owner) {
        if (isRepository) context.report({ node, messageId: 'reverse' });
        else if (isModule && (!names.length || names.some((name, i) => {
          const specifier = node.specifiers?.[i];
          if (specifier && specifier.type !== 'ImportSpecifier') return true;
          const type = typesOnly || specifier?.importKind === 'type';
          return !(type ? readerTypes : pureExports).has(targetOwner + ':' + name);
        }))) {
          context.report({ node, messageId: 'readonly' });
        }
      }
    }

    function checkSqlText(node, value) {
      if (!isRepository || typeof value !== 'string' || !/\b(?:SELECT|FROM|JOIN|INSERT|INTO|UPDATE|DELETE)\b/i.test(value)) return;
      for (const table of businessTables) {
        if (tables[owner]?.includes(table)) continue;
        if (new RegExp('\\b' + table + '\\b', 'i').test(value)) {
          context.report({ node, messageId: 'table', data: { module: owner, table } });
        }
      }
    }

    function privateExport(node, name) {
      if (privateImports.has(name)) context.report({ node, messageId: 'repository' });
    }

    return {
      Program(node) {
        if (!/^(app|domains|module|infrastructure|platform|shared|testing)\//.test(localPath)) {
          context.report({ node, messageId: 'root' });
        }
      },
      ImportDeclaration: node => checkImport(node, node.source.value),
      'ExportNamedDeclaration:exit'(node) {
        if (node.source) checkImport(node, node.source.value, true);
        else {
          for (const specifier of node.specifiers) privateExport(node, specifier.local.name);
          if (node.declaration?.id) privateExport(node, node.declaration.id.name);
          if (node.declaration?.type === 'VariableDeclaration') {
            for (const item of node.declaration.declarations) {
              if (item.id.type === 'Identifier') privateExport(node, item.id.name);
            }
          }
        }
      },
      ExportAllDeclaration(node) {
        if (!isTest) context.report({ node, messageId: 'wildcard' });
        checkImport(node, node.source.value, true);
      },
      ExportDefaultDeclaration(node) {
        if (node.declaration.type === 'Identifier') privateExport(node, node.declaration.name);
      },
      VariableDeclarator(node) {
        if (node.id.type === 'Identifier' && node.init?.type === 'Identifier' && privateImports.has(node.init.name)) {
          privateImports.add(node.id.name);
        }
      },
      TSTypeAliasDeclaration(node) {
        if (node.typeAnnotation.type === 'TSTypeReference' && node.typeAnnotation.typeName.type === 'Identifier'
          && privateImports.has(node.typeAnnotation.typeName.name)) privateImports.add(node.id.name);
      },
      ImportExpression: node => checkImport(node, node.source.value),
      TSImportType(node) {
        const source = node.source.value;
        const name = node.qualifier?.type === 'Identifier' && !node.isTypeOf ? node.qualifier.name : undefined;
        checkImport(node, source, false, name ? [name] : []);
      },
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type === 'Identifier' && callee.name === 'require') checkImport(node, node.arguments[0]?.value);
        if (isTest || isDatabase || callee.type !== 'MemberExpression') return;
        const method = callee.computed ? callee.property.value : callee.property.name;
        if (!isServer && method === 'close') {
          const receiver = callee.object.type === 'MemberExpression' ? callee.object.property.name : callee.object.name;
          if (['db', 'database', 'connection'].includes(receiver)) context.report({ node, messageId: 'lifecycle' });
        }
        if (isRepository || (method !== 'prepare' && method !== 'exec')) return;
        if (method === 'exec' && callee.object.type === 'Literal' && callee.object.regex) return;
        context.report({ node, messageId: 'sqlLayer' });
      },
      Literal: node => checkSqlText(node, node.value),
      TemplateElement: node => checkSqlText(node, node.value.cooked),
    };
  },
};

export default [
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.ts'],
    plugins: { architecture: { rules: { boundaries } } },
    rules: { 'architecture/boundaries': 'error' },
  },
];
