import { mapTitle, warningText } from './captions.js'
import { tr, language, localTable } from '@ra2remake/view/mods/language.js'
import { announce } from './feedback.js'
import { touchScreen } from './display.js'
import { DisplayValue, Sweeps, stagedCost, sweep } from './hud.js'
import { research, type Narrate } from './research.js'
import { Standings } from './standings.js'
import {
  lanes,
  productionBatchLimit,
  queueLimit,
  building,
  unitLane,
  startsVeteran,
} from '@ra2remake/engine/modules/tactics/api.js'
import type { Lane, Row } from '@ra2remake/engine/modules/tactics/api.js'
import { Client, button, clock, element, countryName, powers, select } from './client.js'
const groups: Lane[][] = [
  ['structure'],
  ['defense'],
  ['infantry'],
  ['vehicle', 'aircraft'],
  ['naval'],
  [],
]
const captions = localTable(() => [
  tr('建筑'),
  tr('防御'),
  tr('步兵'),
  tr('载具'),
  tr('海军'),
  tr('武器'),
])
function addVeil(item: HTMLElement) {
  const art = document.createElement('span')
  art.className = 'product-art'
  const icon = item.querySelector('canvas,.fakeIcon')
  if (icon) art.append(icon)
  const veil = document.createElement('span')
  veil.className = 'veil'
  item.append(veil)
  item.prepend(art)
}
const number = (value: number) => value.toLocaleString(language)
function make(text: string, click: () => void, parent: HTMLElement) {
  const button = document.createElement('button')
  button.textContent = text
  button.onclick = click
  parent.append(button)
  return button
}
function content(node: Element, text: string) {
  if (node.textContent !== text) node.textContent = text
}
function update(id: string, text: string) {
  content(element(id), text)
}
function attribute(node: Element, name: string, value: string) {
  if (node.getAttribute(name) !== value) node.setAttribute(name, value)
}
export class Panel {
  private readonly touch = touchScreen()
  private readonly standings = new Standings(element('standings'))
  leftShift = false
  leftCtrl = false
  private get batchSize() {
    return this.leftCtrl ? productionBatchLimit : this.leftShift ? 5 : 1
  }
  private readonly sweeps = new Sweeps()
  private funds?: DisplayValue
  private lastTick = -1
  private shown = -1
  private lastCashSound = -Infinity
  private menu = ''
  private lastView?: Client['view']
  private lastBudget?: Client['budget']
  private lastTools = ''
  private readonly idleIcons = new Map<string, string>()
  private publicState = ''
  private lastChoice = ''
  private previousRows: readonly Row[] = []
  private jobs = ''
  private tabs: HTMLButtonElement[] = []
  private icons = new Map<string, HTMLButtonElement>()
  private readonly refreshResearch: () => void
  constructor(
    readonly game: Client,
    narrate: Narrate,
  ) {
    this.refreshResearch = research(
      game,
      (id, lane) => {
        game.tab = groups.findIndex((group) => group.includes(lane))
        game.product(id)
        this.sync()
      },
      narrate,
    )
    this.localize()
    this.sync()
  }
  localize() {
    const game = this.game
    this.lastSeat = this.authority = this.menu = this.publicState = this.lastChoice = this.jobs = ''
    this.icons.clear()
    const tabs = element('tabs')
    tabs.replaceChildren()
    this.tabs = captions.map((text, n) =>
      make(
        text,
        () => {
          this.selectTab(n)
          this.sync()
        },
        tabs,
      ),
    )
    this.tabs.forEach((b, i) => {
      const note = document.createElement('kbd')
      note.textContent = 'QWERTY'[i]!
      b.title = captions[i] + ' · ' + note.textContent
      b.append(note)
    })
    this.views = ''
    update('mapTitle', mapTitle(game.entry))
    element('mapTitle').title = mapTitle(game.entry)
    const layers = game.data.packs
      .filter((p) => !p.viewOnly)
      .map((p) => p.id)
      .join(' → ')
    update(
      'note',
      layers +
        ' · ' +
        (game.warnings.length
          ? tr('导入记录 · {0}', game.warnings.slice(0, 8).map(warningText).join(' / '))
          : tr('本局来自本地资源包，地图与图像已载入。')),
    )
    element('superClocks').replaceChildren()
  }
  selectTab(n: number) {
    const g = this.game
    g.tab = n
    if (g.tool === 'place' || (g.tool === 'special' && n !== 5)) g.cancel()
    // Only a completed construction job can enter placement. Switching
    // tabs must never enqueue, resume or cancel anything.
    for (const lane of groups[n]!) {
      if (lane !== 'structure' && lane !== 'defense') continue
      const job = g.budget.queues[lane][0]
      if (job && !job.paused && !job.stuck && job.work >= g.catalog[job.type]!.time * 1000)
        g.product(job.type)
    }
  }
  private views = ''
  private lastSeat = ''
  private authority = ''
  animate(at: number, fraction = 0) {
    const g = this.game
    if (!g.focus) return
    const stopped = g.paused || g.match.ended
    if (stopped) fraction = 0
    const credits = g.budget.credits - (g.observer ? 0 : stagedCost(g.budget, fraction))
    if (this.funds) {
      this.funds.set(credits, at, stopped || g.observer)
      const value = Math.round(this.funds.at(at))
      if (value !== this.shown) {
        if (this.shown >= 0 && !stopped && at - this.lastCashSound >= 75) {
          g.sound(value > this.shown ? 'creditup' : 'creditdown', { bus: 'ui', cooldown: 65 })
          this.lastCashSound = at
        }
        this.shown = value
        update('credits', number(value))
      }
    }
    this.sweeps.draw(at, fraction)
  }
  sync() {
    const g = this.game,
      h = g.budget
    this.refreshResearch()
    const views = g.perspectives
    if (this.views !== views.join()) {
      this.views = views.join()
      select('seat').replaceChildren(
        ...views.map(
          (p) =>
            new Option(
              p === 0
                ? tr('全局视野')
                : tr(
                    '玩家 {0}{1} · {2}',
                    p,
                    g.rules.map.match!.teams[p] ? tr(' ({0}队)', g.rules.map.match!.teams[p]) : '',
                    g.online?.start.room.seats[p - 1]?.user ??
                      countryName(g.rules.map.match!.countries[p]!),
                  ),
              String(p),
            ),
        ),
      )
      for (const option of select('seat').options)
        option.style.color = option.value === '0' ? '' : g.colors[Number(option.value)]!
      select('seat').disabled = views.length === 1
      this.lastSeat = ''
    }
    const seat = String(g.focus)
    const reset =
      this.lastSeat !== seat || g.time < this.lastTick || g.time > this.lastTick + g.rules.tickRate
    // Selection and edge scrolling can refresh the panel several times
    // per published state. Cash and production sweeps animate separately.
    const fresh = reset || this.lastTick !== g.time || this.lastView !== g.view || this.lastBudget !== h
    this.lastView = g.view
    this.lastBudget = h
    if (reset) {
      this.funds = new DisplayValue(h.credits - (g.observer ? 0 : stagedCost(h, 0)), performance.now())
      this.shown = -1
      this.menu = ''
    }
    this.lastTick = g.time
    if (this.lastSeat !== seat) {
      this.lastSeat = seat
      const overview = g.focus === 0
      document.documentElement.style.setProperty('--accent', overview ? '#80cbde' : g.colors[g.player]!)
      select('seat').value = seat
      select('seat').style.color = g.focus ? g.colors[g.focus]! : ''
      update('side', overview ? tr('战局总览') : countryName(h.country))
      element('cash').hidden = overview
      element('standings').hidden = !overview
      element('standings').closest('aside')?.classList.toggle('overview', overview)
    }
    const authority = [g.observer, g.match.ended, g.auto].join('/')
    if (this.authority !== authority) {
      this.authority = authority
      for (const id of ['sell', 'repair']) button(id).disabled = g.auto || g.match.ended
      for (const id of ['commands', 'jobs'])
        element(id)?.toggleAttribute('inert', g.auto || g.match.ended)
    }
    if (this.shown < 0) this.animate(performance.now())
    if (fresh) {
      update('clock', clock(g.time, g.rules.tickRate))
      update('power', h.demand + ' / ' + h.supply)
      const max = Math.max(h.demand, h.supply, 100) * 1.17
      element('supply').style.width = (100 * h.supply) / max + '%'
      element('demand').style.left = (100 * h.demand) / max + '%'
      element('supply').closest('.energy')?.classList.toggle('low', h.low)
      update(
        'status',
        g.match.replay
          ? tr('录像视角')
          : g.observer
            ? tr('观战中')
            : h.eliminated
              ? tr('已淘汰')
              : h.low
                ? tr('电力不足')
                : tr('手动指挥'),
      )
      update(
        'harvest',
        h.passiveIncome
          ? tr('收入 {0}', number(h.harvested + h.passiveIncome))
          : tr('采集 {0}', number(h.harvested)),
      )
      update('kills', tr('击毁 {0}', h.killed))
      update(
        'radarText',
        h.storm === 'active' ? tr('闪电风暴干扰') : h.low ? tr('电力不足') : tr('雷达未连接'),
      )
      element('standby').hidden = h.radar && h.storm !== 'active'
    }
    for (const id of ['sell', 'repair']) button(id).classList.toggle('active', g.tool === id)
    update(
      'pause',
      g.match.ended ? (g.match.replay ? tr('重播') : tr('战报')) : g.paused ? tr('继续') : tr('暂停'),
    )
    button('pause').title = g.match.ended
      ? g.match.replay
        ? tr('从头播放，P')
        : tr('查看战斗报告，P')
      : tr('暂停或继续，P')
    element('paused').hidden = !!g.match.replay || !g.paused || g.match.ended
    for (const [key, enabled] of [
      ['follow', g.follow],
      ['pause', g.paused],
      ['sound', !g.quiet],
    ] as const)
      button(key).classList.toggle('active', enabled)
    update('sound', g.quiet ? tr('静音') : tr('音效'))
    this.squads()
    if (fresh) this.countdown()
    if (!g.focus) {
      if (fresh) this.standings.sync(g)
    } else {
      const tools = [g.tab, g.build, g.launcher, g.tool, this.touch.matches].join('|')
      if (fresh || tools !== this.lastTools) {
        this.lastTools = tools
        this.catalog()
      }
      if (fresh) this.progress()
    }
    this.selected()
  }
  private countdown() {
    const g = this.game
    const rows = g.broadcasts
    const face = rows.map((r) => {
      const { charge, paused } = r.combat!.recharge!,
        d = g.catalog[r.type]!
      const left = d.charge - charge
      const time = clock(left, g.rules.tickRate, true)
      const state = r.combat?.construction
        ? tr(r.combat.construction.reverse ? '出售中' : '施工中')
        : paused
          ? tr('暂停 {0}', time)
          : left
            ? time
            : tr('就绪')
      const who = !g.observer && r.owner === g.player ? tr('我方') : tr('{0}号', r.owner)
      return {
        text: who + ' · ' + powers[d.special] + '  ' + state,
        owner: r.owner,
        value: Math.floor((100 * charge) / Math.max(1, d.charge)),
        ready: left <= 0 && !paused,
      }
    })
    const front = g.rules.map.match?.front
    if (front && !g.match.ended) {
      const next = front.tiers.find((tier) => tier.at >= g.time)
      const delta = Math.max(0, g.time - front.firstWave)
      const wave = front.firstWave + Math.ceil(delta / front.period) * front.period
      const timer = (label: string, until: number) =>
        face.push({
          owner: g.player,
          text: label + '  ' + clock(Math.max(0, until - g.time), g.rules.tickRate, true),
          value: 0,
          ready: false,
        })
      timer(tr('下波援军'), wave)
      if (next && next.at > 0) timer(tr('科技解锁'), next.at)
    }
    for (const { owner, until } of g.budget.outages ?? [])
      face.push({
        owner,
        text: tr(
          '{0} · 停电 {1}',
          !g.observer && owner === g.player ? tr('我方') : tr('{0}号', owner),
          clock(until - g.time, g.rules.tickRate, true),
        ),
        value: 0,
        ready: false,
      })
    const key = face.map((r) => [r.text, r.owner, r.value].join('/')).join('|')
    if (key === this.publicState) return
    this.publicState = key
    const hud = element('superClocks')
    hud.replaceChildren(
      ...face.map((r) => {
        const node = document.createElement('div')
        node.textContent = r.text
        node.style.setProperty('--team', g.colors[r.owner]!)
        node.style.setProperty('--progress', r.value + '%')
        node.classList.toggle('ready', r.ready)
        return node
      }),
    )
  }
  private tooltip(id: string) {
    const g = this.game,
      d = g.catalog[id]!,
      u = g.rules.units[id]!
    const extra: string[] = []
    if (d.power) extra.push(tr('电力 {0}{1}', d.power > 0 ? '+' : '', d.power))
    if (startsVeteran(g.budget, d))
      extra.push(
        d.veteranCountries?.includes(g.budget.country)
          ? tr('★ 以老兵出厂')
          : tr('★ 渗透奖励 · 以老兵出厂'),
      )
    if (d.storage) extra.push(tr('载量 {0}', d.storage))
    if (d.special) extra.push(this.abilityName(id))
    if (u.weapons.length)
      extra.push(tr('射程 {0}', (g.rules.weapons[u.weapons[0]!]!.range / 25600).toFixed(1)))
    return [
      g.label(id) + '   $' + number(g.budget.prices[id] ?? u.cost),
      tr('耐久 {0}   生产 {1} 秒', u.hp, (d.time / g.rules.tickRate).toFixed(1)),
      extra.join('   '),
      g.budget.locked[id] === 'NO_PAD'
        ? tr('停机位已满')
        : g.budget.locked[id] === 'BUILD_LIMIT'
          ? tr('已达建造上限')
          : tr('左键生产或放置 · 右键暂停或取消'),
    ]
      .filter(Boolean)
      .join('\n')
  }
  private catalog() {
    const g = this.game,
      h = g.budget
    const list = groups[g.tab]!
    const sources = g.launchers
    const shields = sources.filter((r) => g.catalog[r.type]!.special === 'force')
    const shield =
      shields.find((r) => this.armable(r)) ??
      shields.find((r) => !r.combat?.disabled && !r.combat?.construction) ??
      shields[0]
    const launchers = sources.filter((r) => g.catalog[r.type]!.special !== 'force' || r === shield)
    if (g.tool === 'special' && !launchers.some((r) => r.id === g.launcher && this.armable(r))) g.cancel()
    const armed = launchers.some((r) => g.catalog[r.type]!.special !== 'force' && this.armable(r))
    this.tabs.forEach((b, n) => {
      b.classList.toggle('active', n === g.tab)
      b.classList.toggle(
        'ready',
        n === 5
          ? armed
          : groups[n]!.some((l) =>
              h.queues[l].some((j) => !j.stuck && j.work >= g.catalog[j.type]!.time * 1000),
            ),
      )
    })
    if (g.tab === 5) {
      this.weapons(launchers)
      return
    }
    const limited = Object.keys(h.locked).filter(
      (id) => h.locked[id] === 'BUILD_LIMIT' || h.locked[id] === 'NO_PAD',
    )
    const types = [
      ...new Set([...h.available, ...limited, ...list.flatMap((l) => h.queues[l].map((j) => j.type))]),
    ]
      .filter((id) => list.includes(g.catalog[id]!.group as Lane))
      .sort(
        (a, b) =>
          g.catalog[a]!.tech - g.catalog[b]!.tech ||
          g.rules.units[a]!.cost - g.rules.units[b]!.cost ||
          (a < b ? -1 : a > b ? 1 : 0),
      )
    const hasMcv = !types.length && g.view.rows.some((r) => r.own && g.tag(r.type, 'mcv'))
    const needsBarracks =
      !types.length && g.tab === 1 && g.view.rows.some((r) => r.own && g.tag(r.type, 'yard'))
    const key = [g.tab, needsBarracks, h.eliminated, ...h.spyTech, hasMcv, ...types].join('|')
    if (this.menu !== key) {
      this.menu = key
      this.icons.clear()
      this.idleIcons.clear()
      this.sweeps.clear()
      const grid = element('catalog')
      grid.replaceChildren()
      element('tip').hidden = true
      for (const type of types) {
        const item = make(
          '',
          () => {
            g.product(type, false, this.batchSize)
            this.sync()
          },
          grid,
        )
        item.dataset.type = type
        item.className = 'product'
        item.setAttribute('aria-label', g.label(type))
        item.oncontextmenu = (e) => {
          e.preventDefault()
          g.product(type, true, this.batchSize)
          this.sync()
        }
        item.onmousemove = (e) => {
          const tip = element('tip')
          tip.textContent = this.tooltip(type)
          tip.hidden = false
          tip.style.left = Math.max(8, grid.getBoundingClientRect().left - tip.offsetWidth - 15) + 'px'
          tip.style.top = Math.max(6, Math.min(innerHeight - tip.offsetHeight - 6, e.clientY - 25)) + 'px'
        }
        item.onmouseleave = () => (element('tip').hidden = true)
        const part = (cls: string, text = '') => {
          const node = document.createElement('span')
          node.className = cls
          node.textContent = text
          item.append(node)
        }
        const img = g.sprites.icon(type)
        if (img) {
          item.append(img)
          item.classList.add('cameo')
        } else part('fakeIcon', type.toUpperCase().slice(0, 7))
        part('title', g.label(type))
        addVeil(item)
        part('count')
        part('price', String(g.rules.units[type]!.cost))
        if (startsVeteran(h, g.catalog[type]!)) part('veteran', '★')
        this.icons.set(type, item)
      }
      if (!types.length) {
        const info = document.createElement('div')
        info.className = 'empty'
        info.textContent = h.eliminated
          ? tr('玩家已被淘汰')
          : g.rules.map.match?.front
            ? tr('请在步兵或载具页生产部队')
            : hasMcv
              ? this.touch.matches
                ? tr('选中基地车，点击部署')
                : tr('选择基地车，按 D 展开')
              : [
                  tr('需要建造厂'),
                  needsBarracks ? tr('需要兵营') : tr('需要建造厂'),
                  tr('需要兵营'),
                  tr('需要战车工厂或空指部'),
                  tr('需要船厂'),
                  tr('需要特殊武器建筑'),
                ][g.tab]!
        grid.append(info)
      }
    }
    for (const [id, item] of this.icons) {
      const d = g.catalog[id]!,
        list = h.queues[d.group as Lane],
        job = list.find((t) => t.type === id)
      const veteran = startsVeteran(h, d)
      const atLimit = h.locked[id] === 'BUILD_LIMIT' || h.locked[id] === 'NO_PAD'
      const blocked = building(d) && list.length > 0 && !job
      const full = !building(d) && (atLimit || list.length >= queueLimit(d.group as Lane))
      const price = String(job?.cost ?? h.prices[id] ?? g.rules.units[id]!.cost)
      // An inactive button has no advancing clock. Only touch the DOM
      // on a transition, including a filled queue or a new price bonus.
      if (!job) {
        const face = [price, veteran, blocked, full, h.locked[id], g.build === id].join('|')
        if (this.idleIcons.get(id) === face) continue
        this.idleIcons.set(id, face)
      } else this.idleIcons.delete(id)
      const label = g.label(id) + (veteran ? tr(' · 老兵') : '')
      item.classList.toggle('blocked', blocked)
      if (item.disabled !== blocked) item.disabled = blocked
      item.classList.toggle('limited', atLimit && !job && !blocked)
      item.toggleAttribute('data-queued', !!job)
      attribute(
        item,
        'aria-disabled',
        String(blocked || job?.offline || (!job?.paused && full) || (atLimit && !job)),
      )
      attribute(
        item,
        'aria-label',
        job?.paused
          ? tr('{0} · 暂停', label)
          : atLimit && !job
            ? label + (h.locked[id] === 'NO_PAD' ? tr(' · 停机位已满') : tr(' · 已达建造上限'))
            : label,
      )
      const priceTag = item.querySelector('.price')!
      if (priceTag.textContent !== price) priceTag.textContent = price
      const count = list.filter((t) => t.type === id).length,
        done = job ? job.work / (d.time * 1000) : 0
      const veil = item.querySelector<HTMLElement>('.veil')!
      if (job && list[0] === job) {
        const { base, rate } = sweep(h, d.group as Lane, d.time * 1000)
        this.sweeps.sample(veil, base, rate)
      } else this.sweeps.sample(veil, job ? done : 1)
      content(item.querySelector('.count')!, count > 0 ? String(count) : '')
      item.classList.toggle('on-hold', !!job?.paused)
      content(
        item.querySelector('.title')!,
        job?.paused
          ? tr('暂停')
          : job?.stuck
            ? tr('等待中')
            : done === 1
              ? tr('就绪')
              : language === 'en'
                ? g.label(id).replace(/^(Allied|Soviet) /, '')
                : g.label(id),
      )
      item.classList.toggle('ready', done === 1 && !job?.stuck)
      item.classList.toggle('active', g.build === id)
    }
  }
  private blockedWeapon(r: Row) {
    const g = this.game,
      kind = g.catalog[r.type]!.special
    if (kind === 'storm' && g.budget.storm) return tr('闪电风暴进行中')
    if (kind === 'control' && g.budget.dominatorUntil) return tr('心灵控制器效果正在发动')
    return ''
  }
  private abilityPaused(r: Row) {
    return (r.own?.status?.abilityPaused ?? r.combat?.disabled) || !!r.combat?.construction
  }
  private armable(r: Row) {
    return (
      !this.blockedWeapon(r) &&
      !this.abilityPaused(r) &&
      r.own!.status!.charge >= this.game.catalog[r.type]!.charge
    )
  }
  private abilityName(type: string) {
    const key = this.game.sprites.actor(type)?.abilityKey
    return key === 'spyplanespecial'
      ? tr('侦察机')
      : key === 'psychicrevealspecial'
        ? tr('心灵探测')
        : powers[this.game.catalog[type]!.special]!
  }
  private arm(id: number) {
    const g = this.game,
      actor = g.view.rows.find((r) => r.id === id && r.own)
    if (!actor || !this.armable(actor) || g.auto || g.observer || g.match.ended) return
    g.cancel()
    g.launcher = id
    g.tool = 'special'
    announce(g, 'selecttarget')
    this.sync()
  }
  private weapons(launchers: Row[]) {
    const g = this.game,
      grid = element('catalog')
    const key = ['weapons', g.player, ...launchers.map((r) => r.id)].join('|')
    if (this.menu !== key) {
      this.menu = key
      this.icons.clear()
      this.idleIcons.clear()
      this.sweeps.clear()
      grid.replaceChildren()
      element('tip').hidden = true
      if (!launchers.length) {
        const empty = document.createElement('div')
        empty.className = 'empty'
        empty.textContent = tr('建造或占领提供特殊武器的建筑后，可在这里选择目标')
        grid.append(empty)
      }
      for (const { id, type } of launchers) {
        const item = make('', () => this.arm(id), grid)
        item.dataset.ability = g.catalog[type]!.special
        item.dataset.launcher = String(id)
        item.className = 'product'
        const image = g.sprites.icon('ability:' + type) ?? g.sprites.icon(type)
        if (image) item.append(image)
        addVeil(item)
        for (const name of ['title', 'price']) {
          const label = document.createElement('span')
          label.className = name
          item.append(label)
        }
        item.querySelector('.title')!.textContent = this.abilityName(type)
        this.icons.set(String(id), item)
      }
    }
    for (const r of launchers) {
      const item = this.icons.get(String(r.id))!,
        d = g.catalog[r.type]!,
        ready = this.armable(r)
      const left = Math.max(0, d.charge - r.own!.status!.charge)
      const blocked = this.blockedWeapon(r)
      item.dataset.blocked = blocked
      const label =
        blocked && !left
          ? tr('暂停')
          : ready
            ? tr('就绪')
            : r.combat?.construction
              ? tr(r.combat.construction.reverse ? '出售中' : '施工中')
              : this.abilityPaused(r)
                ? tr('暂停')
                : clock(left, g.rules.tickRate, true)
      item.classList.toggle('ready', ready)
      item.classList.toggle('active', g.launcher === r.id)
      item.disabled = !ready
      const tip =
        this.abilityName(r.type) +
        ' · ' +
        g.label(r.type) +
        ' (' +
        r.x +
        ', ' +
        r.y +
        ') · ' +
        (blocked || label)
      if (item.title !== tip) {
        item.title = tip
        item.setAttribute('aria-label', tip)
      }
      const tag = item.querySelector('.price')!
      if (tag.textContent !== label) tag.textContent = label
      this.sweeps.sample(
        item.querySelector<HTMLElement>('.veil')!,
        left ? 1 - left / d.charge : 1,
        left && !this.abilityPaused(r) ? 1 / d.charge : 0,
      )
    }
  }
  private progress() {
    const g = this.game,
      h = g.budget,
      box = element('jobs')
    const entries: {
      key: string
      title: string
      label: string
      done: number
      on: () => void
      cancel?: () => void
    }[] = []
    for (const lane of lanes) {
      const j = h.queues[lane][0]
      if (!j) continue
      const d = g.catalog[j.type]!,
        done = sweep(h, lane, d.time * 1000).base
      entries.push({
        key: lane + j.type,
        title: g.label(j.type),
        label: j.paused
          ? tr('已暂停')
          : j.offline
            ? tr('等待恢复')
            : j.stuck
              ? done >= 1
                ? tr('等待出厂')
                : tr('等待资金')
              : done < 1
                ? Math.floor(100 * done) + '%'
                : tr('就绪'),
        done,
        on: () => {
          if (j.paused || (done >= 1 && building(d))) g.product(j.type)
          else g.tab = groups.findIndex((l) => l.includes(lane))
        },
        cancel: () => g.product(j.type, true, this.batchSize),
      })
    }
    const key = entries.map((e) => e.key + e.label).join('|')
    if (key === this.jobs) return
    this.jobs = key
    box.replaceChildren()
    for (const e of entries) {
      const item = make(e.title, e.on, box)
      item.className = 'job'
      item.classList.toggle('ready', e.done >= 1)
      const i = document.createElement('i')
      i.style.width = 100 * e.done + '%'
      const label = document.createElement('span')
      label.textContent = e.label
      item.append(i, label)
      item.oncontextmenu = (event) => {
        event.preventDefault()
        e.cancel?.()
      }
    }
  }
  private squadKey = ''
  private squads() {
    const g = this.game,
      host = element('squads')
    const squads = [] as { key: string; title: string; count: number; active: boolean }[]
    if (!g.auto)
      for (const digit of '1234567890') {
        const ids = g.groups.get(g.player + ':' + digit)
        if (!ids) continue
        const visible = ids.filter((id) => g.row(id)?.own)
        if (!visible.length) continue
        const first = g.row(visible[0]!)!
        squads.push({
          key: digit,
          title: g.label(first.type),
          count: visible.length,
          active: g.selected.size === visible.length && visible.every((id) => g.selected.has(id)),
        })
      }
    const key = JSON.stringify(squads)
    if (this.squadKey === key) return
    this.squadKey = key
    host.replaceChildren()
    for (const s of squads) {
      const b = make(
        '',
        () => {
          g.group(s.key)
          this.sync()
        },
        host,
      )
      const n = document.createElement('b'),
        label = document.createElement('span')
      n.textContent = s.key
      label.textContent = s.title
      b.append(n, label, ' ×' + s.count)
      b.classList.toggle('active', s.active)
    }
  }
  private selected() {
    const g = this.game,
      rows = g.choices,
      r = rows[0]
    const hint: Partial<Record<typeof g.tool, string>> = {
      repair: tr('点击己方建筑维修'),
      sell: tr('点击己方建筑出售'),
      place: tr('选择建造位置'),
      advance: tr('选择攻击移动终点'),
      force: tr('强制攻击'),
      rally: tr('指定集结点'),
      move: tr('指定移动位置'),
      beacon: tr('点击地图放置信标'),
      harvest: tr('选择矿区'),
      special: g.origin ? tr('指定传送目的地') : tr('选择技能目标'),
    }
    update(
      'unitTitle',
      g.tool === 'place'
        ? g.label(g.build)
        : !r
          ? tr('等待命令')
          : rows.length > 1
            ? tr('选中 {0} 个单位', rows.length)
            : g.observer && r.owner
              ? tr('{0}号', r.owner) + ' · ' + g.label(r.type)
              : g.label(r.type),
    )
    update(
      'condition',
      g.auto && rows.length !== 1
        ? tr('仅供观察 · 无法下令')
        : (hint[g.tool] ??
            (!r
              ? this.touch.matches
                ? tr('观察可拖动画面，指令可框选单位')
                : tr('左键选择或下令 · 右键取消')
              : rows.length > 1
                ? tr('已编入临时小队')
                : this.health(r))),
    )
    const pilots = rows.length === 1 && r?.own?.status?.aircraftXP
    const wing = r && g.catalog[r.type]!.airWing
    element('condition').title =
      pilots && wing
        ? pilots
            .map((xp, i) =>
              tr(
                '舰载机 {0} · 经验 {1}/{2}',
                i + 1,
                xp,
                2 * g.rules.units[wing.type]!.cost * g.rules.strategy!.veteranRatio,
              ),
            )
            .join('\n')
        : ''
    const sig = [g.tool, g.player, g.auto, language].join('|')
    if (
      sig === this.lastChoice &&
      this.previousRows.length === rows.length &&
      rows.every((row, i) => {
        const prev = this.previousRows[i]!
        return (
          row === prev ||
          (prev.id === row.id &&
            prev.type === row.type &&
            !!prev.own === !!row.own &&
            prev.combat?.passengers === row.combat?.passengers &&
            prev.own?.status?.primary === row.own?.status?.primary &&
            prev.combat?.deployed === row.combat?.deployed)
        )
      })
    )
      return
    this.previousRows = rows
    this.lastChoice = sig
    const portrait = element('portrait'),
      actions = element('commands')
    portrait.replaceChildren()
    actions.replaceChildren()
    const img = r ? g.sprites.icon(r.type) : undefined
    if (img) portrait.append(img)
    else {
      const mark = document.createElement('span')
      mark.textContent = r ? String(rows.length) : '＋'
      portrait.append(mark)
    }
    function action(text: string, key: string, exec: () => void, active = false) {
      const control = make(text, exec, actions),
        note = document.createElement('kbd')
      note.textContent = key
      if (['G', 'A', 'S', 'X', 'Esc'].includes(key)) control.classList.add('hasShortcut')
      control.append(note)
      control.classList.toggle('active', active)
    }
    if (g.tool !== 'select') action(tr('取消'), 'Esc', () => g.cancel())
    else if (r?.own && !g.auto) {
      const d = g.catalog[r.type]!,
        mobile = g.owned.some((u) => !building(g.catalog[u.type]!))
      const toggles = g.owned.filter(
        (u) => g.deployment(u) !== undefined && (!g.tag(u.type, 'yard') || g.canPack(u)),
      )
      if (unitLane(d)) {
        if (!r.own.status?.primary) action(tr('设为主要'), 'D', () => g.command('deploy'))
      } else if (
        r.combat?.passengers ||
        toggles.length ||
        g.owned.some((u) => g.catalog[u.type]!.alternate)
      )
        action(
          r.combat?.passengers
            ? tr('卸载')
            : toggles.length && toggles.every((u) => g.deployment(u))
              ? tr('收起')
              : tr('部署'),
          'D',
          () => g.command('deploy'),
        )
      if (g.canPack(r)) action(tr('移动'), '', () => g.selectTool('move'))
      if (mobile) {
        action(tr('警戒'), 'G', () => g.command('guard'))
        action(tr('移动'), '', () => g.selectTool('move'))
        action(tr('进攻'), 'A', () => g.selectTool('advance'))
        action(tr('停止'), 'S', () => g.command('stop'))
      }
      if (mobile) action(tr('散开'), 'X', () => g.scatter())
      if (g.canRally(r)) action(tr('集结'), 'I', () => g.selectTool('rally'))
      if (d.worker || (g.tag(r.type, 'miner') && !g.tag(r.type, 'worker') && mobile)) {
        action(tr('采矿'), 'N', () => g.command('harvest'))
        action(tr('回仓'), 'U', () => g.command('return'))
      }
    }
    actions.hidden = !actions.childNodes.length
  }
  private health(r: Row) {
    const d = this.game.catalog[r.type]!,
      s = r.own?.status,
      load = s ?? r.combat?.inspection
    let detail = r.hp + ' / ' + r.maxHp
    if (load) {
      if (d.storage && this.game.tag(r.type, 'miner'))
        detail += tr('  ·  矿 {0}/{1}', load.cargo, d.storage)
      else if (d.airWing) detail += tr('  ·  舰载机就绪 {0}/{1}', load.aircraftReady ?? 0, d.airWing.size)
      else if (d.ammo) detail += tr('  ·  弹药 {0}', load.ammo)
      else if (d.occupants)
        detail += tr('  ·  搭载 {0}', (load.used ?? r.combat!.passengers) + '/' + d.occupants)
    }
    if (d.power && (s || this.game.observer) && !d.occupants) detail += tr('  ·  电力 {0}', d.power)
    if (s) {
      if (s.awaitingFunds) detail += tr('  等待维修资金')
      else if (s.repairing) detail += tr('  维修中')
      else if (s.repairSuppressed) detail += tr('  已停修')
      else if (r.combat?.construction?.reverse) detail += tr('  出售中 +{0}', s.saleValue ?? 0)
      else if (r.combat?.construction) detail += tr('  施工中')
      else if (s.mission?.kind === 'escort') detail += tr('  跟随中')
    }
    if (!s && r.combat?.repairing) detail += tr('  维修中')
    if (s?.primary) detail += tr('  主要')
    if (load?.disguise) {
      const disguise = this.game.label(load.disguise.type)
      detail += tr(
        '  伪装为 {0}',
        this.game.observer ? tr('{0}号', load.disguise.owner) + ' · ' + disguise : disguise,
      )
    }
    if (r.combat?.camouflaged) detail += tr('  伪装中')
    return detail
  }
}
