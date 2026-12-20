import { readdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
let port = Number(process.env.PORT ?? 4173)
import { createRequire } from 'node:module'
// Bootstrap from the sibling's declared npm identity, even after a folder rename.
const base = resolve(root, '..')
const sibling = readdirSync(base, { withFileTypes: true }).find((entry) => {
  if (!entry.isDirectory() || entry.name === 'node_modules' || entry.name.startsWith('.')) return false
  try {
    return (
      JSON.parse(readFileSync(resolve(base, entry.name, 'package.json'), 'utf8')).name ===
      '@ra2remake/game'
    )
  } catch {
    return false
  }
})
const registry = await (sibling
  ? import(pathToFileURL(resolve(base, sibling.name, 'dist/packages.js')).href)
  : import('@ra2remake/game/packages.js'))
const { registerPackages, packageFile, refreshPackages } = registry
registerPackages()
const { handleImport } = await import('@ra2remake/importer/http.mjs')
const { createBattleHost } = await import('../dist/apps/import/host.js')
const resolveModule = createRequire(import.meta.url).resolve
const packages = new Set(JSON.parse(readFileSync(resolve(root, 'package.json'))).browserModules)
let battle
const { editorHost } = await import('./editors.mjs')
const editors = editorHost(() => {
  battle = undefined
})
const battleFiles = new Map([
  ['/', 'apps/battle/index.html'],
  ['/battle', 'apps/battle/index.html'],
  ['/battle.css', 'apps/battle/theme.css'],
  ['/front.css', 'apps/battle/front.css'],
  ['/archive.css', 'apps/battle/archive.css'],
  ['/review.css', 'apps/battle/review.css'],
  ['/review.html', 'apps/battle/review.html'],
  ['/map-editor', 'apps/battle/editor.html'],
  ['/mod-maker', 'apps/battle/editor.html'],
  ['/editor.css', 'apps/battle/editor.css'],
])
const send = (res, mime, data, status = 200) => {
  res.writeHead(status, {
    'Content-Type': mime + '; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
  })
  res.end(data)
}
const server = createServer((req, res) => {
  const url = (req.url ?? '').split('?')[0]
  if (!['127.0.0.1:' + port, 'localhost:' + port].includes(req.headers.host))
    return send(res, 'text/plain', 'Forbidden', 403)
  if (url.startsWith('/editor/')) return void editors(req, res)
  if (req.method === 'POST' && ['/import/resources', '/import/maps'].includes(url))
    return void handleImport(req, res, url.slice(8), () => {
      battle = undefined
    })
  if (req.method !== 'GET') return send(res, 'text/plain', 'Forbidden', 403)
  if (battleFiles.has(url)) {
    const type = url.endsWith('.css') ? 'text/css' : 'text/html'
    return send(res, type, readFileSync(resolve(root, battleFiles.get(url))))
  }
  if (/^\/battle\/(maps|art|ground|start|audio|preview|manifest|music|panel)$/.test(url)) {
    if (req.headers['sec-fetch-site'] === 'cross-site') return send(res, 'text/plain', 'Forbidden', 403)
    try {
      if (url === '/battle/manifest') {
        refreshPackages()
        battle = undefined
      }
      battle ??= createBattleHost()
      const { mime, data } = battle(new URL(req.url, 'http://127.0.0.1'))
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Encoding': 'gzip',
        'Content-Length': data.byteLength,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
      })
      return res.end(data)
    } catch (error) {
      console.error(error.message)
      const reason = /^[A-Z0-9_]+(?: [0-9]+)?$/.test(error.message) ? error.message : 'BAD_SCENARIO'
      return send(res, 'text/plain', reason, 422)
    }
  }

  try {
    let file
    const mod = /^\/modules\/([a-z0-9][a-z0-9._-]*)\/((?:[a-z-]+\/)*[a-z0-9-]+\.js)$/.exec(url)
    if (
      mod &&
      packages.has(mod[1]) &&
      !['node.js', 'cli.js'].includes(mod[2]) &&
      url !== '/modules/game/apps/local-match.js' &&
      !mod[2].startsWith('apps/headless/')
    )
      file =
        packageFile('@ra2remake/' + mod[1] + '/' + mod[2]) ??
        resolveModule('@ra2remake/' + mod[1] + '/' + mod[2])
    if (
      mod &&
      ['map-editor', 'mod-maker'].includes(mod[1]) &&
      /^(index|grid|objects|transform)\.js$/.test(mod[2])
    )
      file = packageFile('@ra2remake/' + mod[1] + '/' + mod[2])
    // Additional MODs expose only their declared bot entry and its private ESM subtree.
    if (
      mod &&
      /^(?:bots\.js$|bots\/|apps\/bot\.js$|apps\/bots\/)/.test(mod[2]) &&
      Array.isArray(registry.installed.get('@ra2remake/' + mod[1])?.bots)
    )
      file = packageFile('@ra2remake/' + mod[1] + '/' + mod[2])
    if (/^\/dist\/apps\/(?:(battle|web)\/[a-z0-9-]+|scene)\.js$/.test(url))
      file = resolve(root, url.slice(1))
    if (/^\/vendor\/[a-zA-Z0-9_-]+\.js$/.test(url))
      file = resolve(resolveModule('@noble/hashes/sha2.js'), '../esm', url.slice(8))
    if (file) return send(res, 'text/javascript', readFileSync(file))
  } catch {
    // Do not disclose filesystem paths.
  }
  return send(res, 'text/plain', 'Not found', 404)
})
export const listening = new Promise((accept, reject) => {
  // IndexedDB belongs to a browser origin. Reusing the first free fallback
  // keeps saves available when a second session repeatedly needs another port.
  const alternatives = port === 4173 ? [4174, 4175, 4176, 14173, 14174, 0] : []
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
