import { allowedController, resolveSeats } from '@ra2remake/engine/apps/lobby.js'
import { defaultColors } from '@ra2remake/engine/apps/bridge.js'
import { check, integer, record } from '@ra2remake/engine/packages/contracts/data.js'
import { mapEnabled } from '@ra2remake/game/apps/maps.js'
import { setEdition } from '@ra2remake/game/apps/mods.js'
import { activeBots } from '@ra2remake/mechanics/apps/bot-catalog.js'
import { menuModes, supported } from '@ra2remake/mechanics/apps/rules/modes.js'
import type { BattleCatalog, Entry } from '@ra2remake/view/apps/bridge.js'
import { available, type Profile } from './profile.js'

const key = 'rts-lab.battle.skirmish.v1'
const flags = [
  'yr',
  'solidBridges',
  'noHuts',
  'allyBase',
  'multiEngineer',
  'yardStart',
  'crates',
  'fog',
  'explored',
  'redeploy',
  'invincibleTech',
  'alwaysRadar',
  'autoRepair',
  'short',
  'super',
]
const columns = { sides: 'country', colors: 'color', slots: 'slot', teams: 'team', bots: 'controller' }

export function rememberGame(
  params: URLSearchParams,
  values: (field: string) => string[],
  defeatMode: string,
  seed?: number,
) {
  const saved: Record<string, string> = { defeatMode }
  for (const id of [...flags, 'map', 'mode', 'initialSpeed', 'units', 'credits', 'tech'])
    saved[id] = params.get(id)!
  for (const [id, field] of Object.entries(columns)) saved[id] = values(field).join(',')
  if (seed !== undefined) saved.seed = String(seed)
  try {
    localStorage.setItem(key, JSON.stringify(saved))
  } catch {
    /* private browsing / quota */
  }
}

export function previousGame(
  initial: URLSearchParams,
  maps: Entry[],
  data: BattleCatalog,
  profile: Profile,
) {
  // Deep links, replays and test fixtures take precedence over browser defaults.
  if ([...initial.keys()].some((k) => !['lang', 'show'].includes(k))) return initial
  try {
    const source = localStorage.getItem(key)
    if (!source) return initial
    const v: unknown = JSON.parse(source)
    check(record(v) && Object.values(v).every((x) => typeof x === 'string'), 'INVALID_GAME')
    const raw = v as Record<string, string>
    const map = maps.find((m) => m.hash === raw.map)
    check(
      map &&
        flags.every((f) => ['0', '1'].includes(raw[f]!)) &&
        ['all', 'team'].includes(raw.defeatMode!),
      'INVALID_GAME',
    )
    const read = (v: string, min: number, max: number) => {
      check(/^\d+$/.test(v), 'INVALID_NUMBER')
      return integer(Number(v), 'option', min, max)
    }
    read(raw.units!, 0, 10)
    read(raw.tech!, 1, 10)
    check(read(raw.credits!, 0, 1000000) % 500 === 0, 'INVALID_MONEY')
    read(raw.initialSpeed!, 1, 5)
    if (raw.seed !== undefined) read(raw.seed, 0, 0xffffffff)
    const yr = raw.yr === '1',
      catalog = available(data, profile),
      plan = setEdition(catalog, profile.plan, yr)
    const modes = menuModes(data.modeLayers ?? [], catalog, plan)
    check(
      supported(map, modes).some((id) => id === raw.mode),
      'INVALID_MODE',
    )
    const bots = activeBots(data.bots ?? [], plan.enabled, map.controllers, map.lobby?.disableBots)
    const [countries, colors, slots, teams, controllers] = Object.keys(columns).map((k) =>
      raw[k]!.split(','),
    ) as [string[], string[], string[], string[], string[]]
    check(
      [colors, slots, teams, controllers].every((a) => a.length === countries.length) &&
        controllers.filter((id) => id === 'human').length <= 1 &&
        controllers.every(
          (id, i) =>
            allowedController(map.lobby, i + 1, id) &&
            (!id || id === 'human' || bots.some((b) => b.id === id)),
        ),
      'INVALID_SEATS',
    )
    const availableCountries = yr ? data.countries.yr : data.countries.ra2
    const selections = countries.map((country, i) => {
      check(country.startsWith('?') || Object.hasOwn(availableCountries, country), 'INVALID_COUNTRY')
      return {
        country,
        color: colors[i] === '?' ? '?' : defaultColors[read(colors[i]!, 1, 16)]!,
        team: teams[i] === '?' ? -1 : read(teams[i]!, 0, 8),
        position: slots[i] === '?' ? -1 : read(slots[i]!, 0, map.players - 1),
      }
    })
    const ids = controllers.flatMap((id, i) => (id ? [i + 1] : []))
    check(
      controllers.length <= (map.lobby?.maxPlayers ?? map.players) &&
        (!controllers.includes('') || map.lobby?.seats?.length),
      'INVALID_SEATS',
    )
    resolveSeats(
      ids.map((n) => selections[n - 1]!),
      map,
      availableCountries,
      42,
      ids,
    )
    check(mapEnabled(map, plan), 'UNAVAILABLE_MAP')
    const params = new URLSearchParams()
    for (const name of [
      ...flags,
      'map',
      'mode',
      'initialSpeed',
      'units',
      'credits',
      'tech',
      'defeatMode',
      'seed',
      ...Object.keys(columns),
    ])
      if (raw[name] !== undefined) params.set(name, raw[name]!)
    if (!controllers.includes('human')) params.set('auto', '1')
    return params
  } catch {
    try {
      localStorage.removeItem(key)
    } catch {
      /* storage unavailable */
    }
    return initial
  }
}
