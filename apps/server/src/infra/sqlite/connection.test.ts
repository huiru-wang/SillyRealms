import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { openDatabase } from './connection.js';

it('checks readiness, closes once and rejects operations after closure', () => {
  expect(() => openDatabase({root:'.'})).toThrow('absolute');
  expect(() => openDatabase({root:'/dev/null'})).toThrow();
});

it('closes an acquired database on initialization failure', async () => {
  const {mkdtemp, rm} = await import('node:fs/promises');
  const {tmpdir} = await import('node:os');
  const root = await mkdtemp(tmpdir()+'/sqlite-test-');
  const close = vi.spyOn(DatabaseSync.prototype,'close');
  try {
    const db = openDatabase({root});
    expect(db.transaction(() => 3)).toBe(3);
    db.close();
    db.close();
    expect(close).toHaveBeenCalledTimes(1);
    expect(() => db.transaction(() => 4)).toThrow();
    vi.spyOn(DatabaseSync.prototype,'exec').mockImplementationOnce(() => { throw Error('init'); });
    expect(() => openDatabase({root})).toThrow('init');
    expect(close).toHaveBeenCalledTimes(2);
  } finally {
    vi.restoreAllMocks();
    await rm(root,{recursive:true});
  }
});
