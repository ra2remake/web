import type { MapLighting } from '@ra2remake/view/apps/bridge.js'
import { tr } from '@ra2remake/view/mods/language.js'

export function lightLabel(light?: MapLighting) {
  if (!light) return tr('日间')
  const names = { dawn: '晨光', day: '日间', dusk: '黄昏', night: '夜间' }
  const label = tr(names[light.period])
  return light.clock ? light.clock + ' · ' + label : label
}

export { coefficients, terrainColor, terrainStyle } from '@ra2remake/view/apps/render/environment.js'
