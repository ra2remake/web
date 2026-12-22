import type { Fields } from '@ra2remake/engine/packages/contracts/data.js'
import { record } from '@ra2remake/engine/packages/contracts/data.js'
import type { Media } from './library.js'
import type { Landscape } from '@ra2remake/view/apps/bridge.js'
import type { Arsenal } from './arena.js'
import { restoredBridge } from '@ra2remake/view/apps/render/terrain.js'
import { houseRamps } from '@ra2remake/view/apps/render/house.js'
import { Bank } from './bank.js'
import { buildingArt, mobileArt, vehicleArt } from './actors.js'
import { theaters } from './battlefield.js'
import { range, strip } from './animation.js'
import { int, lower, num, yes } from './weapons.js'
import { weaponArt, effectArt, actorStyle } from './effects.js'
import { tmp, palette } from './sprites.js'

const buildingOffsetY = -15
// Resolve attached terrain animations from the active art stack. Match the
// tile's file name, not just its ordinal. Editions do not share every tile ID.
function terrainLayers(lib: Media, theater: string, md: boolean) {
  const layers = new Map<string, { id: string; x: number; y: number; part: number }>()
  const config = theaters[theater]?.[1]
  if (!config) return layers
  const name = md && lib.files.has(config) ? config : config.replace(/md\.ini$/, '.ini')
  if (!lib.files.has(name)) return layers
  const dictionary = lib.ini(name)
  for (const [key, entry] of dictionary) {
    if (!/^tileset\d+$/.test(key) || !entry.filename || !entry.setname) continue
    const section = dictionary.get(lower(entry.setname))
    if (!section) continue
    for (const [anim, value] of Object.entries(section)) {
      const match = /^tile(\d+)anim$/.exec(anim)
      if (!match || !value) continue
      const key = 'tile' + match[1]
      const file = lower(entry.filename) + match[1] + '.' + lib.atlas[theater]!.ext
      layers.set(file, {
        id: lower(value),
        part: int(section[key + 'attachesto']),
        x: int(section[key + 'xoffset']),
        y: int(section[key + 'yoffset']),
      })
    }
  }
  return layers
}

