import { createServer } from 'node:http'
import { createWebHandler } from './library.mjs'
let port = Number(process.env.PORT ?? 3020)
const publicHost = process.env.WEB_PUBLIC_HOST?.trim().toLowerCase()
const handle = createWebHandler({
  allowEditing: !publicHost,
  serverUrl: process.env.WEB_SERVER_URL,
  parentOrigin: process.env.WEB_PARENT_ORIGIN,
})
const server = createServer((req, res) => {
  const host = req.headers.host?.toLowerCase()
  if (
    host !== '127.0.0.1:' + port &&
    host !== 'localhost:' + port &&
    !(publicHost && host === publicHost)
  ) {
    res.writeHead(403)
    return res.end('Forbidden')
  }
  handle(req, res)
})
export const listening = new Promise((accept, reject) => {
  // IndexedDB belongs to a browser origin. Reusing the first free fallback
  // keeps saves available when a second session repeatedly needs another port.
  const alternatives = !publicHost && process.env.PORT === undefined ? [3022, 3023, 3024, 0] : []
  const retry = (error) => {
    if (error.code !== 'EADDRINUSE' || !alternatives.length) return reject(error)
    server.once('error', retry)
    server.listen(alternatives.shift(), '127.0.0.1')
  }
  server.once('error', retry)
  server.once('listening', () => {
    server.off('error', retry)
    port = server.address().port
    const url = 'http://127.0.0.1:' + port
    console.log('RTS Battle ' + url + '/battle')
    accept({ server, url })
  })
  server.listen(port, '127.0.0.1')
})
