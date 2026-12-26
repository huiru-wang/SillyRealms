import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { RequestListener, ServerResponse } from 'node:http';
import { extname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { authHeader } from '@sillyrealms/contracts/native';

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.woff2': 'font/woff2', '.json': 'application/json',
};

function reject(response: ServerResponse, status: number) {
  response.writeHead(status).end();
}

export function surface(directory: string, origins:{webOrigin:string;stageOrigin:string}, api?: { listener: RequestListener; secret: string|null }): RequestListener {
  const {webOrigin,stageOrigin}=origins;
  const isolated = api === undefined;
  const origin = isolated ? stageOrigin : webOrigin;
  return async (request, response) => {
    try {
      const raw = request.url ?? '';
      if (request.headers.host !== new URL(origin).host || !raw.startsWith('/') || raw.startsWith('//')) {
        return reject(response, 400);
      }
      const url = new URL(raw, origin);
      const path = url.pathname;
      if (url.origin !== origin) return reject(response, 404);
      response.setHeader('X-Content-Type-Options', 'nosniff');
      if (api && path.startsWith('/api/')) {
        const publicFile = ['GET','HEAD'].includes(request.method??'') && path.startsWith('/api/v1/assets/');
        if (!publicFile && api.secret!==null && request.headers[authHeader] !== api.secret) return reject(response, 403);
        if (publicFile) response.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
        delete request.headers[authHeader];
        return api.listener(request, response);
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') return reject(response, 405);
      let filename: string;
      if (isolated && (path==='/frame.html'||path==='/esbuild.wasm')) filename = path.slice(1);
      else if (!isolated && (path==='/'||path==='/index.html')) filename = 'index.html';
      else if (/^\/assets\/[\w.-]+$/.test(path) && !path.endsWith('.html')) filename = path.slice(1);
      else return reject(response, 404);
      const file = join(directory, filename);
      const info = await stat(file);
      if (!info.isFile()) return reject(response, 404);
      if (filename.endsWith('.html')) {
        response.setHeader('Cache-Control', 'no-store');
        response.setHeader('Content-Security-Policy', isolated ? 'frame-ancestors ' + webOrigin : "frame-ancestors 'none'; object-src 'none'; base-uri 'none'; frame-src " + stageOrigin);
      }
      response.setHeader('Content-Length', info.size);
      response.setHeader('Content-Type', mime[extname(filename)] ?? 'application/octet-stream');
      if (request.method === 'HEAD') response.end();
      else await pipeline(createReadStream(file), response);
    } catch (error) {
      if (response.destroyed || response.headersSent) return;
      reject(response, (error as NodeJS.ErrnoException).code === 'ENOENT' ? 404 : 500);
    }
  };
}
