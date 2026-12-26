import { createScratch } from '../infra/files/scratch.js';
import { openDatabase, type Database } from '../infra/sqlite/connection.js';

export async function smoke(create = createScratch, open: (path:{root:string})=>Database = openDatabase): Promise<void> {
  const scratch = await create().catch(cause => { throw new Error('scratch', { cause }); });
  let db: Database | undefined;
  const failures: Error[] = [];
  try {
    db = open(scratch);
    db.transaction(() => 1);
  } catch (cause) {
    failures.push(new Error(db ? 'transaction' : 'connection', { cause }));
  }
  try { db?.close(); }
  catch (cause) { failures.push(new Error('close', { cause })); }

  // Preserve the directory if closing the connection failed, including during initialization.
  if (!failures.some(e => e.message === 'close' || (e.message === 'connection' && e.cause instanceof AggregateError))) {
    try { await scratch.dispose(); }
    catch (cause) { failures.push(new Error('cleanup', { cause })); }
  }
  if (failures.length) {
    throw new AggregateError(failures, failures.map(e => e.message).join(', '), { cause: failures[0] });
  }
}

if (import.meta.main) {
  smoke().then(() => console.log('SQLite probe OK'), error => {
    console.error('Probe failed', error.message);
    process.exitCode = 1;
  });
}
