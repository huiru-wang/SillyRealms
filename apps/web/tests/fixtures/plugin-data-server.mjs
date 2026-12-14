import {createRequire} from 'node:module';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const server = createRequire(new URL('../../../server/package.json', import.meta.url));
const load = path => server('tsx/cjs/api').require(path, server.resolve('./package.json'));

export async function startPluginDataServer(initial) {
  const root = await mkdtemp(join(tmpdir(), 'sr-plugin-data-'));
  const db = load('./src/infrastructure/database/connection.ts').openDatabase(join(root,'database.sqlite'));
  let http;
  try {
    const distribution = initial ?? load('./src/infrastructure/initial-data/catalog.ts').loadInitialData();
    const {PluginService} = load('./src/domains/plugins/service.ts');
    const services = {plugins: new PluginService(db, join(root,'plugins'), distribution.plugins),
      sessions: {exists: id => !!db.prepare('SELECT id FROM sessions WHERE id=?').get(id)}};
    await services.plugins.initialize();
    db.exec(`INSERT INTO presets(id,type,name,config_json,created_at,updated_at) VALUES('p','narrative','Preset','{}',1,1);
      INSERT INTO worlds(id,spec_version,publication_json,name,characters_json,openings_json,state,created_at,updated_at)
      VALUES('w','0.8','{}','World','[]','[]','{}',1,1);
      INSERT INTO sessions(id,world_id,runtime_config,user_character_id,state,created_at,updated_at)
      VALUES('s','w','{"narrative_preset_id":"p"}','c','{}',1,1);
      INSERT INTO runs(id,session_id,status,created_at,finished_at) VALUES('r','s','completed',1,2)`);
    const app = new (server('hono').Hono)();
    const {createPluginRoutes} = load('./src/domains/plugins/routes.ts');
    const usecases = load('./src/domains/plugins/operations/index.ts').createPluginUsecases({
      plugins: services.plugins, presets: new (load('./src/domains/presets/service.ts').PresetService)(db),
    }, load('./src/infrastructure/database/transaction.ts').bindTransaction(db));
    const access = load('./src/app/session-access.ts').bindSessionAccess(services.sessions, (_id, req) => !req.headers.has('x-test-deny'));
    app.route('/api/v1/plugins', createPluginRoutes(services.plugins,usecases,access));
    app.onError(load('./src/platform/http/response.ts').errorHandler);
    let directory;
    for (const [file, type] of [['index.html','text/html'],['test.js','text/javascript'],['test.css','text/css']]) {
      app.get('/'+file, async c => new Response(await readFile(join(directory, file)), {headers:{'Content-Type':type}}));
    }
    http = server('@hono/node-server').serve({fetch:app.fetch,hostname:'127.0.0.1',port:0});
    await once(http, 'listening');
    const origin = 'http://127.0.0.1:'+http.address().port;
    return {db, root, services, origin, serveFixture: dir => { directory = dir; return origin+'/index.html'; },
      async close() {
        await new Promise(resolve => http.close(resolve));
        db.close();
        await rm(root,{recursive:true,force:true});
      }};
  } catch (error) {
    http?.close();
    db.close();
    await rm(root,{recursive:true,force:true});
    throw error;
  }
}
export const testDistribution = () => load('./src/testing/plugin-distribution.ts').testPluginDistribution();
