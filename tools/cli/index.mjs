import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {createInterface} from 'node:readline';
import {buildReport, elapsed, icon, paint, progress, startupError, startupLog} from './output.mjs';

const [command, ...args] = process.argv.slice(2);
const verbose = args.includes('--verbose');
const ui = progress(verbose);
const started = performance.now();
const node = process.execPath;
let stopped;

async function run(program, args, options = {}, attach) {
  const detached = process.platform !== 'win32';
  const child = spawn(program, args, {detached, stdio: 'inherit', ...options});
  function interrupt(signal) {
    if (stopped) return;
    stopped = signal;
    ui.stop();
    console.log('\n  正在停止…');
    try {
      if (detached) process.kill(-child.pid, signal);
      else child.kill(signal);
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  }
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  try {
    attach?.(child);
    const [code, signal] = await once(child, 'close');
    return code ?? (signal === 'SIGINT' ? 130 : 143);
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }
}

async function build() {
  const pnpm = process.env.npm_execpath;
  const args = [...(pnpm ? [pnpm] : []), ...(!verbose ? ['--reporter=ndjson'] : []), '-r', 'build'];
  const report = buildReport(ui);
  const code = await run(pnpm ? node : 'pnpm', args, verbose ? {} : {stdio: ['ignore', 'pipe', 'inherit']}, child => {
    if (!verbose) createInterface({input: child.stdout}).on('line', report.line);
  });
  if (stopped) return code;
  if (!verbose) report.finish(code);
  if (code) return code;
  const name = '打包发行内容';
  ui.start(name);
  const packed = await run(node, ['distribution/build.mjs']);
  if (!stopped) ui.end(name, packed === 0);
  return packed;
}

async function start() {
  const entry = 'apps/server/dist/main/web.js';
  if (!existsSync(entry)) throw Error('未找到服务端构建产物，请先运行 pnpm build。');
  const name = '启动本地服务';
  ui.start(name);
  let ready, diagnostics = '';
  const code = await run(node, [entry, '--report-ready'], {stdio: ['ignore', 'inherit', 'pipe', 'ipc']}, child => {
    child.stderr.setEncoding('utf8').on('data', chunk => {
      if (ready || verbose) process.stderr.write(chunk);
      else diagnostics += chunk;
    });
    child.once('message', ({url, root}) => {
      if (stopped) return;
      ready = performance.now();
      ui.end(name, true);
      if (diagnostics) process.stderr.write(startupLog(diagnostics));
      const dir = root.startsWith(homedir() + '/') ? '~' + root.slice(homedir().length) : root;
      console.log('\n  ' + icon('🚀', '✓') + paint('1;32', ' 服务已就绪') + paint(2, '  ' + elapsed(started)));
      console.log('  ' + icon('🌐', '›') + ' 本地访问  ' + paint('4;36', url));
      console.log('  ' + icon('📁', '›') + ' 数据目录  ' + dir);
      console.log(paint(2, '\n  按 Ctrl+C 停止服务\n'));
    });
  });
  if (!ready && !stopped) {
    ui.end(name, false);
    if (diagnostics) console.error('  ' + startupError(startupLog(diagnostics)));
    return code || 1;
  }
  if (ready && !code) console.log('  ' + paint(32, '✓ 服务已停止') + paint(2, '  运行 ' + elapsed(ready)));
  return code;
}

async function main() {
  if (!['build', 'dev', 'start'].includes(command) || args.some(arg => arg !== '--verbose' && arg !== '--')) {
    throw Error('用法  pnpm <dev | build | start> [--verbose]');
  }
  const title = {dev: '本地开发', build: '构建', start: '启动'}[command];
  console.log('\n  ' + icon('✨ ', '') + paint('1;36', 'SillyRealms') + paint(2, '  ·  ' + title) + '\n');
  if (command !== 'start') {
    const code = await build();
    if (stopped) return code;
    if (code) {
      console.error('\n  ' + paint('1;31', '构建失败') + (command === 'dev' ? '，服务未启动' : ''));
      if (!verbose) console.error('  完整日志  pnpm ' + command + ' --verbose');
      return code;
    }
    if (command === 'build') {
      console.log('\n  ' + icon('📦', '✓') + paint('1;32', ' 构建完成') + paint(2, '  ' + elapsed(started)) + '\n');
      return 0;
    }
  }
  return start();
}

try {
  process.exitCode = await main();
} catch (error) {
  ui.stop();
  console.error('  ' + paint(31, '✗ ') + (verbose ? error.stack : error.message));
  process.exitCode = 1;
} finally {
  ui.stop();
}
