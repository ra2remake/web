import { buildWorld as simulate, type Recipe as RulesRecipe } from '@ra2remake/mechanics/apps/rules/world.js'
import type { Landscape } from '@ra2remake/view/apps/bridge.js'
import { placedScene } from '@ra2remake/view/apps/scene.js'
export interface Recipe extends RulesRecipe {
  landscape: Landscape
}
type Args = Parameters<typeof simulate> extends [unknown, ...infer Tail] ? Tail : never
export function buildWorld({ landscape, ...rules }: Recipe, ...args: Args) {
  const { placement, ...result } = simulate(rules, ...args)
  return { ...result, landscape: placedScene(landscape, placement) }
}
