import {readFileSync} from 'node:fs';
import {relative, resolve} from 'node:path';
import {stripVTControlCharacters} from 'node:util';

const interactive = process.stdout.isTTY && !process.env.CI && process.env.TERM !== 'dumb';
const color = interactive && !('NO_COLOR' in process.env) && process.env.FORCE_COLOR !== '0';
export const paint = (code, text) => color ? '\x1b[' + code + 'm' + text + '\x1b[0m' : text;
export const icon = (emoji, plain) => color ? emoji : plain;
export function elapsed(since) {
  const seconds = (performance.now() - since) / 1000;
  if (seconds < 60) return seconds.toFixed(1) + 's';
  const minutes = Math.floor(seconds / 60);
  return (minutes >= 60 ? Math.floor(minutes / 60) + 'h ' : '') + minutes % 60 + 'm ' + Math.floor(seconds % 60) + 's';
}

export function progress(verbose) {
  const active = new Map();
  let frame = 0;
  const animate = interactive && !verbose;
  function clear() {
    if (animate) process.stdout.write('\r\x1b[K');
  }
  function draw() {
    if (!animate || !active.size) return;
    const [name, since] = active.entries().next().value;
    const more = active.size > 1 ? ' +' + (active.size - 1) : '';
    const label = name + more + '  ' + elapsed(since);
    clear();
    process.stdout.write('  ' + paint(36, '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'[frame++ % 10]) + ' ' +
      label.slice(0, Math.max(1, (process.stdout.columns - 6) / 2)));
  }
  let timer;
  return {
    start(name) {
      active.set(name, performance.now());
      if (animate && !timer) timer = setInterval(draw, 100).unref();
      if (verbose) console.log('  › ' + name);
      draw();
    },
    end(name, ok) {
      const since = active.get(name);
      active.delete(name);
      if (!active.size) {
        clearInterval(timer);
        timer = undefined;
      }
      clear();
      const width = name.replace(/\p{Script=Han}/gu, '  ').length;
      const gap = ' '.repeat(Math.max(2, 24 - width));
      console.log('  ' + (ok ? paint(32, '✓') : paint(31, '✗')) + ' ' + name +
        (since === undefined ? '' : paint(2, gap + elapsed(since))));
      draw();
    },
    stop() {
      clearInterval(timer);
      if (active.size) clear();
      active.clear();
    },
  };
}

const packages = {
  'apps/server': '服务端', 'apps/web': '前端', 'packages/contracts': '公共契约',
  'packages/sr-ui-compiler': 'UI 编译器', 'packages/sr-sdk': '组件 SDK', 'packages/sr-plugin-sdk': '插件 SDK',
};

function diagnostic(dir, line) {
  const match = /^(.+)\((\d+),(\d+)\): error (TS\d+: .*)$/.exec(line);
  if (!match) return line;
  const [, file, row, column, message] = match;
  const path = relative(process.cwd(), resolve(dir, file));
  const location = paint(31, message) + '\n  ' + paint(36, path + ':' + row + ':' + column);
  if (path.startsWith('..') || !/\.[cm]?[jt]sx?$/.test(path)) return location;
  try {
    const source = readFileSync(path, 'utf8').split(/\r?\n/)[Number(row) - 1];
    if (!source || source.length > 300 || Number(column) > source.length + 1) return location;
    return location + '\n  ' + row + ' │ ' + source + '\n  ' + ' '.repeat(row.length) + ' │ ' +
      source.slice(0, Number(column) - 1).replace(/[^\t]/g, ' ') + paint(31, '^');
  } catch {
    return location;
  }
}

export function summarize(lines) {
  const warnings = new Set();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line === '[plugin vite:reporter]') continue;
    if (line.endsWith(': A comment')) {
      const end = lines.slice(i + 1, i + 10).findIndex(next => next.includes('Rollup cannot interpret'));
      if (end >= 0) {
        warnings.add('Rollup 忽略了位置无效的注解');
        i += end + 1;
        continue;
      }
    }
    if (line.includes('Module level directives cause errors when bundled') && line.includes('"use client"')) {
      warnings.add('打包时忽略了依赖中的 "use client" 指令');
    } else if (line.includes('dynamic import will not move module into another chunk')) {
      const file = line.slice(4, line.indexOf(' is dynamically imported'));
      warnings.add(relative(process.cwd(), file) + ' 同时被静态和动态导入，未单独分包');
    } else if (line.includes('Some chunks are larger')) {
      warnings.add('前端资源包超过 Vite 建议大小');
      while (lines[i + 1]?.startsWith('- ')) i++;
    } else warnings.add(line);
  }
  return warnings;
}

// pnpm emits interleaved lifecycle records for parallel packages. Keep output with its owner.
export function buildReport(ui) {
  const jobs = new Map(), warnings = new Set(), errors = [];
  let fallback;
  return {
    line(raw) {
      let event;
      try { event = JSON.parse(raw); }
      catch { errors.push(stripVTControlCharacters(raw)); return; }
      if (event.level === 'error') {
        fallback = event.err?.message ?? event.message ?? raw;
        return;
      }
      if (event.level === 'warn') warnings.add(event.message ?? raw);
      if (event.name !== 'pnpm:lifecycle') return;
      const dir = relative(process.cwd(), event.wd).replaceAll('\\', '/');
      if (event.script) {
        const name = '构建 ' + (packages[dir] ?? dir);
        jobs.set(dir, {name, lines: [], stderr: []});
        ui.start(name);
      }
      const job = jobs.get(dir);
      if (!job) return;
      if (event.line !== undefined) {
        const line = stripVTControlCharacters(event.line);
        job.lines.push(line);
        if (event.stdio === 'stderr' || /\bwarn(ing)?\b/i.test(line)) job.stderr.push(line);
      }
      if (event.exitCode !== undefined) {
        ui.end(job.name, event.exitCode === 0);
        if (event.exitCode) {
          for (const line of job.lines) errors.push(diagnostic(dir, line));
        } else {
          for (const warning of summarize(job.stderr)) warnings.add(warning);
        }
        jobs.delete(dir);
      }
    },
    finish(code) {
      ui.stop();
      for (const [dir, job] of jobs) {
        if (code) for (const line of job.lines) errors.push(diagnostic(dir, line));
      }
      if (warnings.size) {
        console.warn('\n  ' + paint(33, '⚠ ' + warnings.size + ' 类构建警告') + paint(2, '  加 --verbose 查看详情'));
        for (const warning of warnings) console.warn('    · ' + warning);
        console.warn();
      }
      if (errors.length) console.error(errors.join('\n'));
      else if (code && fallback) console.error(fallback);
    },
  };
}

export function startupError(raw) {
  const port = raw.match(/EADDRINUSE[^\n]*:(\d+)\b/)?.[1];
  if (port) return '端口 ' + port + ' 已被占用 (EADDRINUSE)\n  查看占用  lsof -nP -iTCP:' + port + ' -sTCP:LISTEN';
  return raw.trim();
}

export function startupLog(raw) {
  return raw.replace(/^\(node:\d+\) ExperimentalWarning: SQLite is an experimental feature[^\n]*\n(?:\(Use [^\n]*--trace-warnings[^\n]*\)\n)?/gm,
    paint(2, '  ℹ 当前 Node.js 版本将 SQLite 标记为实验性功能') + '\n');
}
