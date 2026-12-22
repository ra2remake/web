import { modRef } from '@ra2remake/engine/apps/network.js'
import { installed, scope } from '@ra2remake/game/packages.js'
import { mapNames, unitNames } from './captions.js'
import { programs } from '@ra2remake/game/apps/programs.js'
import { resolveEvents } from '@ra2remake/mechanics/apps/rules/world.js'
import { modeLayer } from '@ra2remake/mechanics/apps/rules/modes.js'
import { readFileSync } from 'node:fs'
import { record } from '@ra2remake/engine/packages/contracts/data.js'
import type { BattleCatalog } from '@ra2remake/view/apps/bridge.js'
import { editions, roster, expansion as yrRoster } from '@ra2remake/game/mods/editions.js'
import { maps as loadMaps, modRoot, packageDir, slug } from '@ra2remake/game/node.js'
import { loadModMaps } from '@ra2remake/importer/mod-maps.mjs'
import { discover } from './installed.js'
import { panels, panelArt } from './panel-art.js'
import { mediaLayer, MediaStack } from './resources.js'
import { wave } from './audio.js'
import { AudioLibrary } from './audio.js'
import { gzipSync } from 'node:zlib'
import { battleSettings } from '@ra2remake/mechanics/apps/rules/settings.js'
import { check } from '@ra2remake/engine/packages/contracts/data.js'
import { assetRoot, Library } from './library.js'
import { battlePacks } from './installed.js'
import { arena, recipe, mapDefenses } from './arena.js'
import { landscapeBank, unitBank } from './graphics.js'

const json = 'application/json; charset=utf-8'

