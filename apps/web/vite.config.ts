import {defineConfig, loadEnv, type Plugin, type PreviewServer, type ViteDevServer} from 'vite';
import react from '@vitejs/plugin-react';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {localWebOrigins} from '../../scripts/local-network.mts';
import {allowsEntry, stagePolicy} from './entry-policy';

function surface(preview: boolean, hosts: string[]): Plugin {
  const policy = (path: string) => stagePolicy(hosts, path);
  const applyPolicy = (html: string, path: string) =>
    html.replace(/content="default-src[^"]*"/, () => 'content="' + policy(path) + '"');

  function configure(server: ViteDevServer | PreviewServer) {
    server.printUrls = () => {
      const info = server.config.logger.info;
      if (preview) {
        info('  隔离舞台已就绪（5177），由 Web 主站加载。');
      } else {
        const urls = hosts.length > 1 ? hosts.filter(url => url !== 'http://localhost:5176') : hosts;
        info(urls.map(url => '  Web 主站  ' + url + '/').join('\n'));
      }
    };
    server.middlewares.use((req, res, next) => {
      const path = new URL(req.url ?? '/', 'http://localhost').pathname;
      if (!allowsEntry(path, preview)) {
        res.statusCode = 404;
        res.end('Not found');
        return;
      }
      if (preview) res.setHeader('Content-Security-Policy', policy(path) + '; frame-ancestors ' + hosts.join(' '));
      next();
    });
  }

  return {
    name: 'web-entry-boundary',
    transformIndexHtml: (html, context) => preview ? applyPolicy(html, context.path) : html,
    configureServer: configure,
    configurePreviewServer(server) {
      configure(server);
      if (!preview) return;
      // The build may have been produced on another network. Pin its HTML policy to this host.
      server.middlewares.use((req, res, next) => {
        const path = new URL(req.url ?? '/', 'http://localhost').pathname;
        if (!['/frame.html', '/world-component.html'].includes(path) ||
          (req.method !== 'GET' && req.method !== 'HEAD')) return next();
        const file = resolve(server.config.root, server.config.build.outDir, path.slice(1));
        void readFile(file, 'utf8').then(html => {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          res.setHeader('Content-Security-Policy', policy(path) + '; frame-ancestors ' + hosts.join(' '));
          res.end(req.method === 'HEAD' ? undefined : applyPolicy(html, path));
        }).catch(next);
      });
    },
  };
}

export default defineConfig(({mode, command}) => {
  const env = loadEnv(mode, process.cwd(), ''), preview = mode === 'world-preview';
  const web = env.VITE_WEB_ORIGIN;
  if (web !== undefined) {
    const url = new URL(web);
    if (url.origin !== web || !['http:', 'https:'].includes(url.protocol)) throw Error('Invalid VITE_WEB_ORIGIN');
  }
  // Static deployments use their configured origin. Local servers trust only this machine's Web origins.
  const hosts = web ? [web] : command === 'build' ? ['http://127.0.0.1:5176'] : localWebOrigins();
  const api = env.SR_WEB_SERVER_URL ?? 'http://127.0.0.1:' + (env.SERVER_PORT ?? '3001');
  const listener = {
    host: '0.0.0.0', port: preview ? 5177 : 5176, strictPort: true,
    proxy: preview ? undefined : {'/api': {target: api, changeOrigin: false}},
  };
  return {
    clearScreen: false,
    cacheDir: preview ? 'node_modules/.vite-stage' : 'node_modules/.vite',
    plugins: [react(), surface(preview, hosts)],
    appType: preview ? 'mpa' : 'spa',
    resolve: {dedupe: ['react', 'react-dom']},
    server: {
      ...listener,
      fs: {allow: [process.cwd(), resolve('../../packages'), resolve('../../node_modules'), resolve('../../data/initial/interface-themes')]},
    },
    preview: listener,
    build: {
      outDir: resolve(env.SR_WEB_BUILD_ROOT ?? '.', preview ? 'dist-preview' : 'dist'),
      rollupOptions: {input: preview
        ? {stage: resolve(process.cwd(), 'frame.html'), world: resolve(process.cwd(), 'world-component.html')}
        : resolve(process.cwd(), 'index.html')},
    },
  };
});
