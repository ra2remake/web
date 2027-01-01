import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { root, base, siblings } from './siblings.mjs'

const engine = siblings().get('@ra2remake/engine')
const bootstrap = await (engine
  ? import(pathToFileURL(resolve(engine, 'dist/apps/headless/packages.js')).href)
  : import('@ra2remake/engine/apps/headless/packages.js'))
bootstrap.registerPackages(bootstrap.scanPackages(base))
const registry = await import('@ra2remake/game/packages.js')
const { registerPackages, packageFile, refreshPackages } = registry
registerPackages()
const { handleImport } = await import('@ra2remake/importer/http.mjs')
const { createBattleHost } = await import('../dist/apps/import/host.js')
const resolveModule = createRequire(import.meta.url).resolve
const hashes = createRequire(resolveModule('@ra2remake/engine/apps/play.js')).resolve(
  '@noble/hashes/sha2.js',
)
const packages = new Set(JSON.parse(readFileSync(resolve(root, 'package.json'))).browserModules)
const { editorHost } = await import('./editors.mjs')

// Node request listener or a connect-style middleware. No socket or process
// lifecycle is owned by this module. Each host controls its own content cache.
export function createWebHandler({
  allowEditing = false,
  rootPage = true,
  serverUrl,
  parentOrigin,
} = {}) {
  let serverTag = ''
  if (serverUrl) {
    const url = new URL(serverUrl)
    if (!['ws:', 'wss:'].includes(url.protocol) || url.username || url.password)
      throw new Error('Invalid WebSocket server URL')
    const safe = url.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
    serverTag = '<meta name="battle-server" content="' + safe + '" />'
  }
  if (
    parentOrigin &&
    (!serverUrl || new URL(parentOrigin).origin !== parentOrigin || !/^https?:/.test(parentOrigin))
  )
    throw Error('Invalid spectator deployment')
  let battle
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
  return function serveGame(req, res, next) {
    const url = (req.url ?? '').split('?')[0]
    const pass = () => (typeof next === 'function' ? next() : send(res, 'text/plain', 'Not found', 404))
    if (!rootPage && url === '/') return pass()
    if (!allowEditing) {
      if (url === '/editor/status' && req.method === 'GET')
        return send(res, 'application/json', JSON.stringify({ map: false, mod: false }))
      if (
        url.startsWith('/editor/') ||
        url.startsWith('/import/') ||
        url === '/map-editor' ||
        url === '/mod-maker'
      )
        return send(res, 'text/plain', 'Forbidden', 403)
    }
    if (url.startsWith('/editor/')) return void editors(req, res)
    if (req.method === 'POST' && ['/import/resources', '/import/maps'].includes(url))
      return void handleImport(req, res, url.slice(8), () => {
        battle = undefined
      })
    if (req.method !== 'GET')
      return typeof next === 'function' ? next() : send(res, 'text/plain', 'Forbidden', 403)
    if (url === '/embed/spectator' && parentOrigin) {
      res.setHeader('Content-Security-Policy', 'frame-ancestors ' + parentOrigin)
      res.setHeader('Referrer-Policy', 'no-referrer')
      const shell = readFileSync(resolve(root, 'apps/battle/index.html'), 'utf8')
      return send(
        res,
        'text/html',
        shell
          .replace('/battle/main.js', '/battle/spectator.js')
          .replace(
            '</head>',
            () =>
              serverTag +
              '<meta name="spectator-parent" content="' +
              parentOrigin +
              '">' +
              '<style>#front,#menu,#networkChat,#serverSave,#again,#pause,#resultFilm,#onlineFilm,#treeButton,#help{display:none!important}' +
              '@media(max-width:820px){header #cash,header #fps,header #mapTitle,header #follow{display:none!important}}</style></head>',
          ),
      )
    }
    if (battleFiles.has(url)) {
      const type = url.endsWith('.css') ? 'text/css' : 'text/html'
      const file = readFileSync(resolve(root, battleFiles.get(url)))
      if (serverTag && (url === '/' || url === '/battle'))
        return send(
          res,
          type,
          file.toString().replace('</head>', () => serverTag + '</head>'),
        )
      return send(res, type, file)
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
          ...(url === '/battle/music' ? {} : { 'Content-Encoding': 'gzip' }),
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
      if (/^\/vendor\/[a-zA-Z0-9_-]+\.js$/.test(url)) file = resolve(hashes, '../esm', url.slice(8))
      if (file) return send(res, 'text/javascript', readFileSync(file))
    } catch {
      // Do not disclose filesystem paths.
    }
    return pass()
  }
}