export function createBattleHost() {
  try {
    return readyHost()
  } catch (error) {
    console.warn('Local battle content unavailable', error instanceof Error ? error.message : '')
    const reason = error instanceof Error ? error.message.split(' ')[0] : ''
    const local = discover()
    const catalog: BattleCatalog = {
      available: false,
      warnings: [reason && /^[A-Z_]+$/.test(reason) ? reason : 'NO_GAME_DATA', ...local.warnings],
      media: [],
      packs: [...local.mods.values()].map((p) => p.pack),
      unavailable: local.unavailable,
      missingMods: local.missing,
      countries: { ra2: {}, yr: {} },
      panels: {},
      tracks: {},
    }
    return (url: URL) => {
      check(['/battle/manifest', '/battle/maps'].includes(url.pathname), 'NO_GAME_DATA')
      return {
        mime: json,
        data: gzipSync(JSON.stringify(url.pathname === '/battle/maps' ? [] : catalog)),
      }
    }
  }
}
function readyHost() {
  const library = new Library(),
    arsenal = battlePacks()
  const local = discover()
  local.warnings.push(...arsenal.warnings)
  const layers = new Map([
    [roster.id, mediaLayer(roster.id, 'ra2')],
    [yrRoster.id, mediaLayer(yrRoster.id, 'yr')],
  ])
  for (const [id, { folder, media }] of local.mods) {
    try {
      layers.set(id, mediaLayer(id, folder, undefined, undefined, media))
    } catch {
      local.warnings.push(folder + ' · BAD_RESOURCES')
      local.mods.delete(id)
    }
  }
  const providers = new Map<string, string>()
  for (const { id } of editions)
    if (!local.missing.includes(id)) providers.set(id, packageDir(modRoot, slug(id)))
  for (const [id, { folder }] of local.mods)
    if (!local.unavailable[id]) providers.set(id, packageDir(modRoot, folder))
  const maps = library.available(loadMaps())
  const index = new Map(maps.map((m) => [m.hash, m]))
  for (const entry of loadModMaps(providers, assetRoot, local.warnings)) {
    const existing = index.get(entry.hash)
    if (existing) {
      if (existing.sourcePack !== entry.sourcePack)
        (existing.additionalProviders ??= []).push(entry.sourcePack)
      continue
    }
    index.set(entry.hash, entry)
    maps.push(entry)
  }
  const countries = (data: typeof arsenal.base) =>
    Object.fromEntries(
      Object.entries(data.tables.sides!).flatMap(([side, d]) =>
        record(d) && Array.isArray(d.countries) ? d.countries.map((id) => [String(id), side]) : [],
      ),
    )
  const catalog: BattleCatalog = {
    available: true,
    networkMods: [
      ...[arsenal.core, arsenal.ra2, arsenal.yrCore, arsenal.yr].map((pack) => ({
        pack,
        folder: slug(pack.id),
      })),
      ...local.mods.values(),
    ].flatMap(({ pack, folder }) => {
      const pkg = installed.get(scope + folder)
      return pkg && !local.unavailable[pack.id] ? [modRef(pack, pkg.network)] : []
    }),
    bots: [
      ...local.bots,
      ...[
        arsenal.core,
        arsenal.ra2,
        arsenal.yrCore,
        arsenal.yr,
        ...[...local.mods.values()].map((m) => m.pack),
      ].flatMap((p) => programs(p.id, p.definitions?.controllers)),
    ],
    unitNames: {
      ra2: unitNames(library, arsenal.base.presentation, false),
      yr: unitNames(library, arsenal.addon.presentation, true),
    },
    modeLayers: [modeLayer(arsenal.ra2, arsenal.ra2View), modeLayer(arsenal.yr, arsenal.yrView)],
    warnings: local.warnings,
    unavailable: local.unavailable,
    missingMods: local.missing,
    media: [...layers.values()].flatMap((l) => l.warnings),
    packs: [...local.mods.values()].map((p) => p.pack),
    countries: { ra2: countries(arsenal.base), yr: countries(arsenal.addon) },
    panels: Object.fromEntries(
      [...layers].map(([id, l]) => [id, Object.keys(panels).filter((k) => l.files.has(panels[k]!))]),
    ),
    tracks: Object.fromEntries([...layers].map(([id, l]) => [id, [...l.music.keys()].sort()])),
  }
  const sounds = new Map<string, AudioLibrary>()
  const stacks = new Map<string, MediaStack>()
  const cache = new Map<string, Buffer>()
  let cachedBytes = 0
  function cached(key: string, load: () => Buffer) {
    const found = cache.get(key)
    if (found) {
      cache.delete(key)
      cache.set(key, found)
      return found
    }
    // A media element requests identity encoding when streaming a WAV.
    const result = key.startsWith('music:')
      ? load()
      : gzipSync(load(), {
          level: key.startsWith('panel:') ? 0 : 2,
        })
    cachedBytes += result.length
    while (cache.size && (cache.size >= 128 || cachedBytes > 128 * 1024 * 1024)) {
      const oldest = cache.keys().next().value!
      cachedBytes -= cache.get(oldest)!.length
      cache.delete(oldest)
    }
    cache.set(key, result)
    return result
  }
  return function handle(url: URL) {
    const { pathname, searchParams: q } = url
    const text = json,
      binary = 'application/octet-stream'
    if (pathname === '/battle/manifest')
      return { mime: text, data: cached('manifest', () => Buffer.from(JSON.stringify(catalog))) }
    if (pathname === '/battle/maps')
      return {
        mime: text,
        data: cached('maps', () =>
          Buffer.from(
            JSON.stringify(
              maps.map(
                ({
                  warnings,
                  controllers,
                  lobby,
                  checksum,
                  name,
                  title,
                  hash,
                  origin,
                  theater,
                  width,
                  height,
                  players,
                  status,
                  ore,
                  oil,
                  rush,
                  modes,
                  modeTags,
                  mapMod,
                  sourcePack,
                  additionalProviders,
                  userMap,
                  variant,
                  problemSlot,
                }) => ({
                  partialScript:
                    warnings?.some((w) => /^(UNSUPPORTED_|UNBOUND_|BAD_TRIGGER|TRIGGER_LIMIT)/.test(w)) ||
                    undefined,
                  names: status === 'standard' ? mapNames(title) : undefined,
                  controllers,
                  lobby,
                  ...(userMap ? { checksum } : {}),
                  name,
                  title,
                  hash,
                  origin,
                  theater,
                  width,
                  height,
                  players,
                  status,
                  ore,
                  oil,
                  rush,
                  modes,
                  modeTags,
                  mapMod,
                  sourcePack,
                  additionalProviders,
                  userMap,
                  variant,
                  problemSlot,
                }),
              ),
            ),
          ),
        ),
      }
    const expansionEnabled =
      !local.missing.includes(yrRoster.id) &&
      !local.missing.includes('ww:yr-mechanics') &&
      q.get('yr') !== '0'
    const ids = (
      q.has('mods') ? q.get('mods')!.split(',') : [roster.id, ...(expansionEnabled ? [yrRoster.id] : [])]
    ).filter((id) => layers.has(id))
    check(new Set(ids).size === ids.length, 'DUPLICATE_ID')
    const edition = ids.join(',')
    let stack = stacks.get(edition)
    if (!stack) {
      if (stacks.size >= 4) stacks.delete(stacks.keys().next().value!)
      stack = new MediaStack(
        library,
        ids.map((id) => layers.get(id)!),
      )
      stacks.set(edition, stack)
    }
    const media = stack
    const soundKey = edition + ':' + expansionEnabled
    function audio(source: MediaStack) {
      let bank = sounds.get(soundKey)
      if (!bank) {
        if (sounds.size >= 3) sounds.delete(sounds.keys().next().value!)
        bank = new AudioLibrary(source, expansionEnabled)
        // The base game has Tanya's laugh only. Allow this one creation
        // sample from an installed expansion, without switching rules.
        if (!expansionEnabled && !local.missing.includes(yrRoster.id) && bank.index.groups.tanyacreated)
          bank.index.groups.tanyacreated.clips = ['sample:itapcra']
        sounds.set(soundKey, bank)
      }
      return bank
    }
    if (pathname === '/battle/panel') {
      const key = q.get('name') ?? ''
      return {
        mime: 'image/png',
        data: cached('panel:' + edition + ':' + key, () => panelArt(media, key)),
      }
    }
    if (pathname === '/battle/music') {
      const file = q.get('name') ?? ''
      const path = media.music.get(file)
      check(path, 'UNKNOWN_TRACK')
      return {
        mime: 'audio/wav',
        data: cached('music:' + edition + ':' + file, () => wave(readFileSync(path))),
      }
    }
    if (pathname === '/battle/audio') {
      const key = q.get('clip') ?? ''
      return {
        mime: 'audio/wav',
        data: cached('audio:' + soundKey + ':' + key, () => {
          const bank = audio(media)
          let clip = bank.get(
            key === 'menuclick' || key === 'menuscold' ? (bank.index.groups[key]?.clips[0] ?? key) : key,
          )
          if (
            !clip &&
            key === 'sample:itapcra' &&
            !expansionEnabled &&
            !local.missing.includes(yrRoster.id)
          ) {
            const prime = new MediaStack(library, [layers.get(roster.id)!, layers.get(yrRoster.id)!])
            clip = new AudioLibrary(prime, true).get(key)
          }
          check(clip, 'UNKNOWN_CLIP')
          return clip
        }),
      }
    }
    const hash = q.get('map') ?? '',
      entry = index.get(hash)
    check(entry, 'UNKNOWN_MAP')
    if (pathname === '/battle/preview')
      return {
        mime: text,
        data: cached('preview:' + edition + ':' + expansionEnabled + ':' + hash, () => {
          const preview = library.preview(entry)
          if (expansionEnabled) return Buffer.from(JSON.stringify(preview))
          // A base game can still play a custom map that names YR scenery.
          // Flag the difference before launch without activating disabled layers.
          const field = library.map(entry)
          const { surface, theater } = field.landscape
          const atlas = library.atlas[theater]!.tiles
          const tiles = new Set<number>()
          for (let i = 3; i < surface.length; i += 5) tiles.add(surface[i]!)
          const terrain = [...tiles].some(
            (id) =>
              !atlas[id]!.files.some((name) => media.files.has(name)) &&
              atlas[id]!.files.some((name) => layers.get(yrRoster.id)?.files.has(name)),
          )
          const actors = [...field.structures, ...field.civilians].some(
            ({ type }) => !arsenal.base.tables.products![type] && !!arsenal.addon.tables.products![type],
          )
          return Buffer.from(JSON.stringify({ ...preview, expansionContent: { terrain, actors } }))
        }),
      }
    const expansion = expansionEnabled
    if (pathname === '/battle/art' || pathname === '/battle/ground') {
      // The gallery may inspect a tech airport even on a map with no
      // airport. Keep the larger gallery bank out of normal matches.
      const gallery = pathname === '/battle/art' && q.get('gallery') === '1'
      const key = pathname + hash + expansion + ':' + edition + (gallery ? ':gallery' : '')
      return {
        mime: binary,
        data: cached(key, () => {
          const scene = library.map(entry)
          const layers = [
            ...ids.map((id) =>
              id === roster.id
                ? arsenal.ra2View
                : id === yrRoster.id
                  ? arsenal.yrView
                  : local.mods.get(id)!.pack,
            ),
            ...(scene.extension ? [scene.extension] : []),
          ]
          const source = appearance(arsenal, expansion, layers)
          const tables = (expansion ? source.addon : source.base).tables
          const bank =
            pathname === '/battle/art'
              ? unitBank(
                  media,
                  source,
                  expansion,
                  scene.landscape.theater,
                  [...scene.structures, ...scene.civilians]
                    .map((s) => s.type)
                    .concat(
                      gallery ? Object.keys(tables.products!) : [],
                      Object.values(resolveEvents(tables, scene.triggers)).flatMap((row) =>
                        (row as { actions: { type: string; unit: string }[] }).actions
                          .filter((a) => a.type === 'field:patrol' || a.type === 'spawn')
                          .map((a) => a.unit),
                      ),
                    ),
                  mapDefenses(scene, (expansion ? arsenal.addon : arsenal.base).tables).aliases,
                )
              : landscapeBank(media, scene)
          if (gallery) {
            // Reserved labels and terrain-only entries can have rules but
            // no actual actor frames. Keep diagnostics in index.warnings.
            for (const id of Object.keys(bank.index.actors ?? {})) {
              const key = 'actor:' + id
              if (
                !['', ':wall0', ':dir0', ':ready:0'].some(
                  (k) => bank.index.frames[key + k] || bank.index.sequences[key + k]?.length,
                )
              )
                delete bank.index.actors![id]
            }
          }
          if (pathname === '/battle/art') bank.index.sounds = audio(media).index
          return bank.serialize()
        }),
      }
    }
    check(pathname === '/battle/start', 'BAD_RESOURCE')
    const result = (q.get('recipe') === '1' ? recipe : arena)(library, arsenal, entry, battleSettings(q))
    return { mime: text, data: gzipSync(JSON.stringify(result), { level: 2 }) }
  }
}
// Unit art is resolved by the view layer. A local skin may replace a sprite
// or add an appearance for a new product. It cannot edit the source roster.
function appearance(source: ReturnType<typeof battlePacks>, yr: boolean, packs: BattleCatalog['packs']) {
  if (!packs.some((p) => p !== source.ra2View && p !== source.yrView)) return source
  const key = yr ? 'addon' : 'base'
  const original = source[key]
  const presentation: typeof original.presentation = {}
  const tables = { ...original.tables }
  for (const pack of packs) {
    for (const [name, val] of Object.entries(pack.presentation ?? {})) {
      const existing = presentation[name]
      if (record(val)) presentation[name] = { ...(record(existing) ? existing : {}), ...val }
    }
    for (const name of ['products', 'units', 'weapons', 'eventtypes', 'events'])
      tables[name] = { ...tables[name], ...pack.definitions?.[name] }
  }
  return { ...source, [key]: { ...original, tables, presentation } }
}
