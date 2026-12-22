import type { Ini } from './ww.js'
import { type Section, lower } from '@ra2remake/view/apps/import/weapons.js'
export { type Section, yes, lower, names, num, int, pct } from '@ra2remake/view/apps/import/weapons.js'
const missiles: Record<string, [string, string]> = {
  v3launcher: ['v3rocket', 'v3wh'],
  dredlauncher: ['dmisl', 'dmislwh'],
  cruiselauncher: ['cmisl', 'cmislwh'],
}

// Missile launchers keep their ordinary weapon section. The spawned
// projectile's promoted payload is selected through General/CombatDamage.
export function promotedLauncher(rules: Ini, key?: string) {
  const id = lower(key),
    kind = missiles[id]?.[0]
  return kind && rules.get('general')?.[kind + 'elitedamage'] ? id + 'e' : undefined
}

// Some super weapons specify a warhead in General rather than a WeaponType.
// Feed those through the same armor and impact conversion as ordinary shells.
export function weaponSection(rules: Ini, id: string): Section | undefined {
  const g = rules.get('general')!
  if (id === 'ivan-charge') {
    const cfg = rules.get('combatdamage')
    if (cfg?.ivanwarhead)
      return { warhead: cfg.ivanwarhead, damage: cfg.ivandamage ?? '450', report: 'ExplosionCrazyIvan' }
  }
  if (id === 'storm-bolt' && g.lightningwarhead)
    return {
      damage: g.lightningdamage ?? '250',
      warhead: g.lightningwarhead,
      report: 'WeatherStrike',
      bright: 'yes',
    }
  if (id === 'debris-large' || id === 'debris-small')
    return { warhead: 'HE', damage: id === 'debris-large' ? '20' : '10' }
  if (id === 'mutate-explosion') {
    const head = rules.get('specialweapons')?.mutateexplosionwarhead
    if (head) return { damage: '10000', warhead: head }
  }
  if (id === 'dominator-blast' && g.dominatorwarhead)
    return { damage: g.dominatordamage ?? '1000', warhead: g.dominatorwarhead }
  if (id.endsWith('e') && missiles[id.slice(0, -1)]) return rules.get(id) ?? rules.get(id.slice(0, -1))
  return rules.get(id)
}
