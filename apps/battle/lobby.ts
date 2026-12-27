import {
  allowedController,
  balanced,
  resolveSeats,
  seatLimit,
  teamLimit,
} from '@ra2remake/engine/apps/lobby.js'
import { rememberGame, previousGame } from './skirmish.js'
import type { Room } from '@ra2remake/client/index.js'
import { networkMap } from '@ra2remake/view/apps/online.js'
import { mapEnabled, sources } from '@ra2remake/game/apps/maps.js'
import { mapTitle, theaterName } from './captions.js'
import { tr, language, caption, localTable } from '@ra2remake/view/mods/language.js'
import { sides as factionNames } from '@ra2remake/view/mods/labels.js'
import { MapPreview } from './preview.js'
import { button, element, countryName, input, select } from './client.js'
import { activeBots } from '@ra2remake/mechanics/apps/bot-catalog.js'
import type { BotType } from '@ra2remake/engine/apps/bridge.js'
import { menuModes, supported } from '@ra2remake/mechanics/apps/rules/modes.js'
import type { Mode } from '@ra2remake/mechanics/apps/rules/modes.js'
import type { MatchMode, Entry, BattleCatalog } from '@ra2remake/view/apps/bridge.js'
import { colors } from './textures.js'
import { available } from './profile.js'
import type { Profile } from './profile.js'
import { Media } from './media.js'
import { defaultPlan, setEdition } from '@ra2remake/game/apps/mods.js'
import type { Plan, Catalog } from '@ra2remake/game/apps/mods.js'
import { expansion, roster, extended } from '@ra2remake/game/mods/editions.js'
import { modError, differences, title } from './settings.js'

