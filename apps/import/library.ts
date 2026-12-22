import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { resolve, dirname, basename } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { root, modRoot, maps, terrain, mapPath, type MapEntry } from '@ra2remake/game/node.js'
import type { Landscape, Preview } from '@ra2remake/view/apps/bridge.js'
import type { Ini } from './ww.js'
import type { Atlases } from './battlefield.js'
export type { MapEntry }
export const content = resolve(process.env.RTS_USER_DATA ?? resolve(root, '.local'))
export const assetRoot = resolve(process.env.RTS_ASSETS ?? resolve(root, 'assets'))
export interface Media {
  readonly voxelNormals?: Buffer | undefined
  readonly files: { has(name: string): boolean; keys?(): Iterable<string> }
  readonly atlas: Atlases
  bytes(name: string): Buffer | undefined
  ini(name: string): Ini
}
export class Library {
  readonly voxelNormals = (() => {
    const file = resolve(assetRoot, 'ra2/metadata/vxl-normals.bin')
    return existsSync(file) ? readFileSync(file) : undefined
  })()
  readonly atlas: Atlases = JSON.parse(
    readFileSync(resolve(assetRoot, 'ra2/metadata/atlas.json'), 'utf8'),
  )
  ini(name: string): Ini {
    if (!['rules.ini', 'rulesmd.ini'].includes(name)) throw Error('UNKNOWN_METADATA ' + name)
    const file = resolve(assetRoot, name === 'rules.ini' ? 'ra2' : 'yr', 'metadata', name + '.json')
    return existsSync(file) ? new Map(JSON.parse(readFileSync(file, 'utf8'))) : new Map()
  }
  // Read each directory once even when a map collection has thousands of entries.
  available(entries: MapEntry[]) {
    return Library.available(entries)
  }
  static available(entries: MapEntry[]) {
    const listings = new Map<string, Set<string>>()
    function present(file: string) {
      const dir = dirname(file)
      let files = listings.get(dir)
      if (!files) {
        files = new Set(existsSync(dir) ? readdirSync(dir) : [])
        listings.set(dir, files)
      }
      return files.has(basename(file))
    }
    let users: Map<string, MapEntry> | undefined
    return entries.flatMap((entry) => {
      if (present(mapPath(modRoot, entry)) && present(mapPath(assetRoot, entry, true))) return [entry]
      if (!entry.userMap || entry.sourcePack === 'user') return []
      users ??= new Map(maps(modRoot, [], true).map((row) => [row.hash, row]))
      const user = users.get(entry.hash)
      return user && present(mapPath(modRoot, user)) && present(mapPath(assetRoot, user, true))
        ? [user]
        : []
    })
  }
  private static scene(entry: MapEntry): { landscape: Landscape; preview: Preview } {
    return JSON.parse(
      gunzipSync(readFileSync(mapPath(assetRoot, entry, true)), {
        maxOutputLength: 64 * 1024 * 1024,
      }).toString(),
    )
  }
  map(entry: MapEntry) {
    const { variants, ...field } = terrain(entry)
    return { ...field, variants: new Map(variants), landscape: Library.scene(entry).landscape }
  }
  // A packaged map carries its own minimap, independent of the terrain atlas.
  static preview(entry: MapEntry) {
    return Library.scene(entry).preview
  }
  preview(entry: MapEntry) {
    return Library.preview(entry)
  }
}
