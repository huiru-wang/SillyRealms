import {constants, copyFileSync, linkSync} from 'node:fs';
import {AppError} from '../platform/errors.js';

/** Publish a staged style without replacing an existing file, including on storage that denies hard links. */
export function publishStyleFile(source: string, target: string) {
  try {
    try {
      linkSync(source, target);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (!code || !['EPERM', 'EACCES', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS'].includes(code)) throw error;
    }
    copyFileSync(source, target, constants.COPYFILE_EXCL);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new AppError('RESOURCE_CONFLICT');
    throw error;
  }
}
