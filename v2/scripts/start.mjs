import { fileURLToPath } from 'node:url'
import { resolve, extname } from 'node:path'
import { readFileSync, existsSync, statSync } from 'node:fs'
import { listen } from '../apps/agent-server/dist/app/standalone.js'

const root = fileURLToPath(new URL('../apps/web/dist/', import.meta.url))
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.map': 'application/json',
  '.svg': 'image/svg+xml',
}
if (!existsSync(root + 'index.html')) throw Error('Build Web first')
listen((path, res) => {
  const file = resolve(root, extname(path) ? '.' + path : 'index.html')
  if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) return false
  res.writeHead(200, {
    'content-type': types[extname(file)] || 'application/octet-stream',
    'x-content-type-options': 'nosniff',
  })
  res.end(readFileSync(file))
  return true
})
