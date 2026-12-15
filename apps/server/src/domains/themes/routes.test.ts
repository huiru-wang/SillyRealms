import {mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect, it, vi} from 'vitest';
import {linkSync} from 'node:fs';
import {readThemeDirectory} from '@sillyrealms/sdk/theme-directory';
import {resolveTheme} from '@sillyrealms/sdk/theme-palette';
import {readThemeZip} from './archive.js';

vi.mock(import('node:fs'), async original => {
  const fs = await original();
  return {...fs, linkSync: vi.fn(fs.linkSync)};
});
import {loadInitialData} from '../../infrastructure/initial-data/catalog.js';
import {errorHandler} from '../../platform/http/response.js';
import {createThemeFiles} from './service.js';
import {createThemeRoutes} from './routes.js';
import {MarkdownStyles} from '../markdown-styles/index.js';
import {createImportTheme} from './operations/import.js';
import {zipBytes} from '../../testing/world-archive.js';

it('reopens partial theme packages with the same mode defaults and author overrides', async () => {
  const root = mkdtempSync(join(tmpdir(), 'sr-theme-defaults-'));
  const defaults = loadInitialData().basicThemeColors;
  if (!defaults?.dark || !defaults.light) throw Error('Missing built-in theme colors');
  const themes = createThemeFiles(root, defaults);
  const app = createThemeRoutes(themes, createImportTheme({themes, markdownStyles: new MarkdownStyles(root)})).onError(errorHandler);
  try {
    for (const mode of ['dark', 'light'] as const) {
      const id = 'partial-' + mode;
      const manifest = {id, name: {'zh-CN': '示例', en: 'Example', ja: '例'}, author: 'SR', version: '1.0.0'};
      const css = '.theme-' + mode + ' {--selection-border:#987654}';
      const zip = await zipBytes([
        {name: 'manifest.json', data: JSON.stringify(manifest)},
        {name: 'theme.css', data: css},
      ]);
      const body = new FormData();
      body.set('file', new Blob([new Uint8Array(zip).buffer]), id + '.zip');
      expect((await app.request('/import', {method: 'POST', body})).status).toBe(200);
      const reloaded = loadInitialData().basicThemeColors;
      const entry = createThemeFiles(root, reloaded).list().items.find(item => item.file === id);
      expect(entry?.theme).toEqual({manifest, css});
      const {definition} = readThemeDirectory(entry?.theme, reloaded);
      expect(definition.colors).toEqual({...defaults[mode], 'selection-border': '#987654'});
      const {colors} = resolveTheme(definition);
      expect(colors['control-border']).toBe(mode === 'dark' ? '#748094' : '#858073');
      if (mode === 'light') expect(colors['shadow-color']).toBe('rgba(53,45,37,.16)');
    }
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});

it('imports the distributed ZIP, retains both source files across restarts and protects existing IDs', async () => {
  const root = mkdtempSync(join(tmpdir(), 'sr-theme-import-'));
  const sources = new URL('../../../../../docs/design/examples/themes/', import.meta.url);
  const id = 'cream-wild-pixel-classic';
  const defaults = loadInitialData().basicThemeColors;
  const routes = () => {
    const themes = createThemeFiles(root, defaults);
    return createThemeRoutes(themes, createImportTheme({themes, markdownStyles: new MarkdownStyles(root)})).onError(errorHandler);
  };
  const app = routes();
  function upload(filename: string, bytes: Uint8Array | string) {
    const body = new FormData();
    body.set('file', new Blob([typeof bytes === 'string' ? bytes : new Uint8Array(bytes).buffer]), filename);
    return app.request('/import', {method: 'POST', body});
  }
  try {
    const archive = readFileSync(new URL(id + '.zip', sources));
    // Exercise the Android-compatible publication path with the distributed bundle.
    vi.mocked(linkSync).mockImplementationOnce(() => {throw Object.assign(new Error('link denied'), {code:'EPERM'});});
    const installed = await upload(id + '.zip', archive);
    expect(await installed.json()).toMatchObject({success: true, data: {id, readingStyle: {id:'theme-'+id}}});
    expect((await upload(id + '.zip', archive)).status).toBe(409);
    expect((await upload('broken.zip', archive.subarray(0, 512))).status).toBe(400);
    const old = JSON.parse(readFileSync(new URL('../../../../../scripts/fixtures/legacy-interface-theme.json', import.meta.url), 'utf8'));
    expect((await upload('old.json', JSON.stringify({...old, id: 'warm-white'}))).status).toBe(409);
    expect((await upload('old.json', JSON.stringify({...old, id}))).status).toBe(409);
    expect((await upload('old.json', JSON.stringify({...old, id: 'legacy-palette'}))).status).toBe(200);
    const {manifest, css} = await readThemeZip(archive);
    const directory = join(root, 'styles', 'themes');
    expect(readdirSync(directory).sort()).toEqual([id, 'legacy-palette.json']);
    expect(readFileSync(join(directory, id, 'manifest.json'), 'utf8')).toBe(manifest);
    expect(readFileSync(join(directory, id, 'theme.css'), 'utf8')).toBe(css);
    const reopened = await routes().request('/');
    expect(await reopened.json()).toMatchObject({
      data: {items: [{file: id, theme: {manifest: JSON.parse(manifest), css}}, {file: 'legacy-palette.json'}]},
    });
    const darkId = 'cream-wild-pixel-dark';
    const darkZip = await zipBytes([
      {name:'manifest.json',data:JSON.stringify({...JSON.parse(manifest),id:darkId})},
      {name:'theme.css',data:'.theme-dark {--radius-item:0;--radius-composer:8px;--composer-material:solid} .sr-command-option[aria-selected="true"]{color:var(--text)}'},
    ]);
    expect((await upload(darkId + '.zip', darkZip)).status).toBe(200);
    const mixed = await zipBytes([
      {name: 'manifest.json', data: JSON.stringify({...JSON.parse(manifest), id: 'mixed'})},
      {name: 'theme.css', data: '.theme-light {--radius-item:0} .theme-dark .sr-button {color:#fff}'}
    ]);
    const rejected = await upload('mixed.zip', mixed);
    expect(rejected.status).toBe(400);
    expect((await rejected.json()).errorMessage).toContain('每个主题只允许一种外观');
    expect(readdirSync(directory)).not.toContain('mixed');
    const remove = (target: string) => app.request('/' + encodeURIComponent(target), {method: 'DELETE'});
    for (const reserved of ['neutral-gray', 'warm-white']) expect((await remove(reserved)).status).toBe(400);
    expect((await remove('../outside')).status).toBe(404);
    const extra = join(directory, id, 'notes.txt');
    writeFileSync(extra, 'personal notes');
    expect((await remove(id)).status).toBe(409);
    expect(readFileSync(extra, 'utf8')).toBe('personal notes');
    rmSync(extra);
    renameSync(join(directory, 'legacy-palette.json'), join(directory, 'My palette.json'));
    expect((await remove('legacy-palette')).status).toBe(200);
    expect((await remove(id)).status).toBe(200);
    expect((await remove(id)).status).toBe(404);
    expect((await (await routes().request('/')).json()).data.items.map((item: {file:string}) => item.file)).toEqual([darkId]);
    expect((await remove(darkId)).status).toBe(200);
    expect((await (await routes().request('/')).json()).data.items).toEqual([]);
    for (const [name, zip] of [[id, archive], [darkId, darkZip]] as const) {
      expect((await upload(name + '-release.zip', zip)).status).toBe(200);
    }
    expect((await (await routes().request('/')).json()).data.items.map((item:{file:string})=>item.file)).toEqual([id,darkId]);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});

it('installs bundled reading CSS in the independent Markdown catalog and preserves existing files on failure', async () => {
  const root = mkdtempSync(join(tmpdir(), 'sr-bundled-reading-'));
  const themes = createThemeFiles(root, loadInitialData().basicThemeColors);
  const styles = new MarkdownStyles(root);
  const app = createThemeRoutes(themes, createImportTheme({themes, markdownStyles: styles})).onError(errorHandler);
  const id = 'test-reading';
  const styleId = 'theme-' + id;
  const manifest = {id, name: {'zh-CN': '测试', en: 'Test', ja: 'テスト'}, author: 'SR', version: '1.0.0'};
  const reading = Buffer.from('\uFEFFp { line-height: 1.75 }');
  async function upload(css?: Buffer) {
    const entries = [
      {name: id + '/manifest.json', data: JSON.stringify(manifest)},
      {name: id + '/theme.css', data: '.theme-light {--radius-item:0}'},
    ];
    const bytes = await zipBytes(css ? [...entries, {name: id + '/reading.css', data: css}] : entries);
    const body = new FormData();
    body.set('file', new Blob([new Uint8Array(bytes).buffer]), 'example.zip');
    return app.request('/import', {method: 'POST', body});
  }
  try {
    expect((await upload(Buffer.from([255]))).status).toBe(400);
    expect((await upload(Buffer.from('body {position:fixed}'))).status).toBe(400);
    expect(themes.list().items).toEqual([]);
    expect(styles.list().items).toEqual([]);

    const themeOnly = await upload();
    expect((await themeOnly.json()).data).not.toHaveProperty('readingStyle');
    expect((await upload(reading)).status).toBe(409);
    expect(styles.list().items).toEqual([]); // Existing theme, newly created reading file rolled back.
    themes.remove(id);

    const original = styles.import(styleId + '.css', Buffer.from('p {color: red}'));
    expect((await upload(reading)).status).toBe(409);
    expect(themes.list().items).toEqual([]);
    expect(styles.read(styleId)).toEqual(original);
    styles.remove(styleId);

    const bundled = await upload(reading);
    const receipt = (await bundled.json()).data;
    expect(receipt).toMatchObject({id, items: [{file: id}], readingStyle: {id: styleId, source: 'p { line-height: 1.75 }'}});
    expect(readdirSync(join(root, 'styles', 'themes', id)).sort()).toEqual(['manifest.json', 'theme.css']);
    expect(readdirSync(join(root, 'styles', 'markdown'))).toEqual([styleId + '.css']);
    expect(readFileSync(join(root, 'styles', 'markdown', styleId + '.css'))).toEqual(reading);
    expect(new MarkdownStyles(root).read(styleId)).toEqual(receipt.readingStyle);
    expect((await upload(reading)).status).toBe(409);
    themes.remove(id);
    expect(styles.read(styleId)).toEqual(receipt.readingStyle);
    expect((await upload(reading)).status).toBe(200); // Reuse the identical file after removing the theme.
    styles.remove(styleId);
    expect(themes.list().items).toHaveLength(1);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});