export function landscapeBank(lib: Media, field: { landscape: Landscape }) {
  const { theater, surface, decorations } = field.landscape
  const tiles = lib.atlas[theater]!.tiles,
    bank = new Bank(lib, theater)
  const radar: Record<string, number> = {}
  bank.index.radar = radar
  shroudArt(bank)
  const seen = new Set<string>()
  const suffix = lib.files.has('artmd.ini') ? 'md' : ''
  const layers = terrainLayers(lib, theater, !!suffix)
  const art = lib.ini('art' + suffix + '.ini'),
    rules = lib.ini('rules' + suffix + '.ini')
  for (let i = 0; i < surface.length; i += 5) {
    const id = surface[i + 3]!,
      sub = surface[i + 4]!,
      key = 'tile:' + id + ':' + sub
    if (seen.has(key)) continue
    seen.add(key)
    const files = tiles[id]!.files
    const binding = layers.get(files[0] ?? '')
    if (binding?.part === sub) {
      const cfg = art.get(binding.id) ?? {}
      const file = bank.find(lower(cfg.image || binding.id), yes(cfg.newtheater), yes(cfg.theater))
      const sheet = bank.get(file)
      if (sheet) {
        const layer = 'attachment:' + key
        const { frames, timing } = strip(cfg, Math.max(1, Math.floor(sheet.length / 2)))
        bank.sequence(layer, file, frames, 'iso', binding.x, binding.y, true)
        if (bank.index.sequences[layer]) bank.index.animations![layer] = timing
      }
    }
    const list: string[] = []
    for (const [n, file] of files.slice(0, 8).entries()) {
      const bytes = lib.bytes(file)
      if (!bytes) continue
      const image = tmp(bytes, sub)
      if (!image) continue
      const label = key + '#' + n
      bank.add(label, image, 'iso')
      if (image.radar) radar[label] = image.radar
      list.push(label)
    }
    if (list.length) bank.index.sequences[key] = list
    else bank.warn(key, 'empty')
  }
  const trees = (rules.get('general')?.defaultmiragedisguises ?? 'TREE01,TREE02,TREE03,TREE04')
    .split(',')
    .map((name) => lower(name.trim()))
    .filter(Boolean)
  const repaired = decorations.flatMap(({ name, frame }) => {
    const intact = restoredBridge(name)
    return intact ? [{ name: intact, frame }] : []
  })
  for (const { name, frame } of [
    ...decorations,
    ...repaired,
    ...trees.map((name) => ({ name, frame: 0 })),
  ]) {
    const key = 'decor:' + name + ':' + frame
    if (seen.has(key)) continue
    seen.add(key)
    const id = lower(rules.get(name)?.image || name),
      d = art.get(id) ?? {}
    const file = bank.find(lower(d.image || id), yes(d.newtheater), true)
    if (!file) {
      if (!trees.includes(name)) bank.warn(name, 'missing decoration')
      continue
    }
    try {
      const image = bank.get(file)!,
        num = frame < image.length ? frame : 0
      // Ore drills are animated terrain objects using the unit palette,
      // even when their sprites use a theater extension.
      const source = yes(rules.get(name)?.spawnstiberium)
      const pal =
        source || yes(d.usecelldrawer) || (file.endsWith('.shp') && !yes(d.terrainpalette))
          ? 'unit'
          : 'iso'
      if (yes(rules.get(name)?.wall) && image.length >= 32) {
        for (let i = 0; i < 16; i++) {
          bank.part('decor:' + name + ':' + i, file, i, pal, 0, buildingOffsetY)
          bank.part(
            'decor:' + name + ':' + i + ':shadow',
            file,
            i + image.length / 2,
            'shadow',
            0,
            buildingOffsetY,
          )
          seen.add('decor:' + name + ':' + i)
        }
        continue
      }
      if (source) {
        const count = Math.max(1, Math.floor(image.length / 2))
        bank.sequence(key, file, range(count), pal)
        bank.sequence(key + ':shadow', file, range(count, count), 'shadow', 0, 0, true)
        continue
      }
      bank.part(key, file, num, pal)
      if (image.length % 2 === 0 && image.length > 1)
        bank.part(key + ':shadow', file, num + image.length / 2, 'shadow')
    } catch (err) {
      bank.warn(name, err)
    }
  }
  const cover = trees.map((name) => 'decor:' + name + ':0').filter((key) => bank.index.frames[key])
  if (cover.length) {
    bank.index.sequences.mirage = cover
    bank.index.sequences['mirage:shadow'] = cover.map((key) => key + ':shadow')
  } else bank.warn('mirage', 'missing tree disguises')
  const crate = bank.find('crate', false, true)
  if (crate) bank.part('crate', crate, 0, 'iso')
  for (const family of ['ore', 'gem']) {
    for (let n = 0; n < 6; n++) {
      const name = (family === 'ore' ? 'tib' : 'gem') + String(n + 1).padStart(2, '0')
      const file = bank.find(name, false, true)
      for (let f = 0; f < 12; f++) bank.part(family + ':' + n + ':' + f, file, f, 'overlay', 0, -20)
    }
  }
  return bank
}

// A static editor scene needs only the structures present on this map.
// Reuse the match decoder, including theater substitutions and custom art.
export function editorBuildings(bank: Bank, lib: Media, presentation: Fields) {
  const yr = lib.files.has('artmd.ini')
  const art = lib.ini(yr ? 'artmd.ini' : 'art.ini'),
    rules = lib.ini(yr ? 'rulesmd.ini' : 'rules.ini')
  const products: Fields = {},
    units: Fields = {}
  for (const [id, a] of Object.entries(presentation)) {
    if (id.startsWith('resource:') || !record(a)) continue
    products[id] = { group: 'structure' }
    units[id] = { tags: [] }
  }
  addActors(
    bank,
    art,
    rules,
    { tables: { products, units }, presentation },
    Object.keys(products),
    {},
    true,
  )
}

// Decode full animation strips for a single unit in the MOD editor.
export function actorPreview(
  bank: Bank,
  art: ReturnType<Media['ini']>,
  rules: ReturnType<Media['ini']>,
  id: string,
  row: Fields,
  resource?: Fields,
) {
  const presentation: Fields = { [id]: row.appearance! }
  if (resource && record(row.appearance) && typeof row.appearance.resource === 'string')
    presentation['resource:' + row.appearance.resource] = resource
  addActors(
    bank,
    art,
    rules,
    { tables: { units: { [id]: row.unit! }, products: { [id]: row.product! } }, presentation },
    [id],
    {},
  )
  return bank
}

