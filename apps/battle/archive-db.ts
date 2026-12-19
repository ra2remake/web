import { check } from '@ra2remake/engine/packages/contracts/data.js'
import type { EntryInfo, ArchiveStore } from '@ra2remake/view/apps/archive.js'
export type { Kind, EntryInfo } from '@ra2remake/view/apps/archive.js'
const meta = 'entries',
  data = 'files'
let database: Promise<IDBDatabase> | undefined
function db() {
  if (!database)
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('rts-lab.local-battles', 1)
      req.onupgradeneeded = () => {
        req.result.createObjectStore(meta, { keyPath: 'id' })
        req.result.createObjectStore(data)
      }
      req.onerror = () => reject(req.error)
      req.onblocked = () => reject(Error('STORAGE_BLOCKED'))
      req.onsuccess = () => {
        req.result.onversionchange = () => {
          req.result.close()
          database = undefined
        }
        resolve(req.result)
      }
    }).catch((error: unknown) => {
      database = undefined
      throw error
    })
  return database
}
// Keep the directory and payload in one transaction. A full disk or an
// aborted write therefore leaves the previous automatic replay untouched.
async function run<T>(
  mode: IDBTransactionMode,
  stores: string[],
  op: (tx: IDBTransaction) => IDBRequest<T>,
) {
  const storage = await db()
  return new Promise<T>((resolve, reject) => {
    const tx = storage.transaction(stores, mode)
    tx.onabort = () => reject(tx.error ?? Error('STORAGE_ABORTED'))
    try {
      const request = op(tx)
      tx.oncomplete = () => resolve(request.result)
    } catch (error) {
      tx.abort()
      reject(error)
    }
  })
}
export const listFiles = async () =>
  (await run<EntryInfo[]>('readonly', [meta], (tx) => tx.objectStore(meta).getAll())).sort(
    (a, b) => b.date - a.date,
  )
export async function readFile(id: string) {
  const text: unknown = await run('readonly', [data], (tx) => tx.objectStore(data).get(id))
  check(typeof text === 'string', 'MISSING_LOCAL_FILE')
  return text
}
export function storeFile(info: EntryInfo, text: string) {
  return run('readwrite', [meta, data], (tx) => {
    tx.objectStore(data).put(text, info.id)
    return tx.objectStore(meta).put(info)
  })
}
export function removeFile(id: string) {
  return run('readwrite', [meta, data], (tx) => {
    tx.objectStore(data).delete(id)
    return tx.objectStore(meta).delete(id)
  })
}

export const browserStore: ArchiveStore = { listFiles, readFile, storeFile, removeFile }
