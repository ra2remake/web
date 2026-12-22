import { actorsFor, weaponsFor } from '@ra2remake/view/apps/library.js'
import { tr, localTable } from '@ra2remake/view/mods/language.js'
import { building, CELL, firingCycle } from '@ra2remake/engine/modules/tactics/api.js'
import type { Client } from './client.js'
import { element, select, input } from './client.js'

const groups: Record<string, string> = localTable(() => ({
  infantry: tr('步兵'),
  vehicle: tr('载具'),
  naval: tr('舰船'),
  aircraft: tr('飞行器'),
  structure: tr('建筑'),
  defense: tr('防御设施'),
  civilian: tr('中立建筑'),
}))
const actions: Record<string, string> = localTable(() => ({
  idle: tr('待机'),
  walk: tr('移动'),
  crawl: tr('匍匐'),
  fireprone: tr('卧射'),
  panic: tr('惊慌'),
  bunker: tr('车辆入堡'),
  occupy: tr('驻军与撤离'),
  make: tr('建造'),
  work: tr('作业'),
  blackout: tr('断电与恢复'),
  unload: tr('卸矿'),
  carry: tr('背矿'),
  pack: tr('收起'),
  deploy: tr('部署'),
  ready: tr('就绪'),
  special: tr('发动'),
  attack: tr('攻击'),
  damage: tr('受伤'),
  death: tr('死亡'),
}))

