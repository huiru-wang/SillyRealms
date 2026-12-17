import { fileURLToPath } from 'node:url'
import { SQLite } from './infrastructure/sqlite.js'
import { Store } from './agent/store.js'
import { demo } from './app/demo.js'

const file = fileURLToPath(new URL('../../../.local/demo.sqlite', import.meta.url))
let store = new Store(new SQLite(file))
const report = await demo(store)
store.db.close()
store = new Store(new SQLite(file))
console.log(JSON.stringify({ ...report, reopened: store.history(report.threadId).length }))
store.db.close()
