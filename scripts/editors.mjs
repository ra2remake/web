import { join } from 'node:path'
import { editorMedia } from './editor-media.mjs'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { check, canonical, identifier, record } from '@ra2remake/engine/packages/contracts/data.js'
import { compose, splitLayers } from '@ra2remake/engine/packages/content/index.js'
import { scenario } from '@ra2remake/engine/apps/play.js'
import { buildWorld, controllerLayers } from '@ra2remake/mechanics/apps/rules/world.js'
import { installed, scope, packageFile, refreshPackages } from '@ra2remake/game/packages.js'
import { maps, modRoot, packageDir, mapLayer, manifest, slug } from '@ra2remake/game/node.js'
import { editions } from '@ra2remake/game/mods/editions.js'
import { programs } from '@ra2remake/game/apps/programs.js'
import { catalog as gameCatalog } from '@ra2remake/game/apps/mods.js'
import { loadModMaps } from '@ra2remake/importer/mod-maps.mjs'
import { emptyPack, validateContent } from '@ra2remake/view/apps/editor.js'
import { discover } from '../dist/apps/import/installed.js'
import { mapNames, unitNames } from '../dist/apps/import/captions.js'
import { Library, assetRoot } from '../dist/apps/import/library.js'
import { MediaStack, mediaLayer } from '../dist/apps/import/resources.js'
import { landscapeBank, editorBuildings } from '../dist/apps/import/graphics.js'
import {
  read,
  readMap,
  writable,
  revision,
  indexOfMod,
  saveMap,
  exportedMods,
  deleteExport,
  deleteUserMap,
  mapModifiedAt,
  encodeMap,
  exportMod,
  overwrite,
  resources,
  storeResource,
} from './editor-storage.mjs'