function addActors(
  bank: Bank,
  art: ReturnType<Media['ini']>,
  rules: ReturnType<Media['ini']>,
  p: { tables: Record<string, Fields>; presentation: Fields },
  structures: string[],
  aliases: Record<string, string>,
  preview = false,
) {
  const buildings = new Set<string>()
  const colors = rules.get('colors')
  if (colors) bank.index.remaps = houseRamps(colors)
  const actors: NonNullable<typeof bank.index.actors> = (bank.index.actors = {})
  const onMap = new Set(structures)
  const boosts = new Map<string, number>()
  const display = rules.get('audiovisual')
  for (const [list, k] of [
    ['infantrytypes', 'extrainfantrylight'],
    ['vehicletypes', 'extraunitlight'],
    ['aircrafttypes', 'extraaircraftlight'],
  ] as const) {
    const gain = num(display?.[k], 0)
    if (gain) for (const id of Object.values(rules.get(list) ?? {})) boosts.set(lower(id), gain)
  }
  const registered = new Set(Object.values(rules.get('animations') ?? {}).map((id) => id.toLowerCase()))
  for (const id of [...Object.keys(p.tables.products!), ...Object.keys(aliases)]) {
    const ref = aliases[id] ?? id
    const d = p.tables.products![ref] as Fields,
      appearance = p.presentation[ref] as Fields
    // Large static scenery is loaded per map. Dynamic actors may enter
    // during play even if the lobby cannot produce them.
    if (d.group === 'civilian' && !onMap.has(id)) continue
    const rule = rules.get(ref) ?? {}
    actors[id] = actorStyle(rule, art.get(String(appearance?.art)) ?? {}, appearance)
    if (!appearance && ref === 'terrain:tree') {
      // Terrain obstacles normally draw their individual map decorations.
      // Give the generic product a preview when the showroom requests it.
      const tree = bank.find('tree01', false, true)
      if (tree) {
        bank.part('actor:' + id, tree, 0, 'iso')
        bank.part('actor:' + id + ':shadow', tree, 1, 'shadow')
        continue
      }
    }
    if (!appearance) {
      bank.warn(id, 'missing appearance')
      continue
    }
    const name = String(appearance.image),
      key = 'actor:' + id
    const resource = p.presentation['resource:' + String(appearance.resource)]
    if (record(resource) && typeof resource.pixels === 'string') {
      const width = Number(resource.width),
        height = Number(resource.height)
      const data = Buffer.from(resource.pixels, 'base64')
      if (width > 0 && height > 0 && width <= 512 && height <= 512 && width * height === data.length) {
        bank.index.colors.custom ??= Array.from(
          { length: 256 },
          (_, i) =>
            (Math.round(((i >> 5) * 255) / 7) << 16) |
            (Math.round((((i >> 2) & 7) * 255) / 7) << 8) |
            ((i & 3) * 85),
        )
        bank.add(
          key,
          { width, height, x: -Math.floor(width / 2), y: -Math.floor(height * 0.75), data },
          'custom',
        )
        bank.alias('icon:' + id, key)
        for (let i = 0; i < 32; i++) {
          bank.alias(key + ':dir' + i, key)
          bank.alias(key + ':' + i, key)
          bank.index.sequences[key + ':ready:' + i] = [key]
        }
        continue
      }
    }
    const data = art.get(String(appearance.art)) ?? {}
    try {
      if (appearance.cameo)
        bank.part('icon:' + id, bank.find(String(appearance.cameo), false), 0, 'cameo')
      const style = actors[id]!
      const boost = boosts.get(ref)
      if (boost) style.extraLight = boost
      if (d.special && rule.superweapon) {
        style.abilityKey = lower(rule.superweapon)
        const cameo = lower(rules.get(style.abilityKey)?.sidebarimage)
        if (cameo) bank.part('icon:ability:' + id, bank.find(cameo, false), 0, 'cameo')
      }
      if (!preview && appearance.voxel) {
        vehicleArt(bank, key, name, rule, data, style, art)
        continue
      }
      // GAGREEN refers to a theater tile. A null SHP is only its
      // placeholder, so retain the tile's own centre and palette.
      if (name === 'null' && rule.totile) {
        const bytes = bank.source.bytes(lower(rule.totile) + '.' + bank.extension)
        const tile = bytes && tmp(bytes, 0)
        if (tile) {
          bank.add(key, tile, 'iso')
          continue
        }
      }
      // Stock GADUMY names a theater-specific NTIRON, but the supplied
      // packages include the generic NGIRON. Prefer a real override.
      let file =
        bank.find(name, !!appearance.theater, yes(data.theater)) ??
        (ref === 'gadumy' && name === 'ntiron' ? bank.find(name, true) : undefined)
      if (!file && name === ref) {
        // The four stop signs also ship as terrain SHPs, with a dedicated
        // palette and shadow plane. Let any explicit building win.
        if (ref === 'caarmr') {
          // No CAARMR sprite in the supplied RA2 MIX. The substitute uses
          // the same 4x4 foundation. Keep the original type and rules.
          file = bank.find('cawash04')
          if (file) bank.warn(id, 'using CAWASH04 for missing armory')
        }
        const sign: Record<string, string> = {
          casin01n: 'sign03',
          casin01e: 'sign04',
          casin01w: 'sign05',
          casin01s: 'sign06',
        }
        if (sign[ref]) {
          const fallback = bank.find(sign[ref]!, false, true)
          if (fallback && bank.get(fallback)) {
            bank.part(key, fallback, 0, 'iso')
            bank.part(key + ':shadow', fallback, 1, 'shadow')
            continue
          }
        }
      }
      if (!file || !bank.get(file)) {
        bank.warn(id, 'missing sprite ' + name)
        continue
      }
      if (['structure', 'defense', 'civilian'].includes(String(d.group))) {
        buildings.add(id)
        const tags = (p.tables.units![ref] as Fields).tags
        const bunker = Array.isArray(tags) && tags.includes('tankbunker')
        buildingArt(
          bank,
          key,
          art,
          rule,
          data,
          style,
          file,
          bunker,
          Math.round(num(rules.get('general')?.builduptime, 0.06) * 900),
          preview,
          registered,
        )
      } else {
        mobileArt(bank, key, file, rule, data, style, art.get(String(appearance.sequence)))
      }
    } catch (err) {
      bank.warn(id, err)
    }
  }
  // Building SHPs are anchored at the top vertex of the rear tile.
  // Rebase every layer (including aliases) without moving logical cells,
  // infantry feet, voxel pivots or the terrain's centre-based anchors.
  const named = [...buildings].filter((id) => id.includes(':'))
  for (const [key, frame] of Object.entries(bank.index.frames)) {
    if (
      !key.startsWith('actor:') ||
      (!buildings.has(key.slice(6).split(':')[0]!) &&
        !named.some((id) => key === 'actor:' + id || key.startsWith('actor:' + id + ':')))
    )
      continue
    const copy: typeof frame = [...frame]
    copy[3] += buildingOffsetY
    bank.index.frames[key] = copy
    // One fixed extent for every state, including moving cranes, flags
    // and construction strips. Never size the camera to a single pose.
    const id =
      named.find((id) => key.startsWith('actor:' + id + ':') || key === 'actor:' + id) ??
      key.slice(6).split(':')[0]!
    const actor = actors[id]
    if (actor) {
      const [w, h, x, y] = copy
      const box = (actor.bounds ??= { left: x, top: y, right: x + w, bottom: y + h })
      box.left = Math.min(box.left, x)
      box.right = Math.max(box.right, x + w)
      box.top = Math.min(box.top, y)
      box.bottom = Math.max(box.bottom, y + h)
    }
  }
}

