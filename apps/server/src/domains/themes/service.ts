import {publishStyleFile} from '../../infrastructure/publish-style-file.js';
import {
  constants,
  closeSync,
  fstatSync,
  lstatSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {readThemeDirectory, type BasicColors, type ThemeDirectory} from '@sillyrealms/sdk/theme-directory';
import {MAX_THEME_MANIFEST, MAX_THEME_CSS} from '@sillyrealms/sdk/theme-style';
import {AppError} from '../../platform/errors.js';
import {readThemeZip} from './archive.js';
import {readLegacyOption, parseThemeFile} from '@sillyrealms/sdk/theme-file';

const builtinIds = new Set(['neutral-gray', 'warm-white']);

export function createThemeFiles(dataRoot: string, defaults: BasicColors = {}) {
  const styles = join(dataRoot, 'styles'),
    directory = join(styles, 'themes');
  mkdirSync(styles, {recursive: true});
  if (!lstatSync(styles).isDirectory()) throw Error('Invalid styles directory');
  mkdirSync(directory, {recursive: true});

  function available() {
    return (
      lstatSync(styles, {throwIfNoEntry: false})?.isDirectory() &&
      lstatSync(directory, {throwIfNoEntry: false})?.isDirectory()
    );
  }
  function read(path: string, limit: number) {
    const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size > limit) throw Error('主题文件过大或无效');
      const data = Buffer.alloc(stat.size);
      if (readSync(fd, data) !== stat.size) throw Error('无法完整读取主题');
      return new TextDecoder('utf-8', {fatal: true}).decode(data);
    } finally {
      closeSync(fd);
    }
  }
  function list() {
    const items: {file: string; theme: ThemeDirectory | ReturnType<typeof parseThemeFile>}[] = [];
    if (!available()) return {items};
    const files = readdirSync(directory, {withFileTypes: true})
      .filter((e) => e.isDirectory() || (e.isFile() && /\.json$/i.test(e.name)))
      .sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of files) {
      const file = entry.name,
        path = join(directory, file);
      try {
        if (entry.isDirectory()) {
          const theme = {
            manifest: JSON.parse(read(join(path, 'manifest.json'), MAX_THEME_MANIFEST)),
            css: read(join(path, 'theme.css'), MAX_THEME_CSS),
          };
          if (readThemeDirectory(theme, defaults).id !== file) throw Error('主题目录应与 ID 一致');
          items.push({file, theme});
        } else {
          const theme = parseThemeFile(JSON.parse(read(path, 64 * 1024)));
          readLegacyOption(theme);
          items.push({file, theme});
        }
      } catch (error) {
        console.warn(
          'Skipping invalid theme',
          file,
          error instanceof SyntaxError ? 'Invalid JSON' : String(error)
        );
      }
    }
    return {items};
  }
  async function prepareImport(filename: string, bytes: Uint8Array) {
    let id: string, source: string, css: string | undefined, reading: Uint8Array | undefined;
    try {
      if (/\.zip$/i.test(filename)) {
        const data = await readThemeZip(bytes);
        source = data.manifest;
        css = data.css;
        reading = data.reading;
        id = readThemeDirectory({manifest: JSON.parse(source), css}, defaults).id;
        if (data.folder && data.folder !== id) throw Error('主题目录应与 ID 一致');
      } else if (/\.json$/i.test(filename) && bytes.length <= 64 * 1024) {
        source = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
        id = readLegacyOption(JSON.parse(source)).definition.id;
      } else throw Error('请选择主题 ZIP 或配色 JSON 文件');
    } catch (error) {
      throw new AppError('INVALID_REQUEST', error instanceof Error ? error.message : '无效的主题文件');
    }
    return {id, source, css, reading};
  }
  function install({id, source, css}: Awaited<ReturnType<typeof prepareImport>>) {
    if (!available()) throw new AppError('INVALID_REQUEST', '主题目录不可用');
    // Check and publish without an asynchronous gap; never overwrite an existing user theme.
    if (
      builtinIds.has(id) ||
      list().items.some(({theme}) => ('manifest' in theme ? theme.manifest.id : theme.id) === id)
    )
      throw new AppError('RESOURCE_CONFLICT', '主题 ID 已存在：' + id);
    const target = join(directory, css === undefined ? id + '.json' : id);
    if (lstatSync(target, {throwIfNoEntry: false})) throw new AppError('RESOURCE_CONFLICT');
    const stage = mkdtempSync(join(styles, '.theme-import-'));
    try {
      if (css === undefined) {
        const file = join(stage, 'palette.json');
        writeFileSync(file, source);
        publishStyleFile(file, target);
      } else {
        writeFileSync(join(stage, 'manifest.json'), source);
        writeFileSync(join(stage, 'theme.css'), css);
        renameSync(stage, target);
      }
    } finally {
      rmSync(stage, {recursive: true, force: true});
    }
    return {id};
  }
  function remove(id: string) {
    if (builtinIds.has(id)) throw new AppError('INVALID_REQUEST', '内置主题不能删除');
    const matches = list().items.filter(({theme}) => ('manifest' in theme ? theme.manifest.id : theme.id) === id);
    if (!matches.length) throw new AppError('NOT_FOUND');
    if (matches.length > 1) throw new AppError('RESOURCE_CONFLICT', '主题 ID 重复');
    const {file, theme} = matches[0]!;
    const path = join(directory, file);
    if ('manifest' in theme) {
      if (readdirSync(path).some(name => name !== 'manifest.json' && name !== 'theme.css'))
        throw new AppError('RESOURCE_CONFLICT', '主题目录中还有其他文件');
      // Remove the whole package from the catalog in one rename.
      const retired = join(styles, '.theme-delete-' + randomUUID());
      renameSync(path, retired);
      try { rmSync(retired, {recursive: true}); }
      catch (error) { console.warn('Could not clean up removed theme', retired, error); }
    } else {
      rmSync(path);
    }
    return {id};
  }
  async function initializePackage(id: string, importPackage: () => Promise<unknown>) {
    if (!available()) throw new AppError('INVALID_REQUEST', '主题目录不可用');
    const receipt = join(directory, '.initialized-' + id);
    if (lstatSync(receipt, {throwIfNoEntry: false})) return;
    try {
      await importPackage();
    } catch (error) {
      // An existing theme or companion stylesheet belongs to the workspace.
      if (!(error instanceof AppError) || error.code !== 'RESOURCE_CONFLICT') throw error;
      console.info('Keeping existing workspace styles for initial theme', id);
    }
    try {
      writeFileSync(receipt, '', {flag: 'wx'});
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  return {list, prepareImport, install, remove, initializePackage};
}