const tools = { 'map-editor': 'map', 'mod-maker': 'mod' }
export async function availableEditors() {
  const enabled = {}
  for (const [name, tool] of Object.entries(tools)) {
    const file = packageFile(scope + name + '/index.js')
    if (!file) continue
    try {
      const api = await import(pathToFileURL(file).href)
      if (typeof api.create === 'function' && typeof api.validate === 'function') enabled[tool] = api
    } catch {
      /* an incomplete optional install must not block the game */
    }
  }
  return enabled
}
function catalog(kit) {
  const local = discover(),
    mods = new Map(local.mods),
    providerDirs = new Map()
  for (const def of editions) {
    const folder = slug(def.id),
      base = packageDir(modRoot, folder)
    const pack = manifest(base, 'simulation')
    if (!pack) continue
    const art = manifest(base, 'presentation')?.presentation
    mods.set(pack.id, { pack: art ? { ...pack, presentation: art } : pack, folder })
  }
  const developer = kit.mod?.developerMode(installed.values()) ?? false
  for (const [id, item] of mods) {
    item.pkg = installed.get(scope + item.folder)
    item.writable = writable(item.pkg, developer)
    providerDirs.set(id, item.pkg?.dir ?? packageDir(modRoot, item.folder))
  }
  const atlas = read(join(assetRoot, 'ra2/metadata/atlas.json'), {})
  const entries = new Map()
  for (const m of Library.available(maps())) entries.set(m.hash, m)
  for (const m of loadModMaps(providerDirs, assetRoot, local.warnings)) {
    const source = mods.get(m.sourcePack)
    if (source) (source.imported ??= []).push(m)
    if (!entries.has(m.hash)) entries.set(m.hash, m)
  }
  // The game merges providers by hash. Keep separately imported copies
  // selectable in the editor even when a MOD provides the same map.
  const users = new Map(Library.available(maps(modRoot, [], true)).map((m) => [m.hash, m]))
  const { palette, tiles } = kit.map?.tilePalette(atlas) ?? {}
  return {
    mods,
    entries,
    users,
    bots: local.bots,
    developer,
    atlas,
    palette,
    tiles,
    warnings: local.warnings,
  }
}
// Keep localized captions outside the editable project and its hashes.
function stockNames(ctx) {
  if (!Object.keys(ctx.atlas).length) return
  const lib = new Library()
  const art = (folder) => manifest(join(assetRoot, folder), 'presentation')?.presentation ?? {}
  // Shared IDs can have different source names in different editions.
  return [unitNames(lib, art('ra2'), false), unitNames(lib, art('yr'), true)]
}
function scenery(ctx) {
  if (!Object.keys(ctx.atlas).length) return []
  const lib = new Library()
  const ini = new Map([...lib.ini('rules.ini'), ...lib.ini('rulesmd.ini')])
  return [
    ...new Set(
      ['terraintypes', 'overlaytypes', 'smudgetypes'].flatMap((table) =>
        Object.values(ini.get(table) ?? {}).map((id) => id.toLowerCase()),
      ),
    ),
  ].filter((id) => /^[a-z][a-z0-9._-]{0,95}$/.test(id) && !/^dummy|^useless$/.test(id))
}
const fixed = (id) => editions.some((p) => p.id === id)
function layers(ctx, source, extra = [], expansion = true) {
  const packs = []
  for (const def of editions) {
    if (def.id === source) break
    if (!expansion && def.id.startsWith('ww:yr')) continue
    const item = ctx.mods.get(def.id)
    if (item) packs.push(item.pack)
  }
  if (!fixed(source) && packs.some((p) => p.id === 'ww:ra2'))
    packs.push(mapLayer({ hash: '0'.repeat(64) }))
  const seen = new Set(packs.map((p) => p.id))
  function add(id) {
    if (seen.has(id) || id === source) return
    const item = ctx.mods.get(id)
    if (!item) return
    seen.add(id)
    for (const dep of Object.keys(item.pack.requires ?? {})) add(dep)
    packs.push(item.pack)
  }
  for (const id of extra) add(id)
  return packs
}
function reference(ctx, source, extra) {
  const list = layers(ctx, source, extra)
  const { tables, presentation, changes } = compose(controllerLayers(list.flatMap(splitLayers)))
  const unitSources = {}
  for (const { path, source: owner, op } of changes)
    if (path[0] === 'units' && path.length === 2 && op === 'add') unitSources[path[1]] = owner
  const stock = {}
  for (const def of editions) {
    if (!list.some((p) => p.id === def.id) && source !== def.id) continue
    const data = manifest(join(assetRoot, slug(def.id)), 'presentation')
    if (data?.presentation) Object.assign(stock, data.presentation)
  }
  for (const [id, base] of Object.entries(stock)) {
    const v = presentation[id]
    presentation[id] = record(v) && record(base) ? { ...base, ...v } : (v ?? base)
  }
  return { tables, presentation, unitSources }
}
function open(ctx, tools, tool, id, extra, user) {
  let doc,
    userMap = false
  if (tool === 'map') {
    if (id) {
      const entry = (user ? ctx.users : ctx.entries).get(id)
      check(entry, 'UNKNOWN_MAP')
      userMap = entry.sourcePack === 'user'
      const { extension, map } = readMap(entry)
      doc = { source: id, map, name: entry.name, pack: extension ?? emptyPack('editor:map'), maps: [] }
    } else doc = tools.map.create()
  } else if (id) {
    const item = ctx.mods.get(id)
    check(item, 'UNKNOWN_MOD')
    const all = new Map([...(item.imported ?? []), ...indexOfMod(item.pkg)].map((m) => [m.hash, m]))
    doc = {
      native: ctx.bots.filter((bot) => bot.owner === id),
      source: id,
      name: item.folder + '-custom',
      pack: item.pack,
      maps: [...all.values()].map(({ title, name, hash }) => ({ title, name, hash })),
      ...(item.writable ? { revision: revision(item.pkg.dir) } : {}),
    }
  } else doc = tools.mod.create()
  const ref = reference(ctx, tool === 'mod' ? id : undefined, [
    ...Object.keys(doc.pack.requires ?? {}),
    ...extra,
  ])
  return { doc, ref, ...(tool === 'map' ? { palette: ctx.palette, tiles: ctx.tiles, userMap } : {}) }
}
function testSeats(tables, count) {
  const choices = Object.values(tables.sides ?? {}).flatMap((side) =>
    record(side) && Array.isArray(side.countries) ? side.countries.slice(0, 1) : [],
  )
  check(choices.length > 0, 'MISSING_COUNTRIES')
  return Array.from({ length: count }, (_, i) => choices[i % choices.length])
}
function verifyMap(ctx, doc, kit) {
  kit.validate(doc)
  const { field: f, landscape: l } = doc.map
  canonical(f)
  const atlas = ctx.atlas[l.theater]
  check(atlas, '未安装该气候的地形资源')
  for (let i = 0; i < l.surface.length; i += 5) {
    const [x, y, z, tile, sub] = l.surface.slice(i, i + 5)
    check(
      [x, y, z, tile, sub].every(Number.isSafeInteger) &&
        z >= 0 &&
        z <= 31 &&
        atlas.tiles[tile]?.land[sub] !== undefined,
      'INVALID_TILE ' + x + ',' + y,
    )
  }
  const data = encodeMap(doc, kit)
  const { logic, entry } = data
  const packs = layers(ctx, undefined, Object.keys(doc.pack.requires ?? {})).flatMap(splitLayers)
  const { tables } = compose(controllerLayers([...packs, ...splitLayers(doc.pack)]), true)
  const result = buildWorld({ field: logic, layers: packs, warnings: [] }, entry, {
    countries: testSeats(tables, entry.lobby?.maxPlayers ?? entry.players),
  })
  const match = scenario(result.packs, result.id, true).start(1)
  try {
    match.advanceBlock(1)
  } finally {
    match.close()
  }
  return { data, warnings: result.warnings }
}
function verifyMod(ctx, doc) {
  const deps = Object.keys(doc.pack.requires ?? {})
  const source = doc.source
  const list = layers(ctx, source, deps)
  if (fixed(source)) {
    const original = ctx.mods.get(source).pack
    check(
      doc.pack.id === source &&
        original.version === doc.pack.version &&
        !doc.pack.viewOnly &&
        canonical(original.requires ?? {}) === canonical(doc.pack.requires ?? {}),
      'INVALID_EDITION',
    )
    const core = source.endsWith('mechanics')
    const allowed = new Set([
      'attributes',
      'eventtypes',
      'events',
      'controllers',
      'behaviors',
      ...(core ? ['terrain', 'settings'] : ['units', 'products', 'weapons', 'sides', 'modes']),
    ])
    for (const key of [
      ...Object.keys(doc.pack.definitions ?? {}),
      ...(doc.pack.patches ?? []).map((p) => p.path[0]),
    ])
      check(allowed.has(key), 'WRONG_EDITION_LAYER ' + key)
  }
  const packs = [...list, doc.pack]
  if (fixed(source))
    for (const def of editions) {
      if (!packs.some((p) => p.id === def.id) && ctx.mods.has(def.id))
        packs.push(ctx.mods.get(def.id).pack)
    }
  const assembled = controllerLayers(packs.flatMap(splitLayers))
  const { tables } = compose(assembled)
  // Run the ordinary compiler on a small board as well as checking patch syntax.
  if (!tables.sides || !tables.modes || !tables.terrain?.g) return
  const field = {
    tiles: Array(40).fill('g'.repeat(40)),
    levels: Array(40).fill('0'.repeat(40)),
    starts: [
      { x: 6, y: 6 },
      { x: 32, y: 32 },
    ],
    fields: [],
    mines: [],
    obstacles: [],
    structures: [],
    variants: [],
    civilians: [],
    triggers: {},
    grants: {},
    warnings: [],
    grow: false,
  }
  const entry = { hash: '0'.repeat(64), players: 2, modes: [Object.keys(tables.modes)[0]] }
  const result = buildWorld({ field, layers: assembled, warnings: [] }, entry, {
    countries: testSeats(tables, 2),
  })
  scenario(result.packs, result.id, true)
}
function save(ctx, kit, tool, body) {
  const { doc, action } = body
  check(record(doc) && record(doc.pack), 'INVALID_DOCUMENT')
  validateContent(doc.pack)
  programs(doc.pack.id, doc.pack.definitions?.controllers)
  if (tool === 'map') {
    check(['save', 'overwrite', 'validate'].includes(action), '地图只能保存到用户地图库')
    const replace = action === 'overwrite'
    if (replace) check(body.confirm === doc.source && ctx.users.has(doc.source), 'USER_MAP_CHANGED')
    const { data, warnings } = verifyMap(ctx, doc, kit.map)
    return action === 'validate'
      ? { warnings }
      : { ...saveMap(data, ctx.entries, replace ? doc.source : undefined), warnings }
  }
  kit.mod.validate(doc)
  const item = doc.source ? ctx.mods.get(doc.source) : undefined
  const originals = ctx.bots.filter((bot) => bot.owner === doc.source)
  doc.native = kit.mod.nativeBots(doc.native ?? originals, originals)
  check(!doc.source || item, 'UNKNOWN_MOD')
  if (action === 'overwrite') {
    check(
      item?.writable && body.confirm === doc.source && doc.pack.id === doc.source,
      'READ_ONLY_INSTALLATION',
    )
    check(item.pack.version === doc.pack.version, '请保留原 MOD 版本')
    verifyMod(ctx, doc)
    return overwrite(doc, item.pkg, ctx.entries, ctx.developer, item.imported)
  }
  check(action === 'export' || action === 'validate', 'INVALID_ACTION')
  const edition = fixed(doc.source)
    ? {
        pack: item.pack,
        ref: reference(ctx, doc.source, Object.keys(doc.pack.requires ?? {})),
      }
    : undefined
  const out = kit.mod.forExport(doc, edition)
  check(!installed.has(scope + out.name), '包名与已安装包冲突，请更换包名')
  check(!ctx.mods.has(out.pack.id), 'MOD ID 已存在')
  gameCatalog([out.pack])
  verifyMod(ctx, out)
  if (action === 'validate') {
    const warnings = []
    if (item?.writable && edition) {
      try {
        verifyMod(ctx, doc)
      } catch (error) {
        warnings.push('可导出新包，覆盖源版本需先解决 ' + error.message)
      }
    }
    return { warnings }
  }
  const deps = {}
  for (const dep of Object.keys(out.pack.requires ?? {})) {
    const other = ctx.mods.get(dep)?.pkg
    if (other) deps[other.name] = read(join(other.dir, 'package.json')).version
  }
  for (const bot of doc.native) {
    const provider = installed.get(scope + bot.folder)
    check(provider, 'MISSING_BOT_PROVIDER')
    deps[provider.name] = read(join(provider.dir, 'package.json')).version
  }
  return exportMod(out, kit.mod, ctx.entries, deps)
}
// Use the same local media stack and sprite decoder as a match. The client
// sends only atlas indices and logical names, never file paths.
function editorGround(ctx, { theater, tiles, decorations, include, buildings = {} }) {
  const atlas = ctx.atlas[theater]
  check(atlas?.tiles && Array.isArray(tiles) && tiles.length <= 16384, 'INVALID_ATLAS')
  check(Array.isArray(decorations) && decorations.length <= 4096, 'INVALID_DECORATIONS')
  check(Array.isArray(include) && include.length <= 256, 'INVALID_DEPENDENCIES')
  const surface = []
  for (const [id, sub] of tiles) {
    check(
      Number.isSafeInteger(id) && Number.isSafeInteger(sub) && atlas.tiles[id]?.land[sub] !== undefined,
      'INVALID_TILE',
    )
    surface.push(0, 0, 0, id, sub)
  }
  const items = decorations.map(([name, frame]) => {
    check(
      typeof name === 'string' &&
        /^[a-z0-9_.:-]{1,96}$/i.test(name) &&
        Number.isSafeInteger(frame) &&
        frame >= 0 &&
        frame <= 65535,
      'INVALID_DECORATION',
    )
    return { name, frame }
  })
  const groups = layers(ctx, undefined, include).flatMap(({ id }) => {
    const item = ctx.mods.get(id)
    if (!item || (fixed(id) && id.endsWith('mechanics'))) return []
    return [mediaLayer(id, item.folder, undefined, undefined, item.media)]
  })
  const stack = new MediaStack(new Library(), groups)
  check(record(buildings) && Object.keys(buildings).length <= 2048, 'INVALID_BUILDINGS')
  for (const [id, appearance] of Object.entries(buildings)) {
    if (id.startsWith('resource:')) identifier(id.slice(9))
    else identifier(id)
    check(record(appearance), 'INVALID_BUILDINGS')
  }
  const bank = landscapeBank(stack, { landscape: { theater, surface, decorations: items } })
  editorBuildings(bank, stack, buildings)
  return bank.serialize()
}
async function input(req) {
  check(
    req.headers['content-type']?.split(';')[0] === 'application/json' &&
      req.headers['x-rts-editor'] === '1',
    'INVALID_REQUEST',
  )
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    check(size <= 48 * 1024 * 1024, 'PROJECT_TOO_LARGE')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'), (key, value) => {
    check(!['__proto__', 'prototype', 'constructor'].includes(key), 'UNSAFE_KEY')
    return value
  })
}
export function editorHost(refresh) {
  let cache
  return async (req, res) => {
    const send = (value, status = 200) => {
      const data = gzipSync(JSON.stringify(value), { level: 2 })
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Encoding': 'gzip',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Content-Length': data.length,
      })
      res.end(data)
    }
    const origin = req.headers.origin
    if (
      (origin && origin !== 'http://' + req.headers.host) ||
      ['same-site', 'cross-site'].includes(req.headers['sec-fetch-site'])
    )
      return send({ error: 'Forbidden' }, 403)
    try {
      const { pathname, searchParams: q } = new URL(req.url, 'http://127.0.0.1')
      if (pathname === '/editor/status' || pathname === '/editor/catalog') {
        refreshPackages()
        cache = undefined
      }
      const kit = await availableEditors()
      if (pathname === '/editor/status') return send({ map: !!kit.map, mod: !!kit.mod })
      const tool = q.get('tool')
      if (!['map', 'mod'].includes(tool) || !kit[tool])
        return send({ error: 'EDITOR_NOT_INSTALLED' }, 404)
      if (tool === 'mod' && req.method === 'GET' && pathname === '/editor/exports')
        return send(exportedMods(kit.mod))
      if (req.method === 'POST' && pathname === '/editor/delete') {
        refreshPackages()
        const { id, confirm, revision: token } = await input(req)
        check(typeof id === 'string' && id.length && confirm === id, 'INVALID_REQUEST')
        if (tool === 'map') {
          check(/^[a-f0-9]{64}$/.test(id), 'UNKNOWN_MAP')
          deleteUserMap(id)
          cache = undefined
          refresh()
        } else deleteExport(kit.mod, id, token)
        return send({ deleted: id })
      }
      if (tool === 'mod' && req.method === 'GET' && pathname === '/editor/preview') {
        const entry = (cache ??= catalog(kit)).entries.get(q.get('hash'))
        check(entry, 'UNKNOWN_MAP')
        return send(Library.preview(entry))
      }
      if (tool === 'mod' && req.method === 'GET' && pathname === '/editor/clip') {
        const clip = editorMedia((cache ??= catalog(kit)), q, layers).clip(q.get('clip') ?? '')
        check(clip, 'UNKNOWN_CLIP')
        res.writeHead(200, {
          'Content-Type': 'audio/wav',
          'Content-Length': clip.length,
          'Cache-Control': 'no-store',
          'Cross-Origin-Resource-Policy': 'same-origin',
        })
        return res.end(clip)
      }
      if (tool === 'mod' && req.method === 'POST' && pathname === '/editor/official') {
        const body = await input(req)
        q.set('official', '1')
        return send(editorMedia((cache ??= catalog(kit)), q, layers).references(body))
      }
      if (
        req.method === 'POST' &&
        ((pathname === '/editor/ground' && tool === 'map') ||
          (pathname === '/editor/actor' && tool === 'mod'))
      ) {
        const body = await input(req),
          ctx = (cache ??= catalog(kit))
        const bytes = gzipSync(
          tool === 'map' ? editorGround(ctx, body) : editorMedia(ctx, q, layers).preview(body),
          { level: 2 },
        )
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Encoding': 'gzip',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Cross-Origin-Resource-Policy': 'same-origin',
          'Content-Length': bytes.length,
        })
        return res.end(bytes)
      }
      if (pathname === '/editor/resources') {
        if (req.method === 'GET') return send(resources(q.get('hash')))
        if (req.method === 'POST') {
          const { id, resource } = await input(req)
          validateContent({
            ...emptyPack('editor:assets'),
            presentation: { ['resource:' + identifier(id)]: resource },
          })
          return send(storeResource(id, resource))
        }
      }
      if (req.method === 'POST' && pathname === '/editor/save') {
        const body = await input(req)
        refreshPackages()
        const result = save(catalog(kit), kit, tool, body)
        cache = undefined
        refresh()
        return send(result)
      }
      if (req.method !== 'GET') return send({ error: 'Forbidden' }, 403)
      const ctx = (cache ??= catalog(kit))
      if (pathname === '/editor/catalog')
        return send({
          mods: [...ctx.mods.values()].map(({ pack, folder, writable, pkg }) => ({
            ...(writable ? { revision: revision(pkg.dir) } : {}),
            id: pack.id,
            edition: fixed(pack.id),
            version: pack.version,
            folder,
            writable,
          })),
          maps: [
            ...ctx.users.values(),
            ...[...ctx.entries.values()].filter((m) => m.sourcePack !== 'user'),
          ].map((m) => {
            const { name, title, hash, sourcePack, players, width, height, theater, status } = m
            return {
              name,
              title,
              names: status === 'standard' ? mapNames(title) : undefined,
              hash,
              sourcePack,
              players,
              width,
              height,
              theater,
              userMap: sourcePack === 'user',
              modifiedAt: mapModifiedAt(m),
            }
          }),
          bots: ctx.bots,
          unitNames: stockNames(ctx),
          scenery: tool === 'map' ? scenery(ctx) : undefined,
          theaters: Object.keys(ctx.atlas),
          developer: ctx.developer,
          warnings: ctx.warnings,
        })
      if (pathname === '/editor/reference') {
        const source = tool === 'mod' ? (q.get('id') ?? undefined) : undefined
        check(!source || ctx.mods.has(source), 'UNKNOWN_MOD')
        return send(reference(ctx, source, q.getAll('include')))
      }
      if (pathname === '/editor/open')
        return send(
          open(ctx, kit, tool, q.get('id') || undefined, q.getAll('include'), q.get('user') === '1'),
        )
      return send({ error: 'Not found' }, 404)
    } catch (error) {
      const message = error.code
        ? '文件操作失败 ' + String(error.code)
        : String(error.message).slice(0, 380)
      return send({ error: message }, 422)
    }
  }
}
