import {
  chronoTransferTicks,
  specialLightTicks,
  descentTicks,
  type Point,
  type Signal,
} from '@ra2remake/engine/modules/tactics/api.js'
import type { Client } from './client.js'
import { nuclearCloudTicks } from './effect-history.js'

type Notice = Extract<Signal, { type: 'battle:notice' }>
type Library = Pick<Client, 'rules' | 'catalog' | 'sprites'>

// A gallery clip includes the two ends of a long flight and omits the
// off-screen wait. Once an effect is visible, its clock is the live one.
export function previewSpecial(g: Library, type: string, owner: number) {
  const d = g.catalog[type]!,
    cfg = g.rules.strategy!,
    ability = d.special
  const notices: { tick: number; signal: Notice }[] = []
  const gap = 4,
    source = { x: 9, y: 9 },
    aim = { x: 9 + gap, y: 9 - gap }
  function add(kind: string, tick: number, amount = 0, at: Point = aim) {
    notices.push({
      tick,
      signal: { type: 'battle:notice', kind: 'ability:' + kind, unit: ability, owner, amount, ...at },
    })
  }
  let span = 90,
    impact = 12,
    target = 'mtnk',
    allied = false,
    count = 0,
    plane = ''
  const side = cfg.sides.allies
  switch (ability) {
    case 'storm':
      impact = cfg.stormWindup
      span = impact * 2 + 10
      add('cloud', 0, impact)
      add('impact', impact, 1)
      break
    case 'strike':
      impact = 64
      span = impact + Math.max(nuclearCloudTicks, Math.ceil(g.sprites.duration('fx:nukeanim')) + 12)
      add('takeoff', 0, impact, source)
      add('launched', 0, impact)
      add('impact', impact, 1)
      break
    case 'control':
      impact = cfg.controlDelay ?? 45
      span = Math.max(specialLightTicks(impact), Math.ceil(g.sprites.duration('fx:controlCloud')))
      add('launched', 0, impact)
      add('impact', impact, 1)
      break
    case 'airdrop':
      impact = 100
      count = d.dropCount || side?.dropCount || 6
      span = impact + (count - 1) * 5 + descentTicks(cfg.timing) + 14
      target = d.dropType ?? side?.drop ?? 'e1'
      plane = 'pdplane'
      allied = true
      add('launched', 0)
      break
    case 'scan':
      if (g.rules.units[type]!.tags.includes('recon-airfield')) {
        impact = 80
        span = 160
        plane = 'spyp'
      }
      add('impact', impact)
      break
    case 'mutate':
      if (d.payload) impact = 0
      target = 'e2'
      add('launched', 0, impact)
      add('impact', impact)
      add('mutation', impact)
      span = impact + Math.ceil(g.sprites.duration('fx:mutate')) + 28
      break
    case 'teleport':
      allied = true
      impact = chronoTransferTicks
      add('activated', 0)
      add('origin', 0, 0, { x: aim.x - 1, y: aim.y + 1 })
      add('impact', impact)
      break
    default:
      if (ability === 'shield' || ability === 'force') allied = true
      if (ability === 'force') target = 'gapowr'
      add('impact', impact)
  }
  return { notices, span, gap, aim, target, allied, impact, ability, plane, count }
}
