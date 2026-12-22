import { existsSync, readdirSync, readFileSync, lstatSync } from 'node:fs'
import { resolve } from 'node:path'
import { check, record } from '@ra2remake/engine/packages/contracts/data.js'
import type { MissingMedia } from '@ra2remake/view/apps/bridge.js'
import { parseIni } from './ww.js'
import { content } from './library.js'
import type { Media, Library } from './library.js'
import { assetRoot as modRoot } from './library.js'

import { kinds, classify } from '@ra2remake/view/apps/import/resources.js'
export { kinds, classify }
export interface MediaLayer {
  id: string
  folder: string
  files: Map<string, string>
  music: Map<string, string>
  warnings: MissingMedia[]
}
function directory(path: string) {
  if (!existsSync(path) || !lstatSync(path).isDirectory()) return []
  return readdirSync(path, { withFileTypes: true })
    .filter((i) => i.isFile())
    .map((i) => i.name)
}
export function mediaLayer(
  id: string,
  folder: string,
  mods = modRoot,
  game = resolve(content, 'game'),
  root = resolve(mods, folder),
): MediaLayer {
  check(/^[a-z0-9][a-z0-9._-]{0,95}$/.test(folder), 'BAD_MEDIA_ROOT')

  const path = resolve(root, 'resources.json')
  if (existsSync(path)) {
    const stat = lstatSync(path)
    check(stat.isFile() && stat.size <= 8 * 1024 * 1024, 'BAD_RESOURCES')
  }
  const metadata: unknown = existsSync(path)
    ? JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
    : {}
  check(record(metadata), 'BAD_RESOURCES')
  const warnings: MissingMedia[] = [],
    files = new Map<string, string>(),
    music = new Map<string, string>()
  for (const category of kinds) {
    const list = category === 'music' ? music : files
    const dst = resolve(game, folder, category),
      source = resolve(root, 'assets', category)
    const valid = (key: string) =>
      category === 'music' ? /^[a-z0-9_-][a-z0-9_.+-]{0,95}\.wav$/.test(key) : classify(key) === category
    const local = directory(source)
    for (const name of local) {
      const key = name.toLowerCase()
      if (valid(key)) list.set(key, resolve(source, name))
    }
    const needed = metadata[category] ?? []
    check(
      Array.isArray(needed) && needed.every((name) => typeof name === 'string' && valid(name)),
      'BAD_RESOURCE_NAME',
    )
    const absent = [...new Set<string>(needed.filter((name) => !list.has(name)))]
    const official = id === 'ww:ra2' || id === 'ww:yr'
    let fallback = 0
    // Only known media types, never dynamic host paths or simulation files.
    for (const name of directory(dst)) {
      const key = name.toLowerCase()
      if (!valid(key) || list.has(key)) continue
      list.set(key, resolve(dst, name))
      if (absent.includes(key) || !needed.length) fallback++
    }
    // Offsets in audio.idx refer to the BAG from the same edition. Never
    // let one half of an incomplete override mask the previous pair.
    if (category === 'sound' && list.has('audio.bag') !== list.has('audio.idx')) {
      const missing = list.has('audio.bag') ? 'audio.idx' : 'audio.bag'
      if (!absent.includes(missing)) absent.push(missing)
      list.delete('audio.bag')
      list.delete('audio.idx')
    }
    if (
      absent.length ||
      (official && !needed.length && !local.some((f) => valid(f.toLowerCase()))) ||
      fallback
    ) {
      warnings.push({
        mod: id,
        category,
        count: absent.length,
        files: absent.slice(0, 4),
        fallback,
        destination: '.local/game/' + folder + '/' + category + '/',
      })
    }
  }
  return { id, folder, warnings, files, music }
}

export class MediaStack implements Media {
  readonly files = new Map<string, string>()
  readonly music = new Map<string, string>()
  readonly warnings: MissingMedia[] = []
  readonly atlas
  constructor(
    readonly metadata: Pick<Library, 'atlas' | 'ini'> & Pick<Media, 'voxelNormals'>,
    layers: MediaLayer[],
  ) {
    this.atlas = metadata.atlas
    for (const layer of layers) {
      this.warnings.push(...layer.warnings)
      for (const [id, path] of layer.files) this.files.set(id, path)
      for (const [id, path] of layer.music) this.music.set(id, path)
    }
  }
  get voxelNormals() {
    return this.metadata.voxelNormals
  }
  bytes(name: string) {
    const path = this.files.get(name)
    return path ? readFileSync(path) : undefined
  }
  ini(name: string) {
    // A resource-only mod cannot alter numerical rules, even via a matching INI name.
    if (!classify(name)) return this.metadata.ini(name)
    return parseIni(this.bytes(name)?.toString('latin1') ?? '')
  }
}
