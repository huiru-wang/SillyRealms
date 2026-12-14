import {closeSync,existsSync,openSync,readSync,readdirSync} from 'node:fs';
export const DATABASE_VERSION = 45;
export const DATABASE_APPLICATION_ID = 0x53525632; // SRV2; distinct from the old Server database.

/** Reject an incompatible on-disk file before SQLite can create WAL sidecars. */
function checkFileVersion(path: string) {
  const header = Buffer.alloc(100);
  const fd = openSync(path, 'r');
  try {
    if (readSync(fd, header, 0, header.length, 0) !== header.length ||
        header.toString('ascii', 0, 16) !== 'SQLite format 3\0' ||
        ![44, DATABASE_VERSION].includes(header.readUInt32BE(60)) || header.readUInt32BE(68) !== DATABASE_APPLICATION_ID)
      throw new Error('SERVER_DATABASE_INCOMPATIBLE: expected a v' + DATABASE_VERSION + ' workspace. Choose an empty data directory or open the original with its matching SR version. Existing file: ' + path);
  } finally { closeSync(fd); }
}

export function assertWorkspace(path:string,workspace?:string) {
  if (existsSync(path)) {
    checkFileVersion(path);
    return;
  }
  if (workspace && existsSync(workspace) &&
      readdirSync(workspace).some(entry => entry !== 'initial' && entry !== '.DS_Store')) {
    throw new Error('SERVER_DATABASE_INCOMPATIBLE: expected an empty workspace at ' + workspace);
  }
}