export function unitBank(
  lib: Media,
  source: Arsenal,
  yr: boolean,
  theater: string,
  structures: string[],
  aliases: Record<string, string> = {},
) {
  const p = yr ? source.addon : source.base
  const bank = new Bank(lib, theater),
    art = lib.ini(yr ? 'artmd.ini' : 'art.ini'),
    rules = lib.ini(yr ? 'rulesmd.ini' : 'rules.ini')
  pointerArt(bank)
  insigniaArt(bank)
  const wrench = bank.find('wrench', false)
  if (wrench)
    bank.sequence(
      'status:repair',
      wrench,
      range(bank.get(wrench)?.length ?? 0),
      bank.index.colors.mouse ? 'mouse' : 'cameo',
    )
  else bank.warn('wrench', 'missing building repair status')
  addActors(bank, art, rules, p, structures, aliases)
  weaponArt(bank, art, rules, p.tables.weapons!)
  // SMOKEY mixes indices from several colour ramps. Approximate its
  // neutral smoke remap independently of the regular explosion palette.
  bank.index.colors.smoke = bank.index.colors.anim!.map((rgb) => {
    const gray = Math.round(((rgb >>> 16) * 3 + ((rgb >>> 8) & 255) * 6 + (rgb & 255)) / 10)
    return gray * 0x010101
  })
  effectArt(bank, art, rules)
  return bank
}