export function actorList(g: Client, initial: string, onPick: (type: string) => void) {
  const group = select('rv-group'),
    find = input('rv-find'),
    list = element('rv-units')
  const order = Object.keys(groups)
  const { codes, groupOf } = actorsFor(g.rules, order, (id) => !!g.sprites.actor(id))
  if (!codes.length) throw Error(tr('没有可供试映的单位'))
  const choices = new Map<string, HTMLButtonElement>()
  group.add(new Option(tr('全部分类'), ''))
  for (const key of order) {
    const count = codes.filter((id) => groupOf(id) === key).length
    if (count) group.add(new Option(groups[key] + ' · ' + count, key))
  }
  let active: HTMLButtonElement | undefined
  const choose = (id: string) => {
    active?.setAttribute('aria-pressed', 'false')
    active = choices.get(id)!
    active.setAttribute('aria-pressed', 'true')
    onPick(id)
  }
  for (const id of codes) {
    const b = document.createElement('button')
    const name = document.createElement('span'),
      code = document.createElement('code')
    name.textContent = g.label(id)
    code.textContent = id.toUpperCase()
    name.append(code)
    b.dataset.type = id
    b.title = g.label(id) + ' · ' + code.textContent
    b.setAttribute('aria-pressed', 'false')
    const icon = g.sprites.icon(id)
    if (icon) b.append(icon)
    else {
      const preview = document.createElement('canvas')
      preview.width = 60
      preview.height = 48
      const ctx = preview.getContext('2d')!
      const key = 'actor:' + id
      for (const suffix of ['', ':dir20', ':ready:5', ':wall0']) {
        const sample = g.sprites.image(g.sprites.frame(key + suffix), 1)
        if (!sample) continue
        const scale = Math.min(1, 60 / sample.width, 48 / sample.height)
        const w = sample.width * scale,
          h = sample.height * scale
        ctx.drawImage(sample, (60 - w) / 2, (48 - h) / 2, w, h)
        break
      }
      b.append(preview)
    }
    b.append(name)
    b.onclick = () => choose(id)
    choices.set(id, b)
    list.append(b)
  }
  const filter = () => {
    const search = find.value.trim().toLowerCase()
    let found = 0
    for (const [id, b] of choices) {
      b.hidden = !!(group.value && group.value !== groupOf(id)) || !b.title.toLowerCase().includes(search)
      if (!b.hidden) found++
    }
    list.scrollTop = 0
    element('rv-count').textContent = found
      ? tr('显示 {0} / {1} 项', found, codes.length)
      : tr('无匹配项')
  }
  group.onchange = find.oninput = filter
  list.setAttribute('aria-label', tr('当前地图加载的单位列表'))
  find.onkeydown = (e) => {
    if (e.key === 'Enter') list.querySelector<HTMLButtonElement>('button:not([hidden])')?.click()
  }
  filter()
  choose(choices.has(initial) ? initial : choices.has('htnk') ? 'htnk' : codes[0]!)
  const start = choices.get(initial) ?? active!
  list.scrollTop = Math.max(0, start.offsetTop - list.offsetTop - list.clientHeight / 3)
}
export function actionList(
  g: Client,
  type: string,
  weapon: string,
  requested: string,
  choose: (id: string) => void,
) {
  const key = 'actor:' + type + ':',
    d = g.catalog[type]!,
    structure = building(d)
  const b = g.sprites
  const ids = ['idle']
  if (!structure) ids.push('walk')
  if (d.group === 'infantry' && !d.fearless) {
    if (d.fraidyCat && b.size(key + 'panic:0')) ids.push('panic')
    else if (d.crawls && b.actor(type)?.prone) {
      if (b.size(key + 'crawl:0')) ids.push('crawl')
      if (weapon && weapon !== d.alternate && b.size(key + 'fireprone:0')) ids.push('fireprone')
    }
  }
  if (b.size(key + 'make')) ids.push('make')
  if (
    (g.tag(type, 'miner') && !d.worker) ||
    (g.tag(type, 'bio') && d.extraPower) ||
    b.size(key + 'shovel:0') ||
    b.size(key + 'anim5') ||
    b.size(key + 'special') ||
    b.exists(key + 'open')
  )
    ids.push('work')
  if (structure && d.powered && b.actor(type)?.layerOrder?.length) ids.push('blackout')
  if (b.size(key + 'carry:0')) ids.push('carry')
  if (g.tag(type, 'miner') && b.exists(key + 'unload:dir0')) ids.push('unload')
  else if (d.deploy && g.catalog[d.deploy] && b.actor(d.deploy)) ids.push(structure ? 'pack' : 'deploy')
  else if (b.size(key + 'deploy:0') || b.exists(key + 'unload:dir0')) ids.push('deploy')
  if (b.size(key + 'charge')) ids.push('ready')
  if (g.tag(type, 'tankbunker')) ids.push('bunker')
  if (structure && b.exists(key + 'occupied')) ids.push('occupy')
  if (d.special) ids.push('special')
  if (weapon) ids.push('attack')
  ids.push('damage', 'death')
  const host = element('rv-actions')
  host.replaceChildren()
  for (const id of ids) {
    const btn = document.createElement('button')
    btn.textContent = id === 'death' && structure ? tr('摧毁') : actions[id]!
    btn.dataset.action = id
    btn.onclick = () => choose(id)
    host.append(btn)
  }
  choose(ids.includes(requested) ? requested : 'idle')
}

export function weaponList(g: Client, type: string, requested: string) {
  const weapons = g.rules.weapons,
    native = weaponsFor(g.rules, type)
  const target = select('rv-weapon')
  target.replaceChildren()
  const add = (label: string, ids: string[]) => {
    if (!ids.length) return
    const group = document.createElement('optgroup')
    group.label = label
    for (const id of ids) group.append(new Option(id.replace(/^gun:/, '').toUpperCase(), id))
    target.append(group)
  }
  add(tr('单位关联武器'), [...native])
  add(
    tr('其他武器 · 仅供试映'),
    Object.keys(weapons)
      .filter((key) => !native.has(key))
      .sort(),
  )
  target.disabled = !target.options.length
  if (Object.hasOwn(weapons, requested)) target.value = requested
  else if (!native.size && weapons['gun:120mm']) target.value = 'gun:120mm'
  return native
}

