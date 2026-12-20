import { installed, scope } from '@ra2remake/game/packages.js'
import { createRequire } from 'node:module'
import { existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { check } from '@ra2remake/engine/packages/contracts/data.js'
import type { Pack } from '@ra2remake/engine/packages/content/index.js'
import { compose, splitLayers } from '@ra2remake/engine/packages/content/index.js'
import { catalog } from '@ra2remake/game/apps/mods.js'
import { programs } from '@ra2remake/game/apps/programs.js'
import { mechanics, roster, extended, expansion, editions } from '@ra2remake/game/mods/editions.js'
import { botTypes, manifest, modRoot, plugin, slug, packageDir } from '@ra2remake/game/node.js'
import { assetRoot } from './library.js'
const fixed = new Set(editions.map((m) => slug(m.id)))
function present(pack: Pack) {
  return existsSync(resolve(packageDir(modRoot, slug(pack.id)), 'simulation.json'))
}
export function battlePacks() {
  const hasExtended = present(extended),
    hasExpansion = hasExtended && present(expansion)
  const warnings: string[] = []
  function component(expected: Pack, visual = false) {
    if (!visual) return plugin(expected)
    const layer = manifest(resolve(assetRoot, slug(expected.id)), 'presentation')
    const edits = manifest(packageDir(modRoot, slug(expected.id)), 'presentation')
    if (edits) {
      check(
        edits.viewOnly && edits.id === expected.id + ':view' && edits.version === expected.version,
        'INVALID_VIEW_PAIR',
      )
      return { ...edits, presentation: { ...layer?.presentation, ...edits.presentation } }
    }
    if (!layer) {
      warnings.push('MISSING_VIEW ' + slug(expected.id) + '/presentation.json')
      return splitLayers({ ...expected, presentation: {} })[1]!
    }
    check(
      layer.viewOnly &&
        layer.id === expected.id + ':view' &&
        layer.version === expected.version &&
        layer.requires?.[expected.id] === expected.version,
      'INVALID_VIEW_PAIR ' + expected.id,
    )
    return layer
  }
  const core = component(mechanics),
    ra2 = component(roster),
    yrCore = hasExtended ? component(extended) : extended,
    yr = hasExpansion ? component(expansion) : expansion
  const ra2View = component(roster, true),
    yrView = component(expansion, true)
  function data(list: Pack[]) {
    const { tables, presentation } = compose(list)
    return { tables, presentation, diagnostics: [] as string[] }
  }
  return {
    core,
    ra2,
    yrCore,
    yr,
    ra2View,
    yrView,
    warnings,
    base: data([core, ra2, ra2View]),
    addon: hasExpansion ? data([core, ra2, yrCore, yr, ra2View, yrView]) : data([core, ra2, ra2View]),
  }
}

// Optional mods live in fixed, local subdirectories. No path is supplied by
// the browser. A pair of manifests is managed as a single logical entry.
export function discover(root = modRoot, packages = installed) {
  const unavailable: Record<string, string[]> = {}
  const mods = new Map<string, { folder: string; pack: Pack; media: string }>(),
    warnings: string[] = []
  const missing = editions.filter((p) => !present(p)).map((p) => p.id)
  for (const id of missing) unavailable[id] = [scope + slug(id)]
  const folders = new Set<string>()
  for (const dir of [root, assetRoot]) {
    if (!existsSync(dir)) continue
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      if (!item.isDirectory()) continue
      if (
        dir === root &&
        existsSync(resolve(dir, item.name, 'package.json')) &&
        [...packages.values()].some((pkg) => pkg.dir === resolve(dir, item.name))
      )
        continue
      folders.add(item.name)
    }
  }
  for (const name of packages.keys()) folders.add(name.slice(scope.length))
  for (const folder of new Set([
    'official-maps',
    'community-maps',
    'rich-fields',
    'subsidy',
    ...[...folders].sort(),
  ])) {
    if (fixed.has(folder) || !/^[a-z0-9][a-z0-9._-]{0,95}$/.test(folder)) continue
    try {
      const pkg = packages.get(scope + folder)
      const path = pkg?.dir ?? resolve(root, folder)
      const media = existsSync(resolve(assetRoot, folder)) ? resolve(assetRoot, folder) : path
      const sim = manifest(path, 'simulation')
      const descriptor = sim ? undefined : (manifest(path, 'mod') ?? (pkg?.mod as Pack | undefined))
      const skin = manifest(path, 'presentation') ?? manifest(media, 'presentation')
      if (!sim && !skin && !descriptor) continue
      check(
        !(descriptor && skin) && !sim?.viewOnly && !sim?.presentation && (!skin || skin.viewOnly),
        'INVALID_MOD_LAYERS',
      )
      if (sim && skin) {
        check(
          skin.id === sim.id + ':view' &&
            skin.version === sim.version &&
            skin.requires?.[sim.id] === sim.version,
          'INVALID_VIEW_PAIR',
        )
        check(
          Object.keys(skin.requires).length === 1 && !skin.loadAfter && !skin.conflicts,
          'USE_STANDALONE_VIEW',
        )
      }
      const pack =
        sim && skin ? { ...sim, presentation: skin.presentation ?? {} } : (sim ?? descriptor ?? skin!)
      catalog([pack])
      programs(pack.id, pack.definitions?.controllers)
      check(!mods.has(pack.id), 'DUPLICATE_ID ' + pack.id)
      const require = createRequire(resolve(path, 'package.json'))
      const missing =
        pkg?.dependencies.filter((dep) => {
          if (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/i.test(dep)) return true
          if (packages.has(dep)) return false
          try {
            require.resolve(dep)
            return false
          } catch {
            return !require.resolve.paths(dep)?.some((d) => existsSync(resolve(d, dep, 'package.json')))
          }
        }) ?? []
      if (missing.length) {
        unavailable[pack.id] = missing
        warnings.push(pack.id + ' · DEPENDENCY_MISSING ' + missing.join(', '))
      }
      mods.set(pack.id, { folder, pack, media })
    } catch (e) {
      const code = e instanceof Error ? e.message.split(' ')[0]! : ''
      warnings.push(folder + ' · ' + (/^[A-Z_]+$/.test(code) ? code : 'INVALID_MOD'))
    }
  }
  const owners = [...editions.map((pack) => ({ pack, folder: slug(pack.id) })), ...mods.values()]
  const bots = owners.flatMap(({ pack, folder }) =>
    unavailable[pack.id] ? [] : botTypes(pack.id, folder, packages),
  )
  return { mods, warnings, unavailable, missing, bots }
}