export function countryChoices(countries: Record<string, string>): [string, string][] {
  const list = Object.keys(countries)
  const result: [string, string][] = [['?', tr('随机国家')]]
  for (const faction of ['allies', 'soviet'])
    if (list.some((id) => countries[id] === faction))
      result.push(['?' + faction, faction === 'allies' ? tr('随机盟军') : tr('随机苏军')])
  if (list.includes('yuricountry')) result.push(['yuricountry', countryName('yuricountry')])
  for (const id of list) if (id !== 'yuricountry') result.push([id, countryName(id)])
  return result
}
const mapPacks = sources.filter((s) => s.optional).map((s) => s.owner)
export const colorNames = localTable(() => [
  tr('中立'),
  tr('蓝色'),
  tr('红色'),
  tr('紫色'),
  tr('黄色'),
  tr('绿色'),
  tr('青色'),
  tr('橙色'),
  tr('粉色'),
  tr('靛蓝'),
  tr('酒红'),
  tr('黄绿'),
  tr('翡翠'),
  tr('棕色'),
  tr('天青'),
  tr('深紫'),
  tr('玫红'),
])
const controls = (key: string) => [
  ...document.querySelectorAll<HTMLSelectElement>('#playersList .' + key),
]
const values = (key: string) => controls(key).map((e) => e.value)
export interface Setup {
  catalog: Catalog
  plan: Plan
  media: Media
  colors: string[]
  params: URLSearchParams
  entry: Entry
  seed: number
  auto: boolean
  strategies?: string[]
}
export class Lobby {
  private network: ReadonlySet<string> | undefined
  private restoreLocal: (() => void) | undefined
  readonly dialog = element<HTMLDialogElement>('lobby')
  private readonly preview = new MapPreview()
  private readonly list = select('list')
  private readonly lookup: Map<string, Entry>
  private modes: Record<string, Mode> = {}
  private bots: BotType[] = []
  private refreshModes() {
    this.bots = activeBots(this.data.bots ?? [], this.plan.enabled)
    const selectMode = select('mode'),
      last = selectMode.value
    this.modes = menuModes(this.data.modeLayers ?? [], available(this.data, this.profile), this.plan)
    for (const info of Object.values(this.modes)) {
      info.label = caption(info.displayName, info.id)
      if (info.hint) info.hint = caption(info.displayHint, info.id + '.hint')
    }
    selectMode.replaceChildren(new Option(tr('全部玩法'), ''))
    if (!this.plan.enabled.includes(roster.id)) return
    for (const { label, id } of Object.values(this.modes))
      selectMode.add(new Option(tr('{0}模式', label), id))
    if (this.modes[last]) selectMode.value = last
  }
  private page = 0
  private fixedSeed = false
  private readonly initialAuto: boolean
  private plan: Plan
  private media: Media
  constructor(
    private readonly maps: Entry[],
    private readonly data: BattleCatalog,
    private profile: Profile,
    initial: URLSearchParams,
    launch: (setup: Setup) => void,
  ) {
    initial = previousGame(initial, maps, data, profile)
    if (initial.has('defeatMode')) select('defeatMode').value = initial.get('defeatMode')!
    this.initialAuto = initial.has('auto')
    this.maps = maps.slice().sort((a, b) => seatLimit(a) - seatLimit(b))
    const capacity = select('mapPlayers')
    for (const n of new Set(this.maps.map(seatLimit)))
      capacity.add(new Option(tr('{0} 人', n), String(n)))
    const mode = select('mode'),
      source = select('mapMod')
    for (const mod of new Set(
      maps
        .flatMap((m) => [m.mapMod, ...(m.additionalProviders ?? [])])
        .filter((id) => !!id && !['user', 'community', ...mapPacks].includes(id)),
    ))
      source.add(
        new Option(mod === 'yr' ? tr('尤里的复仇') : mod === 'ra2' ? tr('红色警戒 2') : mod, mod),
      )
    for (const id of mapPacks)
      if (maps.some((m) => m.sourcePack === id || m.additionalProviders?.includes(id)))
        source.add(new Option(title(id), id))
    if (maps.some((m) => m.userMap)) source.add(new Option(tr('用户地图库'), 'user'))
    mode.onchange = () => this.filter()
    source.onchange = () => {
      if (source.value && !['yr', 'ra2'].includes(source.value)) select('origin').value = 'all'
      this.browse()
    }
    capacity.onchange = () => this.browse()
    this.lookup = new Map(maps.map((m) => [m.hash, m]))
    this.plan = profile.plan
    const yrOption = select('edition').querySelector<HTMLOptionElement>('option[value=yr]')
    const allowYr = !data.missingMods?.some((id) => id === expansion.id || id === extended.id)
    if (yrOption) yrOption.disabled = !allowYr
    if (initial.has('yr') && allowYr)
      this.plan = setEdition(available(data, profile), this.plan, initial.get('yr') !== '0')
    this.media = new Media(data, this.plan)
    this.refreshModes()
    this.edition()
    const requested =
      maps.find((m) => m.name === initial.get('map') || m.hash === initial.get('map')) ??
      maps.find((m) => m.name === 'bldfeud') ??
      maps[0]!
    if (requested.origin !== 'mix') select('origin').value = 'all'
    const modeId = initial.get('mode') as MatchMode
    if (modeId && supported(requested, this.modes).includes(modeId)) mode.value = modeId
    this.filter(requested.hash)
    this.list.onchange = () => this.details()
    select('origin').onchange = () => this.browse()
    input('search').oninput = () => this.browse()
    button('prevMaps').onclick = () => this.browse(this.page - 1)
    button('nextMaps').onclick = () => this.browse(this.page + 1)
    select('players').onchange = () => this.players()
    button('addSeat').onclick = () => {
      const count = select('players')
      if (count.selectedIndex < count.options.length - 1) count.selectedIndex++
      this.players()
    }
    select('edition').onchange = () => {
      try {
        const next = setEdition(
          available(data, this.profile),
          this.plan,
          select('edition').value === 'yr',
        )
        const message = differences(this.plan, next)
        this.plan = next
        this.media = new Media(data, next)
        this.refreshModes()
        this.filter()
        if (!button('begin').disabled)
          element('error').textContent = message ? tr('本局{0}', message) : ''
      } catch (error) {
        this.edition()
        element('error').textContent = modError(error)
      }
    }
    for (const [key, id] of [
      ['units', 'units'],
      ['credits', 'money'],
      ['tech', 'tech'],
      ['seed', 'seed'],
    ] as const)
      if (initial.has(key)) input(id).value = initial.get(key)!
    this.fixedSeed = initial.has('seed')
    input('seed').addEventListener('input', () => {
      this.fixedSeed = true
    })
    input('fogOfWar').checked = initial.get('fog') === '1'
    input('explored').checked = initial.get('explored') === '1'
    input('redeploy').checked = initial.get('redeploy') !== '0'
    for (const id of ['solidBridges', 'noHuts', 'multiEngineer', 'yardStart'])
      input(id).checked = initial.get(id) === '1'
    input('allyBase').checked = initial.get('allyBase') !== '0'
    input('invincibleTech').checked = initial.get('invincibleTech') === '1'
    select('initialSpeed').value = initial.get('initialSpeed') ?? String(profile.options.gameSpeed)
    input('alwaysRadar').checked = initial.get('alwaysRadar') === '1'
    input('autoRepair').checked = initial.get('autoRepair') !== '0'
    if (initial.has('short')) input('short').checked = initial.get('short') !== '0'
    if (initial.has('super')) input('super').checked = initial.get('super') !== '0'
    input('crates').checked = input('crates').disabled || initial.get('crates') === '1'
    const savedBots = initial.get('bots')?.split(',')
    const selected = this.lookup.get(this.list.value)
    if (selected) {
      const sides = initial.get('sides')?.split(',')
      const count = select('players')
      const desired = savedBots?.filter(Boolean).length ?? sides?.length
      if (desired && [...count.options].some((o) => Number(o.value) === desired))
        count.value = String(desired)
      if (!sides && selected.variant) count.selectedIndex = count.options.length - 1
      this.players(sides, savedBots)
    }
    for (const [key, cls] of [
      ['teams', 'team'],
      ['slots', 'slot'],
      ['colors', 'color'],
    ] as const) {
      const params = initial.get(key)?.split(','),
        fields = controls(cls)
      if (
        params &&
        params.length === fields.length &&
        (cls === 'team' || params.every((v, i) => v === '?' || params.indexOf(v) === i)) &&
        params.every(
          (s, i) =>
            (!fields[i]!.disabled || fields[i]!.value === s) &&
            Array.from(fields[i]!.options).some((opt) => opt.value === s),
        )
      )
        fields.forEach((ref, i) => {
          ref.value = params[i]!
          ref.dataset.before = ref.value
        })
    }
    this.refresh()
    element('newGame').onsubmit = (e) => {
      e.preventDefault()
      // Read-only setup queries (including replay checks) reuse this roll.
      if (
        !this.fixedSeed &&
        ['slot', 'team', 'color', 'country'].some((field) => values(field).some((v) => v.startsWith('?')))
      )
        input('seed').value = String(crypto.getRandomValues(new Uint32Array(1))[0])
      const setup = this.get()
      if (!setup) return
      if (this.network) return
      rememberGame(
        setup.params,
        values,
        select('defeatMode').value,
        this.fixedSeed ? setup.seed : undefined,
      )
      this.dialog.close()
      launch(setup)
    }
  }
  beginNetwork(maps: ReadonlySet<string>) {
    if (this.network) return
    const previous = this.plan,
      hash = this.list.value,
      fixedSeed = this.fixedSeed
    const fields = [
      'edition',
      'mode',
      'mapPlayers',
      'mapMod',
      'origin',
      'initialSpeed',
      'defeatMode',
    ].map(select)
    const inputs = [...this.dialog.querySelectorAll<HTMLInputElement>('input')]
    const restore = [...fields, ...inputs].map((el) => {
      const value = el.value,
        checked = el instanceof HTMLInputElement && el.checked
      return () => {
        el.value = value
        if (el instanceof HTMLInputElement) el.checked = checked
      }
    })
    const user = select('mapMod').querySelector<HTMLOptionElement>('option[value="user"]')
    const oldPlayers = select('players').value
    const previousSeats = ['country', 'slot', 'team', 'color', 'controller'].map(
      (k) => [k, values(k)] as const,
    )
    if (!fixedSeed) input('seed').value = String(crypto.getRandomValues(new Uint32Array(1))[0])
    this.network = maps
    if (user) user.hidden = !this.maps.some((m) => m.userMap && maps.has(m.hash))
    this.restoreLocal = () => {
      this.network = undefined
      if (user) user.hidden = false
      this.fixedSeed = fixedSeed
      this.plan = previous
      this.media = new Media(this.data, previous)
      this.refreshModes()
      restore.forEach((f) => f())
      element('playersList').replaceChildren()
      this.filter(hash)
      select('players').value = oldPlayers
      this.players()
      for (const [key, list] of previousSeats)
        controls(key).forEach((el, i) => {
          if (list[i] !== undefined) el.value = el.dataset.before = list[i]!
        })
      this.refresh()
    }
    this.resetFilters()
    element('playersList').replaceChildren()
    this.filter(hash)
  }
  private resetFilters() {
    select('mapMod').value =
      select('mode').value =
      select('mapPlayers').value =
      input('search').value =
        ''
    select('origin').value = 'all'
  }
  endNetwork() {
    this.restoreLocal?.()
    this.restoreLocal = undefined
  }
  networkSetup(currentMap?: string) {
    if (currentMap && this.list.value !== currentMap) {
      const mode = select('mode').value
      this.resetFilters()
      select('mode').value = mode
      this.filter(currentMap)
    }
    const map = this.lookup.get(this.list.value)
    if (!map) return null
    select('players').value = String(seatLimit(map))
    element('playersList').replaceChildren()
    this.players()
    return this.get()
  }
  roomSettings(room: Room) {
    const { launch } = room
    if (launch.enabled.join() !== this.plan.enabled.join()) {
      this.plan = defaultPlan(available(this.data, this.profile), {
        order: launch.enabled,
        enabled: launch.enabled,
      })
      this.media = new Media(this.data, this.plan)
      this.refreshModes()
    }
    this.resetFilters()
    const q = launch.options
    select('mode').value = q.mode ?? ''
    this.filter(launch.map.hash)
    input('seed').value = String(room.seed)
    input('money').value = q.credits ?? '10000'
    input('units').value = q.units ?? '0'
    input('tech').value = q.tech ?? '10'
    select('initialSpeed').value = q.initialSpeed ?? '3'
    for (const id of [
      'solidBridges',
      'noHuts',
      'allyBase',
      'multiEngineer',
      'yardStart',
      'short',
      'crates',
      'super',
      'fogOfWar',
      'explored',
      'redeploy',
      'autoRepair',
      'alwaysRadar',
      'invincibleTech',
    ]) {
      const setting = q[id === 'fogOfWar' ? 'fog' : id]
      input(id).checked =
        setting === undefined
          ? ['allyBase', 'short', 'super', 'redeploy', 'autoRepair'].includes(id)
          : setting === '1'
    }
    select('defeatMode').value = room.policies.defeated
    this.roomMarkers(room)
  }
  roomMarkers(room: Room) {
    select('players').value = String(room.seats.length)
    this.players()
    for (const s of room.seats) {
      const i = s.player - 1
      controls('slot')[i]!.value = s.position < 0 ? '?' : String(s.position)
      controls('color')[i]!.value = s.color === '?' ? '?' : String(colors.indexOf(s.color))
    }
    void this.preview.show(this.lookup.get(room.launch.map.hash), this.media.params)
  }
  get configuration(): Profile {
    return { ...this.profile, plan: this.plan }
  }
  configure(profile: Profile) {
    for (const option of select('mapPlayers').options)
      if (option.value) option.text = tr('{0} 人', option.value)
    for (const option of select('mapMod').options) {
      if (mapPacks.includes(option.value)) option.text = title(option.value)
      if (option.value === 'user') option.text = tr('用户地图库')
      if (option.value === 'yr') option.text = tr('尤里的复仇')
      if (option.value === 'ra2') option.text = tr('红色警戒 2')
    }
    if (select('initialSpeed').value === String(this.profile.options.gameSpeed))
      select('initialSpeed').value = String(profile.options.gameSpeed)
    this.profile = profile
    this.plan = profile.plan
    this.media = new Media(this.data, this.plan)
    this.refreshModes()
    this.filter()
  }
  private edition() {
    if (this.dialog.open || this.network)
      void this.preview.show(this.lookup.get(this.list.value), this.media.params)
    select('edition').value = this.plan.enabled.includes(expansion.id) ? 'yr' : 'ra2'
    element('lobbyMods').textContent = tr('{0} 个 MOD 已启用', this.plan.enabled.length)
    const missing = !this.plan.enabled.includes(roster.id)
    element('error').textContent = missing ? tr('请在设置中启用原版国家与单位 MOD。') : ''
    button('begin').disabled = missing || !this.lookup.has(this.list.value)
  }
  private browse(page?: number) {
    this.filter(page === undefined ? this.list.value : '', page, !!this.network)
  }
  private filter(preferred = this.list.value, page?: number, browsing = false) {
    const origin = select('origin').value,
      mode = select('mode').value as MatchMode,
      source = select('mapMod').value,
      capacity = Number(select('mapPlayers').value),
      q = input('search').value.trim().toLowerCase(),
      prefix = /^(?:(?:地图|地圖|map)\s+sha-256\s+|#)?([a-f0-9]{6,64})$/.exec(q)?.[1]
    const visible = this.maps.filter(
      (m) =>
        (mode ? supported(m, this.modes).includes(mode) : supported(m, this.modes).length > 0) &&
        mapEnabled(m, this.plan) &&
        (!this.network ||
          (seatLimit(m) >= 2 && this.network.has(m.hash) && networkMap(m, this.plan.enabled))) &&
        (!source ||
          m.mapMod === source ||
          m.sourcePack === source ||
          m.additionalProviders?.includes(source) ||
          (source === 'user' && m.userMap)) &&
        (!capacity || seatLimit(m) === capacity) &&
        (origin === 'all' ||
          m.origin === origin ||
          m.status === origin ||
          (origin === 'custom' && m.status === 'no-economy')) &&
        ((prefix && m.hash.startsWith(prefix)) ||
          (m.name + ' ' + mapTitle(m) + ' ' + m.title + ' ' + theaterName(m.theater))
            .toLowerCase()
            .includes(q)),
    )
    // Identify duplicates across pages of the current selection. In the
    // stock collection a name may be unique even when another pack reuses it.
    const names = new Set<string>(),
      ambiguous = new Set<string>()
    for (const map of visible) {
      if (names.has(map.name)) ambiguous.add(map.name)
      names.add(map.name)
    }
    const size = 240,
      total = Math.ceil(visible.length / size)
    this.page = page ?? Math.max(0, Math.floor(visible.findIndex((m) => m.hash === preferred) / size))
    const rows = visible.slice(this.page * size, (this.page + 1) * size)
    this.list.replaceChildren(
      ...rows.map((m) => {
        const kind = mode
          ? ''
          : supported(m, this.modes)
              .filter((k) => !['standard', 'crates', 'unholy', 'meatgrind'].includes(k))
              .map((k) => '[' + this.modes[k]!.label + '] ')
              .join('')
        const title = mapTitle(m) + (mapTitle(m) === m.name ? '' : '  ·  ' + m.name)
        const id = ambiguous.has(m.name) ? '  #' + m.hash.slice(0, 8) : ''
        const opt = new Option(
          '[' +
            seatLimit(m) +
            ']  ' +
            (m.problemSlot || m.partialScript ? '[!] ' : '') +
            kind +
            title +
            id,
          m.hash,
        )
        opt.title = tr('{0}\n地图 SHA-256 {1}', title, m.hash)
        return opt
      }),
    )
    this.list.value =
      rows.find((m) => m.hash === preferred)?.hash ?? (browsing ? '' : rows[0]?.hash) ?? ''
    element('pages').hidden = total <= 1
    element('mapCount').textContent = tr('{0} 张', visible.length.toLocaleString(language))
    element('pageText').textContent = this.page + 1 + ' / ' + total
    button('prevMaps').disabled = this.page <= 0
    button('nextMaps').disabled = this.page >= total - 1
    // Browsing must not change the room map or apply a candidate map's rules.
    if (!browsing) this.details()
  }
  private details() {
    const entry = this.lookup.get(this.list.value)
    this.bots = activeBots(
      this.data.bots ?? [],
      this.plan.enabled,
      entry?.controllers,
      entry?.lobby?.disableBots,
    )
    this.edition()
    const preset = !!entry?.lobby?.preset
    input('money').closest('.rules')!.classList.toggle('preset', preset)
    element('presetRules').hidden = !preset
    this.showPreset(entry)
    element('summary').title = entry ? tr('地图 SHA-256 {0}', entry.hash) : ''

    element('modeHint').textContent = ''
    if (!entry) {
      if (this.network || !this.bots.length) {
        select('players').replaceChildren()
        element('playersList').replaceChildren()
        element('seatHelp').hidden = true
        this.refresh()
      }
      button('begin').disabled = true
      element('summary').textContent = tr('没有匹配的地图')
      return
    }
    element('summary').textContent =
      theaterName(entry.theater) +
      '   ·   ' +
      entry.width +
      ' × ' +
      entry.height +
      '   ·   ' +
      (entry.oil && (select('mode').value || supported(entry, this.modes)[0]) === 'megawealth'
        ? tr('巨富模式 · {0} 口油井', entry.oil)
        : tr('{0} 格矿石', entry.ore)) +
      ' · #' +
      entry.hash.slice(0, 8)
    const mode = (select('mode').value || supported(entry, this.modes)[0]) as MatchMode
    const info = this.modes[mode]!
    element('modeHint').textContent = tr('本局 · {0}　{1}', info.label, info.hint)
    if (entry.lobby?.hint) element('modeHint').textContent = entry.lobby.hint
    const crates = input('crates')
    if (info.crateRate && !crates.disabled) {
      crates.dataset.previous = String(crates.checked)
      crates.checked = true
    }
    if (!info.crateRate && crates.disabled) crates.checked = crates.dataset.previous === 'true'
    crates.disabled = !!info.crateRate
    if (entry.partialScript) element('summary').textContent += tr(' · 部分地图脚本未生效')
    if (entry.problemSlot)
      element('summary').textContent += tr(
        ' · 满员测试在位置 {0} 展开失败，建议换位置',
        entry.problemSlot,
      )
    const count = select('players')
    const max = this.network || this.bots.length ? seatLimit(entry) : 1
    const minimum = Math.max(this.network ? 2 : 1, entry.lobby?.minPlayers ?? 1)
    if (max < minimum) {
      button('begin').disabled = true
      element('error').textContent = tr('地图至少需要 {0} 名玩家，当前没有可用的 BOT。', minimum)
    }
    const previous = Math.max(minimum, Math.min(max, Number(count.value) || 2))
    const sizes = Array.from({ length: max - minimum + 1 }, (_, i) => i + minimum).filter((n) =>
      balanced(
        entry.lobby,
        Array.from({ length: n }, (_, i) => i + 1),
      ),
    )
    count.replaceChildren(...sizes.map((n) => new Option(String(n), String(n))))
    if (sizes.length) count.value = String(sizes.find((n) => n >= previous) ?? sizes.at(-1))
    this.players()
  }

  private players(initial?: string[], saved?: string[]) {
    const box = element('playersList'),
      entry = this.lookup.get(this.list.value),
      total = entry?.players ?? 2
    const previousChoices = (key: string) => controls(key).map((el) => (el.disabled ? '?' : el.value))
    const prev = {
      countries: previousChoices('country'),
      slots: previousChoices('slot'),
      teams: previousChoices('team'),
      colors: previousChoices('color'),
      controllers: values('controller'),
    }
    const active = Number(select('players').value)
    // Show empty seats on maps with fixed roles. Taking a different role
    // should not require adding bots to fill the intervening seats.
    const count =
      !this.network && active && entry?.lobby?.seats?.length && !entry.lobby.balancedTeams
        ? seatLimit(entry)
        : active
    const fixed = entry?.lobby?.seats?.slice(0, count) ?? []
    const firstOpen = Array.from({ length: count }, (_, i) => i).find((i) => !fixed[i]?.bot) ?? -1
    const before = saved ?? prev.controllers
    const oldHuman = before.indexOf('human')
    const human =
      oldHuman >= 0 && oldHuman < count && !fixed[oldHuman]?.bot
        ? oldHuman
        : !this.bots.length || oldHuman >= 0 || (!this.initialAuto && (!before.length || !!saved))
          ? firstOpen
          : -1
    const taken = new Set<number>()
    fixed.forEach((s, i) => {
      if (s.bot) taken.add(i)
    })
    if (human >= 0) taken.add(human)
    for (const preferExisting of [true, false])
      for (let i = 0; i < count && taken.size < active; i++)
        if (!preferExisting || before[i]) taken.add(i)
    box.replaceChildren()
    const help = element('seatHelp').querySelector('span')!
    help.textContent = entry?.lobby?.balancedTeams
      ? tr('固定基地 · 选择指挥官席位加入，双方人数必须相等。')
      : tr('点击编号换席。同队共享视野。已用的位置或颜色可交换。')
    element('seatHelp').hidden = active >= 6 && active === total
    button('addSeat').hidden =
      (!this.network && !this.bots.length) || active >= (entry ? seatLimit(entry) : total)
    const bad = entry?.problemSlot
    const positions = Array.from({ length: total }, (_, i) => String(i)).filter(
      (n) =>
        (count === total || Number(n) + 1 !== bad) && !fixed.some((s) => s.position === Number(n) + 1),
    )
    const free = colors
      .slice(1)
      .map((_, i) => String(i + 1))
      .filter((n) => !fixed.some((s) => s.color === Number(n)))
    const unique = (pool: string[], preferred?: string) => {
      const index = preferred ? pool.indexOf(preferred) : -1
      return index < 0 ? '?' : pool.splice(index, 1)[0]!
    }
    function field(cls: string, n: number, aria: string) {
      const select = document.createElement('select')
      select.className = cls
      select.setAttribute('aria-label', tr('玩家 {0} {1}', n + 1, aria))
      return select
    }
    for (let i = 0; i < count; i++) {
      const row = document.createElement('div')
      row.className = 'slotGrid'
      const rule = fixed[i] ?? {}
      const index = document.createElement('button')
      index.type = 'button'
      index.title = tr('加入此席')
      index.disabled = !!this.network || !!rule.bot
      index.className = 'number'
      index.textContent = String(i + 1)
      const controller = field('controller', i, tr('控制方式'))
      if (i === 0) controller.id = 'auto'
      const bots = this.bots.filter((bot) => allowedController(entry?.lobby, i + 1, bot.id))
      if (!rule.bot) controller.add(new Option(tr('玩家'), 'human'))
      controller.disabled = !!rule.bot
      for (const bot of bots) controller.add(new Option(caption(bot.label, bot.id), bot.id))
      controller.title = bots
        .map((bot) =>
          [caption(bot.label, bot.id), bot.hint && caption(bot.hint, bot.id)].filter(Boolean).join(' · '),
        )
        .join('\n')
      if (count > active) {
        const empty = new Option(tr('空席'), '')
        empty.disabled = true
        controller.add(empty)
      }
      const prior = before[i]
      controller.value =
        i === human
          ? 'human'
          : !taken.has(i)
            ? ''
            : (bots.find((bot) => bot.id === prior)?.id ?? bots[0]?.id ?? 'human')
      controller.dataset.before = controller.value
      const join = () => {
        if (controller.dataset.before === 'human' && controller.value === 'human') return
        const fields = controls('controller')
        const outgoing =
          fields.find((el) => el !== controller && el.value === 'human') ??
          (controller.dataset.before === ''
            ? fields.find((el) => el !== controller && !el.disabled && el.value)
            : undefined)
        if (outgoing) outgoing.value = outgoing.dataset.before = controller.dataset.before!
        controller.value = controller.dataset.before = 'human'
        this.refresh()
      }
      index.onclick = join
      controller.onchange = () => {
        if (controller.value === 'human') join()
        else if (controller.dataset.before === '') controller.value = ''
        controller.dataset.before = controller.value
        this.refresh()
      }
      const nation = document.createElement('div'),
        flag = document.createElement('img'),
        country = field('country', i, tr('国家'))
      nation.className = 'flagSelect'
      flag.alt = ''
      flag.onerror = () => {
        flag.hidden = true
      }
      nation.append(flag, country)
      for (const [id, label] of countryChoices(this.countries)) country.add(new Option(label, id))
      const first = initial?.[i] ?? prev.countries[i] ?? '?'
      country.value = Array.from(country.options).some((o) => o.value === first) ? first : '?'
      if (rule.country) {
        country.value = rule.country
        country.disabled = true
        if (!country.value) {
          button('begin').disabled = true
          element('error').textContent = tr('地图指定的国家不可用 · {0}', rule.country)
        }
      }
      const color = field('color', i, tr('颜色')),
        team = field('team', i, tr('队伍')),
        slot = field('slot', i, tr('位置'))
      for (const field of [team, slot, color]) field.add(new Option(tr('随机'), '?'))
      for (let j = 1; j < colors.length; j++) {
        const opt = new Option(colorNames[j], String(j))
        opt.style.color = colors[j]!
        color.add(opt)
      }
      color.value = rule.color ? String(rule.color) : unique(free, prev.colors[i])
      color.disabled = !!rule.color
      team.add(new Option(tr('无'), '0'))
      for (let n = 1; n <= teamLimit; n++) team.add(new Option(tr('{0} 队', n), String(n)))
      team.value = rule.team !== undefined ? String(rule.team) : (prev.teams[i] ?? '?')
      team.disabled = rule.team !== undefined
      for (let n = 0; n < total; n++) slot.add(new Option(String(n + 1), String(n)))
      slot.value = rule.position ? String(rule.position - 1) : unique(positions, prev.slots[i])
      slot.disabled = !!rule.position
      for (const field of [slot, color]) {
        field.dataset.before = field.value
        field.onchange = () => {
          const other = controls(field.className).find(
            (opt) => opt !== field && field.value !== '?' && opt.value === field.value,
          )
          if (other?.disabled) {
            field.value = field.dataset.before!
            return
          }
          if (other) {
            other.value = field.dataset.before!
            other.dataset.before = other.value
          }
          field.dataset.before = field.value
          this.refresh()
        }
      }
      country.onchange = () => this.refresh()
      team.onchange = () => {
        this.practiceHint()
      }
      row.append(index, controller, nation, color, team, slot)
      box.append(row)
    }
    this.refresh()
  }
  get countries() {
    return this.media.yr ? this.data.countries.yr : this.data.countries.ra2
  }
  private matchup() {
    const two = element('versus')
    const ids = values('country')
    two.replaceChildren()
    two.hidden = ids.length !== 2
    if (two.hidden) return
    function text(tag: string, value: string) {
      const node = document.createElement(tag)
      node.textContent = value
      return node
    }
    for (const [i, id] of ids.entries()) {
      if (i === 1) two.append(text('strong', 'VS'))
      const side = this.countries[id] ?? ''
      const image = 'badge-' + side
      const card = document.createElement('div')
      card.style.setProperty('--tint', colors[Number(values('color')[i])] ?? '#ccc')
      const badge = this.media.panels.has(image) ? image : id
      if (this.media.panels.has(badge)) {
        const img = document.createElement('img')
        img.alt = ''
        img.onerror = () => {
          img.hidden = true
        }
        img.src = this.media.url('panel', badge)
        card.append(img)
      }
      card.append(
        text('b', controls('country')[i]?.selectedOptions[0]?.text ?? countryName(id)),
        text('small', factionNames[side] ?? side),
      )
      two.append(card)
    }
  }
  private practiceHint() {
    const players = values('controller')
    const teams = values('team').filter((_, i) => players[i])
    const solo = teams.length === 1 || (teams[0] !== '0' && teams[0] !== '?' && new Set(teams).size === 1)
    element('lobbyTitle').textContent = this.network
      ? tr('创建房间')
      : solo
        ? tr('遭遇战 · 练习模式（无胜负）')
        : tr('遭遇战')
  }
  showPreset(entry?: Entry, country?: string) {
    const hints = entry?.lobby?.countryHints
    element('presetRules').textContent = entry?.lobby?.preset
      ? [
          tr('本图使用独立的经济和科技规则。'),
          hints && (hints[country ?? ''] ?? tr('选择国家可查看加成与特色兵种。')),
        ]
          .filter(Boolean)
          .join('\n')
      : ''
  }
  private refresh() {
    this.practiceHint()
    if (!this.network)
      this.showPreset(
        this.lookup.get(this.list.value),
        values('country')[values('controller').indexOf('human')],
      )
    for (const controller of controls('controller')) {
      controller.parentElement!.classList.toggle('vacant', !controller.value)
      for (const opt of controller.options)
        opt.disabled = !opt.value || (!controller.value && opt.value !== 'human')
    }
    for (const color of controls('color')) {
      const row = color.parentElement!,
        tone = colors[Number(color.value)] ?? '#ccc'
      row.querySelector<HTMLElement>('.number')!.style.color = tone
      color.style.borderLeftColor = tone
      const flag = row.querySelector('img')!,
        id = row.querySelector<HTMLSelectElement>('.country')!.value
      flag.hidden = !this.media.panels.has(id)
      const url = this.media.url('panel', id)
      if (!flag.hidden && flag.getAttribute('src') !== url) flag.src = url
    }
    this.matchup()
    this.preview.refresh()
  }
  open() {
    if (!this.dialog.open) this.dialog.showModal()
    const option = this.list.selectedOptions[0]
    if (option)
      this.list.scrollTop = Math.max(
        0,
        option.offsetTop - this.list.offsetTop - this.list.clientHeight / 2,
      )
    void this.preview.show(this.lookup.get(this.list.value), this.media.params)
  }
  get(): Setup | null {
    const entry = this.lookup.get(this.list.value)
    if (!entry || !this.plan.enabled.includes(roster.id) || (!this.network && button('begin').disabled))
      return null
    const mode = (select('mode').value || supported(entry, this.modes)[0]) as MatchMode
    if (!this.modes[mode]) return null
    const rows = values('controller')
    const ids = rows.flatMap((value, i) => (value || this.network ? [i + 1] : []))
    const players = ids.map((id) => rows[id - 1]!)
    const positions = values('slot'),
      tints = values('color'),
      alliances = values('team')
    let seats
    try {
      const countries = values('country')
      const choices = ids.map((id) => {
        const i = id - 1,
          country = countries[i]!
        return {
          country,
          position: positions[i] === '?' ? -1 : Number(positions[i]),
          color: tints[i] === '?' ? '?' : colors[Number(tints[i])]!,
          team: alliances[i] === '?' ? -1 : Number(alliances[i]),
        }
      })
      seats = this.network
        ? choices
        : resolveSeats(choices, entry, this.countries, input('seed').valueAsNumber, ids)
    } catch (error) {
      element('error').textContent = String(error)
      return null
    }
    const slots = seats.map((s) => s.position),
      teams = seats.map((s) => s.team),
      sides = seats.map((s) => s.country)
    const params = new URLSearchParams({
      mode,
      ...Object.fromEntries(
        ['solidBridges', 'noHuts', 'allyBase', 'multiEngineer', 'yardStart'].map((id) => [
          id,
          input(id).checked ? '1' : '0',
        ]),
      ),
      teams: teams.join(','),
      map: entry.hash,
      sides: sides.join(','),
      slots: slots.join(','),
      ...(!this.network
        ? {
            ...(ids.length !== rows.length ? { seatIds: ids.join(',') } : {}),
            computerPlayers: players
              .flatMap((controller, i) => (controller === 'human' ? [] : [i + 1]))
              .join(','),
          }
        : {}),
      yr: this.plan.enabled.includes(expansion.id) ? '1' : '0',
      rules: this.plan.enabled.includes(extended.id) ? '1' : '0',
      mods: this.media.ids.join(','),
      units: input('units').value,
      credits: input('money').value,
      tech: input('tech').value,
      crates: this.modes[mode]!.crateRate || input('crates').checked ? '1' : '0',
      fog: input('fogOfWar').checked ? '1' : '0',
      explored: input('explored').checked ? '1' : '0',
      redeploy: input('redeploy').checked ? '1' : '0',
      initialSpeed: select('initialSpeed').value,
      invincibleTech: input('invincibleTech').checked ? '1' : '0',
      alwaysRadar: input('alwaysRadar').checked ? '1' : '0',
      autoRepair: input('autoRepair').checked ? '1' : '0',
      short: input('short').checked ? '1' : '0',
      super: input('super').checked ? '1' : '0',
    })
    return {
      catalog: available(this.data, this.profile),
      plan: this.plan,
      media: this.media,
      params,
      entry,
      seed: input('seed').valueAsNumber,
      auto: !players.includes('human'),
      strategies: players.map((id) => (id === 'human' ? 'manual' : id)),
      colors: [colors[0]!, ...seats.map((s) => s.color)],
    }
  }
}
