import { mapLayer } from '@ra2remake/game/node.js'
import type { Library, MapEntry } from './library.js'
import type { battlePacks } from './installed.js'
import type { Settings } from '@ra2remake/mechanics/apps/rules/placement.js'
import type { Recipe } from '../scene.js'
import type { Selection } from '@ra2remake/mechanics/apps/rules/world.js'
import { buildWorld } from '../scene.js'
export { prepare, mapDefenses } from '@ra2remake/mechanics/apps/rules/placement.js'
export type { Settings } from '@ra2remake/mechanics/apps/rules/placement.js'
export type Arsenal = ReturnType<typeof battlePacks>

// File access ends here. The browser, CLI and replay host run the same final
// composition after they know the active (including locally imported) mods.
export function recipe(lib: Library, source: Arsenal, entry: MapEntry, options: Settings = {}): Recipe {
  const { variants, landscape, ...field } = lib.map(entry)
  const yr = options.expansion !== false
  return {
    landscape,
    field: { ...field, variants: [...variants] },
    warnings: entry.warnings.filter((w) => w.startsWith('EMBEDDED_RULES')),
    layers: [
      source.core,
      source.ra2,
      source.ra2View,
      ...(yr || options.expandedRules ? [source.yrCore] : []),
      ...(yr ? [source.yr, source.yrView] : []),
      mapLayer(entry),
    ],
  }
}
export function arena(
  lib: Library,
  source: Arsenal,
  entry: MapEntry,
  options: Settings = {},
  selection?: Selection,
) {
  const prepared = selection
    ? undefined
    : options.expansion !== false
      ? source.addon
      : options.expandedRules
        ? undefined
        : source.base
  return buildWorld(recipe(lib, source, entry, options), entry, options, selection, prepared)
}
