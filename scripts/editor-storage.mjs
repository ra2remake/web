import {
  existsSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  lstatSync,
  renameSync,
  unlinkSync,
  rmSync,
} from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { gzipSync, gunzipSync } from 'node:zlib'
import { check } from '@ra2remake/engine/packages/contracts/data.js'
import { installed } from '@ra2remake/game/packages.js'
import { userLibrary, modRoot, mapPath, terrain } from '@ra2remake/game/node.js'
import { assetRoot, content } from '../dist/apps/import/library.js'

export const sha = (data) => createHash('sha256').update(data).digest('hex')
export const read = (file, fallback) =>
  existsSync(file) ? JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) : fallback
const json = (data) => JSON.stringify(data, null, 2) + '\n'
const decompress = (bytes) =>
  JSON.parse(gunzipSync(bytes, { maxOutputLength: 64 * 1024 * 1024 }).toString())
export function readMap(entry) {
  const { extension, ...field } = terrain(entry)
  const { landscape } = decompress(readFileSync(mapPath(assetRoot, entry, true)))
  return {
    extension,
    map: {
      name: entry.name,
      title: entry.title,
      field,
      landscape,
      modes: entry.modes ?? ['standard'],
      modeTags: entry.modeTags ?? [],
    },
  }
}
// Only server-constructed relative names reach the file system. Never follow
// links within the user's library or a workspace package when writing.
function target(root, path) {
  const segments = path.split('/')
  check(
    segments.every((s) => /^[a-z0-9._-]+$/i.test(s) && s !== '.' && s !== '..'),
    'INVALID_DESTINATION',
  )
  mkdirSync(root, { recursive: true })
  check(lstatSync(root).isDirectory(), 'UNSAFE_DESTINATION')
  let dir = root
  for (const part of segments.slice(0, -1)) {
    dir = join(dir, part)
    if (!existsSync(dir)) mkdirSync(dir)
    check(lstatSync(dir).isDirectory(), 'UNSAFE_DESTINATION')
  }
  const file = join(dir, segments.at(-1))
  if (existsSync(file)) check(lstatSync(file).isFile(), 'UNSAFE_DESTINATION')
  return file
}
function atomic(file, bytes) {
  const tmp = file + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(tmp, bytes, { flag: 'wx' })
    renameSync(tmp, file)
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp)
  }
}
// Index and manifests are the only mutable files. Publish these after immutable
// blobs, restoring previous metadata if any individual rename fails.
function commit(root, files) {
  const staged = Object.entries(files).map(([name, data]) => {
    const file = target(root, name)
    return { file, data, prior: existsSync(file) ? readFileSync(file) : undefined }
  })
  const written = []
  try {
    for (const item of staged) {
      atomic(item.file, item.data)
      written.push(item)
    }
  } catch (error) {
    for (const { file, prior } of written.reverse())
      if (prior) atomic(file, prior)
      else unlinkSync(file)
    throw error
  }
}
function blob(root, path, data) {
  const file = target(root, path)
  if (!existsSync(file)) atomic(file, data)
  else check(sha(readFileSync(file)) === sha(data), 'MAP_DATA_CONFLICT')
}
export function resources(hash) {
  if (hash) {
    check(/^[a-f0-9]{64}$/.test(hash), 'INVALID_RESOURCE_ID')
    const data = read(target(userLibrary, 'resources/' + hash + '.json'))
    check(data && sha(JSON.stringify(data)) === hash, 'RESOURCE_MISSING')
    return data
  }
  return read(join(userLibrary, 'resources/index.json'), [])
}
export function storeResource(id, resource) {
  const bytes = JSON.stringify(resource)
  const hash = sha(bytes)
  const rows = resources()
  const entry = { id, hash, name: resource.name, size: Buffer.byteLength(resource.data, 'base64') }
  blob(userLibrary, 'resources/' + hash + '.json', bytes)
  commit(userLibrary, {
    'resources/index.json': JSON.stringify([entry, ...rows.filter((r) => r.hash !== hash)]),
  })
  return entry
}
export function encodeMap(doc, tools) {
  const { entry, logic, scene } = tools.publish(doc)
  const bytes = gzipSync(JSON.stringify(logic), { level: 2 }),
    display = gzipSync(JSON.stringify(scene), { level: 2 })
  return { entry: { ...entry, checksum: sha(bytes) }, logic, bytes, display }
}
export function mapModifiedAt(entry) {
  if (entry.sourcePack === 'user' && Number.isFinite(entry.modifiedAt)) return entry.modifiedAt
  // Older saves, imported maps and packaged maps have no timestamp in their index.
  return lstatSync(mapPath(modRoot, entry), { throwIfNoEntry: false })?.mtimeMs
}
export function saveMap({ entry, bytes, display }, entries, replaceHash) {
  const index = target(userLibrary, 'maps/index.json')
  const rows = read(index, [])
  const byHash = new Map(rows.map((m) => [m.hash, m]))
  if (replaceHash) {
    check(byHash.get(replaceHash)?.sourcePack === 'user', 'USER_MAP_CHANGED')
    byHash.delete(replaceHash)
  }
  // Two independent copies can have identical content. Never collapse a
  // save into another library item, including one provided by a MOD.
  if (byHash.has(entry.hash) || (entries.has(entry.hash) && entry.hash !== replaceHash)) {
    const hash = sha(entry.hash + ':' + randomUUID())
    entry = { ...entry, hash, path: hash + '.json.gz' }
  }
  byHash.set(entry.hash, { ...entry, modifiedAt: Date.now() })
  blob(userLibrary, 'maps/' + entry.path, bytes)
  blob(userLibrary, 'display/maps/' + entry.path, display)
  commit(userLibrary, { 'maps/index.json': JSON.stringify([...byHash.values()]) })
  return { hash: entry.hash, title: entry.title, path: 'library/maps/' + entry.path }
}
export function deleteUserMap(hash) {
  const file = target(userLibrary, 'maps/index.json')
  const rows = read(file, [])
  const remaining = rows.filter((row) => row.hash !== hash || row.sourcePack !== 'user')
  check(remaining.length === rows.length - 1, 'USER_MAP_CHANGED')
  // Keep immutable map data and any imported source archive intact.
  commit(userLibrary, { 'maps/index.json': JSON.stringify(remaining) })
}

