import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const server = createRequire(new URL('../../../server/package.json', import.meta.url));
// Server and the Pi execution dependencies are ESM. A single loader preserves error class identity.
const { register } = server('tsx/esm/api');
const { import: loadModule } = register({ namespace: 'sr-plugin-data' });
const load = (path) => loadModule(path, server.resolve('./package.json'));

export async function startPluginDataServer(initial) {
  const root = await mkdtemp(join(tmpdir(), 'sr-plugin-data-'));
  const db = (await load('./src/infrastructure/database/connection.ts')).openDatabase(join(root, 'database.sqlite'));
  let http;
  try {
    const distribution = initial ?? (await load('./src/infrastructure/initial-data/catalog.ts')).loadInitialData();
    const { PluginService } = await load('./src/domains/plugins/service.ts');
    const services = {
      plugins: new PluginService(db, join(root, 'plugins'), distribution.plugins),
      sessions: { exists: (id) => !!db.prepare('SELECT id FROM sessions WHERE id=?').get(id) },
    };
    await services.plugins.initialize();
    const { emptyUsage, encodeUsage } = await load('./src/shared/usage.ts');
    const usage = encodeUsage(emptyUsage());
    db.exec(`INSERT INTO worlds(id,spec_version,publication_json,name,characters_json,openings_json,state,created_at,updated_at)
      VALUES('w','0.8','{}','World','[]','[]','{}',1,1);
      INSERT INTO sessions(id,world_id,runtime_config,user_character_id,state,created_at,updated_at)
      VALUES('s','w','{"agent_id":"narrative","opening_id":"start"}','c','{}',1,1);
      INSERT INTO threads(session_id,id,created_at,updated_at,usage) VALUES('s','main',1,1,'${usage}');
      INSERT INTO runs(id,session_id,thread_id,agent_id,status,created_at,finished_at,usage) VALUES('r','s','main','narrative','completed',1,2,'${usage}')`);
    const app = new (await load('hono')).Hono();
    const { createPluginRoutes } = await load('./src/domains/plugins/routes.ts');
    const usecases = (await load('./src/domains/plugins/operations/index.ts')).createPluginUsecases(
      {
        plugins: services.plugins,
      },
      (await load('./src/infrastructure/database/transaction.ts')).bindTransaction(db),
    );
    const access = (await load('./src/app/session-access.ts')).bindSessionAccess(
      services.sessions,
      (_id, req) => !req.headers.has('x-test-deny'),
    );
    app.route('/api/v1/plugins', createPluginRoutes(services.plugins, usecases, access));
    app.onError((await load('./src/platform/http/response.ts')).errorHandler);
    let directory;
    for (const [file, type] of [
      ['index.html', 'text/html'],
      ['test.js', 'text/javascript'],
      ['test.css', 'text/css'],
    ]) {
      app.get(
        '/' + file,
        async (c) => new Response(await readFile(join(directory, file)), { headers: { 'Content-Type': type } }),
      );
    }
    http = server('@hono/node-server').serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
    await once(http, 'listening');
    const origin = 'http://127.0.0.1:' + http.address().port;
    return {
      db,
      root,
      services,
      origin,
      serveFixture: (dir) => {
        directory = dir;
        return origin + '/index.html';
      },
      async close() {
        await new Promise((resolve) => http.close(resolve));
        db.close();
        await rm(root, { recursive: true, force: true });
      },
    };
  } catch (error) {
    http?.close();
    db.close();
    await rm(root, { recursive: true, force: true });
    throw error;
  }
}
const { testPluginDistribution } = await load('./src/testing/plugin-distribution.ts');
export const testDistribution = testPluginDistribution;
