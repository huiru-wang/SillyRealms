import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { RequestListener, ServerResponse } from 'node:http';
import { extname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { allowsEntry, stagePolicy } from '../apps/web/entry-policy.ts';
import { isWorldResourceRead } from '../apps/server/src/http/origin.ts';
import { authHeader, managementPage, stageOrigin, stagePage, webOrigin } from './runtime-origins.ts';

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.woff2': 'font/woff2', '.json': 'application/json',
};

function reject(response: ServerResponse, status: number) {
  response.writeHead(status).end();
}

export function surface(directory: string, api?: { listener: RequestListener; secret: string }): RequestListener {
  const isolated = api === undefined;
  const origin = isolated ? stageOrigin : webOrigin;
  const csp = stagePolicy([webOrigin]) + '; frame-ancestors ' + webOrigin;
  return async (request, response) => {
    try {
      const raw = request.url ?? '';
      if (request.headers.host !== new URL(origin).host || !raw.startsWith('/') || raw.startsWith('//')) {
        return reject(response, 400);
      }
      const url = new URL(raw, origin);
      const path = url.pathname;
      if (url.origin !== origin || !allowsEntry(path, isolated)) return reject(response, 404);
      response.setHeader('X-Content-Type-Options', 'nosniff');
      if (api && path.startsWith('/api/')) {
        const publicFile = isWorldResourceRead(request.method ?? '', path);
        if (!publicFile && request.headers[authHeader] !== api.secret) return reject(response, 403);
        if (publicFile) response.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
        delete request.headers[authHeader];
        return api.listener(request, response);
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') return reject(response, 405);
      let filename: string;
      if (isolated && stagePage(url)) filename = path.slice(1);
      else if (!isolated && managementPage(url)) filename = 'index.html';
      else if (/^\/assets\/[\w.-]+$/.test(path) && !path.endsWith('.html')) filename = path.slice(1);
      else return reject(response, 404);
      const file = join(directory, filename);
      const info = await stat(file);
      if (!info.isFile()) return reject(response, 404);
      if (filename.endsWith('.html')) {
        response.setHeader('Cache-Control', 'no-store');
        response.setHeader('Content-Security-Policy', isolated ? csp : "frame-ancestors 'none'; object-src 'none'; base-uri 'none'; frame-src " + stageOrigin);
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