export function exportedMods(kit) {
  const root = join(content, 'mods')
  if (!existsSync(root) || !lstatSync(root).isDirectory()) return []
  if (existsSync(modRoot) && realpathSync(root) === realpathSync(modRoot)) return []
  const linked = new Set([...installed.values()].map((pkg) => pkg.dir))
  return readdirSync(root, { withFileTypes: true }).flatMap((item) => {
    if (!item.isDirectory() || item.name.startsWith('.')) return []
    try {
      const name = kit.slug(item.name)
      const file = target(content, 'mods/' + name + '/package.json')
      if (!existsSync(file) || linked.has(realpathSync(dirname(file)))) return []
      const bytes = readFileSync(file),
        pkg = JSON.parse(bytes.toString())
      const id = pkg.ra2remake?.mod?.id
      // Recognize packages produced before the editor had a management UI.
      if (!id || pkg.name !== '@ra2remake/' + name || pkg.description !== 'RTS Lab · ' + id) return []
      const stat = lstatSync(file, { bigint: true })
      return [
        { name, id, version: pkg.version, revision: sha([stat.ino, stat.ctimeNs, sha(bytes)].join(':')) },
      ]
    } catch {
      return []
    }
  })
}
export function deleteExport(kit, name, revision) {
  const match = exportedMods(kit).find((item) => item.name === name)
  check(match && match.revision === revision, 'EXPORT_CHANGED')
  // Move the whole package out of the export root. Never traverse its
  // contents or remove an installed package, even for an npm link.
  const dir = dirname(target(content, 'mods/' + kit.slug(name) + '/package.json'))
  const retired = target(content, '.trash/' + name + '-' + randomUUID())
  renameSync(dir, retired)
}
export function writable(pkg, developer) {
  return !!(
    developer &&
    pkg?.local &&
    existsSync(modRoot) &&
    dirname(pkg.dir) === realpathSync(modRoot) &&
    lstatSync(pkg.dir).isDirectory()
  )
}
export function revision(dir) {
  return sha(
    ['package.json', 'simulation.json', 'mod.json', 'presentation.json', 'maps/index.json']
      .map((name) => {
        const p = join(dir, name)
        return existsSync(p) ? sha(readFileSync(p)) : '-'
      })
      .join(':'),
  )
}
export function indexOfMod(pkg) {
  return pkg ? read(join(pkg.dir, 'maps/index.json'), []) : []
}
function mapsFor(doc, dir, entries, existing) {
  const known = new Map(existing?.map((m) => [m.hash, m]))
  // When overwriting a package, doc.name is only the suggested name for an exported copy.
  const owner = existing ? doc.pack.id : doc.name
  const rows = doc.maps.map(({ hash, name, title }) => {
    const source = known.get(hash) ?? entries.get(hash)
    check(source, 'UNKNOWN_MAP ' + hash)
    const { userMap, modifiedAt, imported, additionalProviders, providerFolder, ...base } = source
    if (!known.has(hash)) {
      const bytes = readFileSync(mapPath(modRoot, source))
      check(sha(bytes) === source.checksum, 'MAP_DIGEST_MISMATCH ' + hash)
      blob(dir, 'maps/' + hash + '.json.gz', bytes)
      blob(dir, 'scenes/' + hash + '.json.gz', readFileSync(mapPath(assetRoot, source, true)))
    }
    return {
      ...base,
      name,
      title,
      sourcePack: doc.pack.id,
      mapMod: known.get(hash)?.mapMod ?? owner,
      ...(base.title === title ? {} : { status: 'custom' }),
    }
  })
  return JSON.stringify(rows)
}
function metadata(files) {
  const encoded = {}
  for (const [name, value] of Object.entries(files)) {
    const bytes = json(value)
    if (name !== 'package.json') check(Buffer.byteLength(bytes) < 8 * 1024 * 1024, 'MANIFEST_TOO_LARGE')
    encoded[name] = bytes
  }
  return encoded
}
export function exportMod(doc, kit, entries, deps) {
  const files = metadata(kit.packageFiles(doc, deps))
  const dest = join(dirname(target(content, 'mods/.check')), kit.slug(doc.name))
  check(!existsSync(dest), '同名导出已存在，请更换包名')
  const stage = mkdtempSync(join(dirname(dest), '.export-'))
  try {
    if (doc.maps.length) files['maps/index.json'] = mapsFor(doc, stage, entries)
    commit(stage, files)
    renameSync(stage, dest)
  } finally {
    if (existsSync(stage) && resolve(stage).startsWith(resolve(content, 'mods') + sep + '.export-'))
      rmSync(stage, { recursive: true, force: true })
  }
  return { name: doc.name, path: dest }
}
export function overwrite(doc, pkg, entries, developer, imported = []) {
  check(writable(pkg, developer), 'READ_ONLY_INSTALLATION')
  const dir = pkg.dir
  check(doc.revision === revision(dir), 'MOD 已在其他位置修改，请重新打开')
  const existing = indexOfMod(pkg),
    prior = read(join(dir, 'package.json'))
  const { presentation, ...pack } = doc.pack
  const files = {}
  if (prior.ra2remake?.bots && doc.native)
    prior.ra2remake.bots = doc.native.map(({ id, label, hint, preferred }) => ({
      id,
      label,
      hint,
      preferred,
    }))
  const descriptor = prior.ra2remake?.mod
  if (
    existsSync(join(dir, 'simulation.json')) ||
    (!pack.viewOnly && !existsSync(join(dir, 'mod.json')) && !descriptor)
  ) {
    check(!pack.viewOnly, 'INVALID_SIMULATION')
    files['simulation.json'] = pack
  } else if (existsSync(join(dir, 'mod.json'))) files['mod.json'] = doc.pack
  if (descriptor) prior.ra2remake.mod = doc.pack
  if (
    (!pack.viewOnly && presentation && Object.keys(presentation).length) ||
    existsSync(join(dir, 'presentation.json'))
  ) {
    if (!pack.viewOnly && !files['simulation.json']) {
      files['simulation.json'] = pack
    }
    files['presentation.json'] = pack.viewOnly
      ? doc.pack
      : {
          id: pack.id + ':view',
          version: pack.version,
          viewOnly: true,
          requires: { [pack.id]: pack.version },
          presentation: presentation ?? {},
        }
  }
  if (imported.length) {
    prior.ra2remake ??= {}
    prior.ra2remake.indexedSources = [
      ...new Set([...(prior.ra2remake.indexedSources ?? []), ...imported.map((m) => m.hash)]),
    ]
  }
  if (doc.maps.length && !existing.length) {
    prior.ra2remake ??= {}
    prior.ra2remake.maps = true
    prior.ra2remake.mod ??= pack
  }
  const encoded = metadata(files)
  if (JSON.stringify(prior) !== JSON.stringify(read(join(dir, 'package.json'))))
    encoded['package.json'] = json(prior)
  if (doc.maps.length || existing.length)
    encoded['maps/index.json'] = mapsFor(doc, dir, entries, existing)
  check(doc.revision === revision(dir), 'STALE_MOD')
  commit(dir, encoded)
  return { name: pkg.name, revision: revision(dir) }
}
