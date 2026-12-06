import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { build } from 'esbuild';

export const chrome = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium'].find(path => path && existsSync(path));

export async function runBrowserFixture(entry, options = {}, windowSize) {
  const dir = await mkdtemp(join(tmpdir(), 'sr-browser-fixture-'));
  try {
    await build({entryPoints:[entry],bundle:true,jsx:'automatic',outfile:join(dir,'test.js'),...options});
    const page = join(dir,'index.html');
    await writeFile(page, '<title>running</title><div id="root"></div><pre id="result"></pre><script src="test.js"></script>');
    const {stdout} = await promisify(execFile)(chrome, ['--headless','--disable-gpu','--no-first-run',
      '--disable-background-networking','--user-data-dir='+join(dir,'profile'),'--virtual-time-budget=5000',
      ...(windowSize ? ['--window-size='+windowSize] : []), '--dump-dom',pathToFileURL(page).href], {timeout:30000});
    assert.ok(stdout.includes('<title>passed</title>'), stdout);
    return stdout;
  } finally {
    await rm(dir, {recursive:true,force:true,maxRetries:4,retryDelay:100});
  }
}
