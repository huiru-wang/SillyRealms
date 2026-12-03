import {constants, closeSync, copyFileSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readSync, readdirSync, renameSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {parseThemeFile} from '@sillyrealms/sdk/theme-file';
import type {InitialData} from '../../infrastructure/initial-data/catalog.js';

export function createThemeFiles(dataRoot: string, seeds: InitialData['themes'] = []) {
  const styles = join(dataRoot, 'styles'), directory = join(styles, 'themes');
  mkdirSync(styles, {recursive:true});
  if (!lstatSync(styles).isDirectory()) throw Error('Invalid styles directory');
  // Seed a new workspace as a unit. Existing folders, including intentionally empty ones, belong to the user.
  if (!lstatSync(directory, {throwIfNoEntry:false})) {
    const stage = mkdtempSync(join(styles, '.themes-'));
    try {
      for (const {file,source} of seeds) {
        if (lstatSync(source, {throwIfNoEntry:false})?.isFile()) copyFileSync(source, join(stage,file));
      }
      renameSync(stage, directory);
    } finally { rmSync(stage, {recursive:true, force:true}); }
  }

  function list() {
    const items: {file:string;theme:ReturnType<typeof parseThemeFile>}[] = [];
    if (!lstatSync(styles,{throwIfNoEntry:false})?.isDirectory() || !lstatSync(directory,{throwIfNoEntry:false})?.isDirectory()) return {items};
    const files = readdirSync(directory,{withFileTypes:true})
      .filter(entry=>entry.isFile() && /\.json$/i.test(entry.name)).map(entry=>entry.name).sort();
    for (const file of files) {
      try {
        const fd = openSync(join(directory,file), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | constants.O_NONBLOCK);
        try {
          const stat = fstatSync(fd);
          if (!stat.isFile() || stat.size > 64 * 1024) throw Error('Expected a theme JSON file of at most 64 KiB');
          const bytes = Buffer.alloc(stat.size);
          if (readSync(fd,bytes) !== bytes.length) throw Error('Incomplete file');
          const theme = parseThemeFile(JSON.parse(bytes.toString('utf8')));
          items.push({file,theme});
        } finally { closeSync(fd); }
      } catch (error) {
        console.warn('Skipping invalid theme',file,error instanceof SyntaxError ? 'Invalid JSON' : String(error));
      }
    }
    return {items};
  }
  return {list};
}
