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

export async function runBrowserFixture(entry, options = {}, windowSize, {sandboxed = false, serveFixture} = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'sr-browser-fixture-'));
  try {
    await build({entryPoints:[entry],bundle:true,jsx:'automatic',outfile:join(dir,'test.js'),...options});
    const page = join(dir,'index.html');
    const sheet = existsSync(join(dir,'test.css')) ? '<link rel="stylesheet" href="test.css">' : '';
    const fixture = sheet + '<title>running</title><div id="root"></div><pre id="result"></pre><script src="test.js"></script>';
    if (sandboxed) {
      await writeFile(join(dir,'frame.html'),fixture);
      await writeFile(page,`<title>running</title><pre id="result"></pre>
        <script>onmessage = ({source,data}) => {
          if (source !== document.querySelector('iframe')?.contentWindow) return;
          document.title = data.title;
          document.getElementById('result').textContent = data.error || '';
        }</script>
        <iframe sandbox="allow-scripts allow-same-origin" allow="autoplay" src="frame.html" style="position:fixed;inset:0;width:100%;height:100%;border:0"></iframe>`);
    } else {
      await writeFile(page,fixture);
    }
    const {stdout} = await promisify(execFile)(chrome, ['--headless','--disable-gpu','--no-first-run',
      '--disable-background-networking','--user-data-dir='+join(dir,'profile'),'--virtual-time-budget=5000',
      ...(windowSize ? ['--window-size='+windowSize] : []), '--dump-dom',(serveFixture ? serveFixture(dir) : pathToFileURL(page).href)], {timeout:30000});
    assert.ok(stdout.includes('<title>passed</title>'), stdout);
    return stdout;
  } finally {
    await rm(dir, {recursive:true,force:true,maxRetries:4,retryDelay:100});
  }
}