export function insigniaArt(bank: Bank) {
  const pips = bank.find('pips', false)
  const colors = bank.source.bytes('palette.pal')
  if (!pips || !colors || colors.length < 768) return
  bank.index.colors.pips = palette(colors)
  bank.part('status:rank1', pips, 14, 'pips')
  bank.part('status:rank2', pips, 15, 'pips')
}

export function pointerArt(bank: Bank) {
  const source = bank.source
  const file = source.files.has('mouse.sha') ? 'mouse.sha' : 'mouse.shp'
  const data = source.bytes('mousepal.pal')
  if (!source.files.has(file) || !data) {
    bank.warn(file, 'missing pointer sprites')
    return
  }
  try {
    bank.index.colors.mouse = palette(data)
    for (const [key, start, count] of [
      ['arrow', 0, 1],
      ['select', 18, 13],
      ['move', 31, 10],
      ['denied', 41, 1],
      ['pan', 385, 1],
      ['attack', 53, 5],
      ['pursue', 58, 5],
      ['enter', 89, 10],
      ['no-enter', 99, 10],
      ['deploy', 110, 9],
      ['no-deploy', 119, 1],
      ['sell', 129, 20],
      ['no-sell', 149, 1],
      ['service', 150, 20],
      ['repair', 170, 20],
      ['no-repair', 190, 1],
      ['airdrop', 259, 10],
      ['storm', 279, 10],
      ['dynamite', 204, 5],
      ['defuse', 369, 5],
      ['engineer', 299, 10],
      ['c4', 309, 10],
      ['strike', 319, 10],
      ['shield', 346, 10],
      ['teleport', 357, 10],
      ['blocked', 384, 1],
      ['advance', 404, 5],
    ] as const) {
      bank.sequence(
        'pointer:' + key,
        file,
        Array.from({ length: count }, (_, i) => start + i),
        'mouse',
      )
    }
  } catch (e) {
    bank.warn(file, e)
  }
}

// 47 Westwood tile frames. The renderer sends the four sides (N,E,S,W)
// and corners (NW,SW,NE,SE) as an 8-bit neighborhood. A covered side
// already shades its adjacent corners.
export function shroudFrame(mask: number) {
  const sides = mask & 15,
    corners = mask >> 4
  if (!sides) return [0, 32, 35, 39, 33, 36, 45, 43, 34, 44, 38, 42, 37, 40, 41, 46][corners]!
  const covered = (sides & 1 ? 5 : 0) | (sides & 2 ? 12 : 0) | (sides & 4 ? 10 : 0) | (sides & 8 ? 3 : 0)
  const variant = (sides << 4) | (corners & ~covered)
  const extra = [24, 34, 50, 65, 97, 132, 152, 196, 18, 33, 68, 136, 26, 35, 69, 140].indexOf(variant)
  return extra < 0 ? sides : 16 + extra
}
function shroudArt(bank: Bank) {
  for (const type of ['shroud', 'fog']) {
    const file = type + '.shp'
    if (!bank.source.files.has(file)) continue
    try {
      for (let i = 1; i < 256; i++) bank.part(type + ':' + i, file, shroudFrame(i), 'shade')
    } catch (e) {
      bank.warn(file, e)
    }
  }
}