export function weaponStats(g: Client, type: string, id: string, linked: boolean) {
  const host = element('rv-values')
  host.replaceChildren()
  const gun = g.rules.weapons[id]
  element('rv-kind').textContent = !gun
    ? tr('无武器数据')
    : linked
      ? tr('单位关联武器')
      : tr('外部武器 · 仅供试映')
  const note = element('rv-weapon-note')
  note.textContent = ''
  if (!gun) return
  const cfg = g.rules.strategy!,
    meta = cfg.weapons[id]!,
    flight = g.catalog[type]?.strikeTeam
  const cells = (n: number) => Number((n / CELL).toFixed(2))
  const label =
    gun.mode === 'control'
      ? tr('控制数')
      : meta.effect === 'airstrike'
        ? tr('标记')
        : meta.effect === 'bomb'
          ? tr('安装')
          : meta.effect === 'drain'
            ? tr('吸取')
            : meta.effect === 'drone-repair'
              ? tr('修复')
              : tr('伤害')
  const damage =
    gun.mode === 'control' && gun.unlimited
      ? '∞'
      : ['airstrike', 'bomb', 'drain'].includes(meta.effect)
        ? '—'
        : (meta.ambient ?? gun.damage)
  const card = g.catalog[type]!
  const rate =
    linked &&
    card.fireRatePercent &&
    (g.rules.units[type]!.weapons.includes(id) ||
      card.antiAir.includes(id) ||
      card.eliteStages.includes(id) ||
      card.eliteAntiAir.includes(id) ||
      card.elite === id ||
      (card.secondary === id && !g.tag(type, 'prism')) ||
      card.eliteSecondary === id)
      ? card.fireRatePercent
      : undefined
  const launcher = linked && card.airWing && (!card.airWing.weapon || card.airWing.weapon === id)
  const cycle = firingCycle(
    gun.rof,
    g.rules.units[type]!.windup,
    meta,
    rate,
    card.fireCheckInterval,
  ).period
  const timed = linked && !launcher && meta.effect !== 'airstrike' && (rate || cfg.timing)
  const values: Record<string, string | number> = {
    [label]: damage,
    [timed ? tr('每轮帧数') : tr('间隔')]: timed ? cycle : gun.rof,
    [tr('射程')]: cells(gun.range),
    [tr('半径')]: cells(gun.radius),
  }
  const describe = (key: string) => {
    const child = g.rules.weapons[key]!
    return tr('{0} · 伤害 {1}', key.slice(4).toUpperCase(), child.damage)
  }
  if (meta.effect === 'airstrike' && flight) {
    values[tr('间隔')] = flight.recharge
    note.textContent = tr(
      '标记后呼叫 {0} 架飞机，精英 {1} 架。每架发射 {2} 枚 {3} / 枚',
      flight.planes,
      flight.elitePlanes,
      cfg.weapons[flight.weapon]!.burst,
      describe(flight.weapon),
    )
  } else if (meta.detonation)
    note.textContent = tr(
      '延时 {0} 帧引爆。{1} · 半径 {2} 格',
      cfg.bombDelay,
      describe(meta.detonation),
      cells(g.rules.weapons[meta.detonation]!.radius),
    )
  else if (meta.shrapnel)
    note.textContent = tr(
      '分裂为 {0} · 射程 {1} 格',
      describe(meta.shrapnel.weapon),
      cells(g.rules.weapons[meta.shrapnel.weapon]!.range),
    )
  else if (meta.ambient) note.textContent = tr('声波经过的格子每帧结算一次伤害，命中次数随距离变化。')
  else if (meta.effect === 'drain')
    note.textContent = tr('吸取矿厂资源时，每 {0} 帧转移 {1} 资金。', cfg.drainDelay, cfg.drainAmount)
  else if (meta.strafeSalvos) note.textContent = tr('每次出击投弹 {0} 次。', meta.strafeSalvos)
  else if (meta.burst > 1) note.textContent = tr('每轮 {0} 发，轮内间隔 {1} 帧。', meta.burst, meta.delay)
  if (rate) note.textContent += tr('射速为基础值的 {0}%，每轮包含开火准备和连发时间。', rate)
  host.title = tr('基础伤害，未计算护甲与等级。间隔按逻辑帧计，射程与范围半径按格计。')
  for (const [label, value] of Object.entries(values)) {
    const box = document.createElement('div')
    box.textContent = label
    const count = document.createElement('strong')
    count.textContent = String(value)
    box.append(count)
    host.append(box)
  }
}
