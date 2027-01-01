import type { OnlineSeat } from '@ra2remake/client/index.js'
import { seatName, type RoomSeat } from '@ra2remake/client/index.js'
import { seatView, defeatViews } from '@ra2remake/view/apps/seat.js'
import { Selection } from '@ra2remake/view/apps/render/selection.js'
import type { LocalNames } from '@ra2remake/view/apps/bridge.js'
import { FieldSignals, scatterOrders } from './field-commands.js'
import { RadarAlerts } from './radar.js'
import { tr, caption, resolveText, localTable } from '@ra2remake/view/mods/language.js'
import { Drafts } from './plans.js'
import { Exhaust, trimEffects, type Effect } from './effect-history.js'
import { advanceIdleBuilding, updateMotion } from './motion.js'
import type { Motion } from './motion.js'
import { announce, signalSound, changedUnit, reply, globalSound } from './feedback.js'
import type { SoundSink } from './mixer.js'
import { check, integer, record } from '@ra2remake/engine/packages/contracts/data.js'
import type { Fields, Json } from '@ra2remake/engine/packages/contracts/data.js'
import type { Pack } from '@ra2remake/engine/packages/content/index.js'
import type { PlayerIntent } from '@ra2remake/engine/packages/contracts/protocol.js'
import type { Info, Row, Signal, Lane, Point, Rules } from '@ra2remake/engine/modules/tactics/api.js'
import type { Landscape, Entry } from '@ra2remake/view/apps/bridge.js'
import type { View } from '@ra2remake/engine/packages/output/index.js'
import { SeatMemory, SightChanges } from '@ra2remake/view/apps/render/sight.js'
import { localMatch } from '@ra2remake/engine/apps/local-match.js'
import type { LocalMatch, Options } from '@ra2remake/engine/apps/local-match.js'
import type { Briefing } from '@ra2remake/engine/apps/briefing.js'
import type { Textures } from './textures.js'
import {
  acceptsRally,
  building,
  queueLimit,
  unitLane,
  wreckBlasts,
} from '@ra2remake/engine/modules/tactics/api.js'

export type { Entry } from '@ra2remake/view/apps/bridge.js'
export interface GameData {
  modeLabel?: unknown
  unitNames?: Record<string, LocalNames & { source: string }> | undefined
  troops?: number
  actorAliases?: Record<string, string>
  packs: Pack[]
  id: string
  landscape: Landscape
  warnings: string[]
}
export type Tool =
  | 'select'
  | 'place'
  | 'sell'
  | 'repair'
  | 'advance'
  | 'force'
  | 'rally'
  | 'beacon'
  | 'special'
  | 'move'
  | 'harvest'
export const element = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T
export const button = (id: string) => element<HTMLButtonElement>(id)
export const input = (id: string) => element<HTMLInputElement>(id)
export const select = (id: string) => element<HTMLSelectElement>(id)
const characters = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const typing = new WeakMap<
  Element,
  { start: number; step: number; text: string; ends: number[]; count: number }
>()

// Leave the complete line in the DOM for assistive technology, deduplication
// and line wrapping. Reveal whole graphemes, including compound emoji.
export function typeMessages(at: number, sound: SoundSink) {
  let bleep = false
  for (const line of element('notifications').children) {
    const entry = typing.get(line)
    if (!entry) continue
    const count = Math.min(entry.ends.length, 1 + Math.floor((at - entry.start) / entry.step))
    if (count <= entry.count) continue
    const end = entry.ends[count - 1]!
    line.firstChild!.textContent = entry.text.slice(0, end)
    line.lastChild!.textContent = entry.text.slice(end)
    entry.count = count
    if (count === entry.ends.length) typing.delete(line)
    if (at - entry.start < count * entry.step && entry.text.slice(0, end).trimEnd().length === end)
      bleep = true
  }
  if (bleep) sound('textbleep', { bus: 'ui', cooldown: 38 })
}

export function say(text: string, alarm = false, chat = false) {
  const box = element('notifications')
  if (!chat && box.lastChild?.textContent === text) return
  const line = document.createElement('div')
  const ends = Array.from(characters.segment(text), ({ index, segment }) => index + segment.length)
  const step = Math.min(46, 3000 / Math.max(1, ends.length))
  const remaining = document.createElement('span')
  remaining.style.visibility = 'hidden'
  remaining.textContent = text
  line.setAttribute('aria-label', text)
  line.append(document.createTextNode(''), remaining)
  typing.set(line, { start: performance.now(), step, text, ends, count: 0 })
  if (alarm) line.className = 'alarm'
  if (chat) line.className = 'chat'
  box.append(line)
  while (box.childNodes.length > 5) box.firstChild?.remove()
  setTimeout(() => line.remove(), 9600 + ends.length * step)
}
export const errorNames: Record<string, string> = localTable(() => ({
  INVALID_PLAN: tr('规划指令格式或坐标无效'),
  PLAN_CONSUMED: tr('消耗自身后不能继续规划'),
  PLAN_PASSENGER: tr('进驻后只可再规划一步'),
  BAD_RALLY: tr('这里不能设置集结点'),
  INVALID_DISGUISE: tr('请选择可见的己方或敌方步兵'),
  INVALID_ACTOR: tr('无法指挥这个单位'),
  INVALID_TARGET: tr('目标不在视野内'),
  SITE_BLOCKED: tr('无法在此处建造或展开'),
  PHASING: tr('超时空传送冷却中'),
  INVALID_DESTINATION: tr('目标地形无法通行'),
  CANNOT_ENTER: tr('无法进入该目标'),
  CANNOT_SELL: tr('不可出售'),
  CANNOT_DEPLOY: tr('无法部署'),
  EXIT_BLOCKED: tr('出口受阻'),
  QUEUE_FULL: tr('生产队列已满'),
  NOT_READY: tr('尚未就绪'),
  DOMINATOR_BUSY: tr('心灵控制器效果正在发动'),
  STORM_BUSY: tr('闪电风暴进行中'),
  NO_WEAPON: tr('武器无法攻击该目标'),
  NO_AMMO: tr('弹药已耗尽，需要返回停机坪补给'),
  NO_PAD: tr('停机位已满'),
  BUILD_LIMIT: tr('已达建造上限'),
  NO_FACTORY: tr('缺少生产建筑'),
  LOW_POWER: tr('电力不足'),
  NO_RESOURCE: tr('这里没有矿石'),
  CANNOT_REPAIR: tr('无法维修这个目标'),
  EMPTY: tr('当前没有载荷'),
  TECH_LEVEL: tr('科技等级不足'),
  DEFEATED: tr('已被淘汰'),
}))
export const powers: Record<string, string> = localTable(() => ({
  airdrop: tr('空降增援'),
  strike: tr('核弹攻击'),
  shield: tr('铁幕装置'),
  force: tr('力场护盾'),
  storm: tr('闪电风暴'),
  control: tr('心灵控制'),
  mutate: tr('基因突变'),
  teleport: tr('超时空传送'),
  scan: tr('侦察'),
}))
export { countryName } from '@ra2remake/view/mods/labels.js'
// Playback rate affects the live match and the review equally. Rules and
// durations in saved commands remain expressed in simulation ticks.
export function playbackRate(tickRate: number, speed: number) {
  return tickRate * speed
}

export function clock(ticks: number, tickRate: number, countdown = false) {
  const n = (countdown ? Math.ceil : Math.floor)(ticks / tickRate)
  return String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0')
}
export class Client {
  playerName(player: number) {
    const seats = this.online?.start.room.seats ?? this.displaySeats
    return seats && seatName(seats, player)
  }
  private readonly displaySeats: RoomSeat[] | undefined
  readonly signals: FieldSignals
  readonly alerts = new RadarAlerts()
  scatter() {
    if (this.auto || this.match.ended) return
    const moves = scatterOrders(this)
    if (moves.size) reply(this, 'move', [...moves.keys()])
    for (const [u, p] of moves) this.send('order:move', { entity: u.id, ...p })
    this.cancel()
  }
  group(digit: string, write = false) {
    if (this.auto) return
    const key = this.player + ':' + digit
    if (write) {
      if (this.owned.length)
        this.groups.set(
          key,
          this.owned.map((u) => u.id),
        )
      return
    }
    const ids = this.groups.get(key)?.filter((id) => this.row(id)?.own)
    if (!ids?.length) return
    this.cancel()
    this.selected.clear()
    for (const id of ids) this.selected.add(id)
    reply(this, 'select')
  }

  private seat: ReturnType<typeof seatView>
  readonly match: LocalMatch
  readonly rules: Rules
  readonly labels: Fields
  readonly publicMap: Briefing
  readonly selected = new Selection((id) => {
    const row = this.row(id)
    return !!row && !this.tag(row.type, 'unselectable')
  })
  readonly drafts = new Drafts()
  private readonly memories = new Map<number, SeatMemory>()
  private memory!: SeatMemory
  get sight(): Readonly<SeatMemory> {
    return this.memory
  }
  get explored() {
    return this.memory.explored
  }
  get structures() {
    return this.memory.structures
  }
  get broken() {
    return this.memory.broken
  }
  get groups() {
    return this.memory.groups
  }
  get knownOre() {
    return this.memory.ore
  }
  readonly notices: Effect[] = []
  readonly exhaust = new Exhaust()
  readonly scars = new Map<number, Point & { at: number; image: string; scale: number }>()
  readonly firing = new Map<number, { tick: number; signal: Extract<Signal, { type: 'battle:trace' }> }>()
  private current = new Map<number, Row>()
  readonly motion = new Map<number, Motion>()
  private priorRows = new Map<number, Row>()
  get previous() {
    return this.priorRows
  }
  private stuck = false
  private readonly busy = new Set<number>()
  private readonly factories = new Set<Lane>()
  readonly launchers: Row[] = []
  readonly broadcasts: Row[] = []
  readonly multipleFactories = new Set<Lane>()
  readonly arrivals = new Map<number, number>()
  get contacts() {
    return this.memory.contacts
  }
  lastBattle: Point | undefined
  follow = false
  view: View<Row, Info>
  sees(key: number) {
    return this.memory.sees(key)
  }
  remembers(key: number) {
    return this.memory.remembers(key)
  }
  player = 1
  focus = 1
  readonly savedShroud?: boolean
  get spectating() {
    return !this.online && !this.match.replay && this.match.automated(this.localPlayer)
  }
  defeated = false
  private readonly localPlayer: number
  private defeatMode: 'all' | 'team' = 'team'
  get perspectives(): readonly number[] {
    if (this.online) return this.online.grant.choices
    if (this.spectating || this.match.replay) return [0, ...this.match.players]
    return this.defeated
      ? defeatViews(this.match.players, this.rules.map.match!.teams, this.localPlayer, this.defeatMode)
      : [this.localPlayer]
  }
  tool: Tool = 'select'
  blueprint: Point | undefined
  build = ''
  launcher = 0
  origin: Point | undefined
  originTick = 0
  tab = 0
  paused = false
  shroud = true
  healthBars = false
  classicCursor = true
  edgeScroll = false
  scrollSpeed = 100
  quiet = true
  warnings: string[] = []
  private unsubscribe = () => {}
  private previousLow = false
  lastFrame = 0
  sound: SoundSink = () => {}
  constructor(
    readonly entry: Entry,
    readonly data: GameData,
    readonly ground: Textures,
    readonly sprites: Textures,
    seed: number,
    auto: boolean,
    options: Options = {},
    readonly online?: OnlineSeat,
  ) {
    this.displaySeats = options.file?.competition?.seats
    sprites.alias(data.actorAliases ?? {})
    this.match = online?.match ?? localMatch(data.packs, data.id, seed, auto, options)
    this.localPlayer =
      this.match.players.find((id) => !this.match.automated(id)) ?? this.match.players[0]!
    this.player = online?.start.player ?? this.localPlayer
    this.rules = this.match.rules
    if (this.rules.map.match?.front) this.tab = 2
    this.signals = new FieldSignals(this)
    this.labels = this.match.labels
    this.publicMap = this.match.terrain
    const notes = this.match.initialNotes()
    this.defeatMode = record(notes)
      ? notes.defeatMode === 'all'
        ? 'all'
        : 'team'
      : select('defeatMode').value === 'all'
        ? 'all'
        : 'team'
    this.installMemories(notes)
    this.seat = seatView(this.match, this.player)
    this.view = this.seat.query()
    this.warnings = [...data.warnings, ...ground.warnings, ...sprites.warnings]
    if (this.match.presentationChanged) this.warnings.push('表现资源与记录版本有差异，已使用本地资源。')
    if (record(notes)) {
      if (typeof notes.shroud === 'boolean') this.savedShroud = notes.shroud
      const player = integer(notes.player, 'seat', 1, this.match.players.length)
      this.defeated =
        !online &&
        !this.spectating &&
        !this.match.replay &&
        !!this.match.observe(this.localPlayer).query().info.economy?.eliminated
      const saved = notes.overview === true ? 0 : player
      this.switchTo(this.perspectives.includes(saved) ? saved : this.perspectives[0]!)
      check(Array.isArray(notes.selected), 'INVALID_SELECTION')
      this.selected.clear()
      for (const id of notes.selected) if (typeof id === 'number' && this.row(id)) this.selected.add(id)
      this.tab = integer(notes.tab, 'tab', 0, 5)
      if (Array.isArray(notes.camera)) {
        const [x, y, z] = notes.camera
        this.camera = {
          x: integer(x, 'camera.x', -1e8, 1e8) / 100,
          y: integer(y, 'camera.y', -1e8, 1e8) / 100,
          zoom: integer(z, 'zoom', 500, 2500) / 1000,
        }
      }
    } else this.switchTo(online?.grant.focus ?? (this.spectating || this.match.replay ? 0 : this.player))
    if (online) {
      online.onView = () => {
        this.player = online.output.player
        this.memories.clear()
        this.installMemories(null)
        this.switchTo(online.grant.focus)
      }
      online.onFrame = () => {
        this.remember()
        this.update()
        this.lastFrame = performance.now()
      }
    }
    if (options.file) this.paused = true
  }
  readonly camera?: Point & { zoom: number }
  saveNotes(center?: Point, zoom = 1): Json {
    return {
      player: this.player,
      overview: this.focus === 0,
      shroud: this.shroud,
      defeatMode: this.defeatMode,
      selected: [...this.selected],
      tab: this.tab,
      camera: center
        ? [Math.round(center.x * 100), Math.round(center.y * 100), Math.round(zoom * 1000)]
        : null,
      seats: [...this.memories.values()].map((memory) => memory.save()),
    }
  }
  private installMemories(notes: Json) {
    const seats = record(notes) ? notes.seats : null
    check(
      notes === null || (Array.isArray(seats) && seats.length === this.match.players.length),
      'INVALID_OBSERVATION_NOTES',
    )
    const charts = new Map<number, SightChanges>()
    for (const [i, player] of this.match.players.entries()) {
      if (this.online && player !== this.player) continue
      const team = this.rules.map.match?.teams[player] ?? 0
      if (team && !charts.has(team)) charts.set(team, new SightChanges())
      const memory = new SeatMemory(this.rules, player, charts.get(team))
      if (Array.isArray(seats)) memory.restore(seats[i], this.time)
      memory.observe(this.match.observe(player).query())
      this.memories.set(player, memory)
    }
  }
  // Seeking uses the same filtered projections for exploration history but
  // never replays a burst of obsolete audio, effects or command notices.
  beginSeek(target: number, reset = false) {
    this.unsubscribe()
    this.paused = true
    const notes = this.match.rewind(target, !reset)
    if (notes !== undefined) this.installMemories(notes)
  }
  seekTick() {
    this.match.advance()
    this.remember()
  }
  finishSeek() {
    const ids = [...this.selected]
    this.switchTo(this.focus)
    this.selected.clear()
    for (const id of ids) if (this.row(id)) this.selected.add(id)
  }
  get colors() {
    return this.sprites.teams
  }
  get observer() {
    return (
      !!this.match.replay ||
      (this.online
        ? this.online.grant.readOnly
        : this.spectating || this.defeated || this.player !== this.localPlayer)
    )
  }
  get time() {
    return this.match.nextTick
  }
  get budget() {
    return this.view.info.economy!
  }
  get catalog() {
    return this.rules.strategy!.products
  }
  get home() {
    return this.rules.map.match!.starts[this.player - 1]!
  }
  get commandPost() {
    return this.view.rows.find(
      (r) =>
        r.own &&
        (this.tag(r.type, 'mcv') || this.tag(r.type, 'yard') || this.tag(r.type, 'command-post')),
    )
  }
  get choices() {
    return this.selected.resolve(this.view.rows, this.current).choices
  }
  get owned() {
    return this.selected.resolve(this.view.rows, this.current).owned
  }
  get auto() {
    return this.observer || this.match.automated(this.player)
  }
  tag(id: string, tag: string) {
    return this.rules.units[id]!.tags.includes(tag)
  }
  label(id: string) {
    const value = (this.labels[id] as Fields | undefined)?.label
    const names = this.data.unitNames?.[this.data.actorAliases?.[id] ?? id]
    if (names && names.source === value) return resolveText(names, id)
    if (value === undefined && id === 'terrain:tree') return tr('树木')
    return caption(value, id)
  }
  switchTo(focus: number) {
    if (!this.perspectives.includes(focus)) return
    if (this.online && this.online.grant.focus !== focus) {
      this.online.focus(focus)
      return
    }
    this.focus = focus
    const player = focus || this.match.players[0]!
    this.unsubscribe()
    this.drafts.finish()
    this.cancel()
    this.selected.clear()
    this.notices.length = 0
    this.exhaust.clear()
    this.scars.clear()
    this.firing.clear()
    this.motion.clear()
    this.previous.clear()
    this.current.clear()
    this.stuck = false
    this.arrivals.clear()
    this.player = player
    this.signals.selected = 0
    this.follow = false
    this.lastBattle = undefined
    this.alerts.clear()
    this.memory = focus === 0 ? new SeatMemory(this.rules, player) : this.memories.get(player)!
    const output = (this.seat = seatView(this.match, focus, this.observer))
    this.view = output.query()
    this.memory.observe(this.view)
    // Existing infantry are not fresh parachute drops. Construction
    // timing comes from each observation, independently of first sight.
    for (const row of this.view.rows) this.arrivals.set(row.id, -1000)
    this.previousLow = this.budget.low
    this.update(true)
    const lead = this.commandPost
    if (focus && lead) this.selected.add(lead.id)
    this.unsubscribe = output.subscribe(['events'], (message) => {
      if (message.kind !== 'events') return
      const dead = new Set<number>()
      for (const signal of message.events)
        if (signal.type === 'unit:destroyed' && signal.subject) dead.add(signal.subject.id)
      for (const signal of message.events) {
        if (signal.type === 'command:result' && signal.rejected && !this.auto)
          say(errorNames[signal.rejected] ?? tr('指令被拒绝 · {0}', signal.rejected), true)
        if ('x' in signal) this.recordEffect(signal, message.nextTick)
        signalSound(
          this,
          signal,
          signal.type === 'unit:damaged' && !!signal.subject && dead.has(signal.subject.id),
        )
        if (
          signal.type === 'weapon:impact' ||
          signal.type === 'unit:damaged' ||
          (signal.type === 'battle:notice' &&
            (signal.kind === 'ability:impact' || signal.kind === 'ability:activated'))
        )
          this.lastBattle = { x: signal.x, y: signal.y }
        if (signal.type === 'battle:notice') {
          if (!this.focus && (signal.kind.startsWith('production:') || signal.kind === 'plan:skipped'))
            continue
          switch (signal.kind) {
            case 'plan:skipped':
              say(tr('{0} · 规划中的一步已失效，已跳过', this.label(signal.unit)), true)
              break
            case 'production:lost':
              say(
                tr('前置条件已失效 · 生产取消{0}', signal.amount ? tr(' · 退还 {0}', signal.amount) : ''),
                true,
              )
              break
            case 'production:ready':
              if (building(this.catalog[signal.unit]!)) {
                say(tr('建造完成 · {0}', this.label(signal.unit)))
              }
              break
            case 'player:defeated':
              say(tr('玩家 {0} 已被击败', signal.owner), true)
              break
            case 'building:captured':
              say(
                this.focus === 0
                  ? tr('玩家 {0} {1}', signal.owner, tr('已占领 · ') + this.label(signal.unit))
                  : (signal.owner === this.player ? tr('已占领 · ') : tr('失去控制 · ')) +
                      this.label(signal.unit),
              )
              break
            case 'crate:collected': {
              const text: Record<string, string> = {
                armor: tr('装甲强化'),
                firepower: tr('火力强化'),
                speed: tr('速度提升'),
                heal: tr('全军修复'),
                money: tr('资金 +{0}', signal.amount),
                veteran: tr('晋升'),
                unit: tr('额外载具'),
                reveal: tr('临时侦察'),
                cloak: tr('隐形'),
                shroud: tr('黑幕'),
                shield: tr('防护'),
                storm: tr('雷击'),
                gas: tr('毒气'),
                ore: tr('矿石补给'),
                reinforce: tr('步兵增援'),
                squad: tr('步兵增援'),
                explosion: tr('爆炸'),
                strike: tr('核弹攻击'),
                napalm: tr('燃烧弹'),
              }
              // A vehicle reward becomes credits if there is no free exit.
              const reward = signal.amount > 0 ? 'money' : signal.unit
              const label = signal.rewardUnit ? this.label(signal.rewardUnit) : text[reward]
              const result = tr('补给箱 · {0}', label ?? tr('战场事件'))
              say(signal.owner === this.focus ? result : tr('玩家 {0} {1}', signal.owner, result))
              break
            }
            case 'bridge:repaired':
              say(tr('桥梁已修复'))
              break
            case 'ability:charging':
            case 'ability:ready':
              say(
                (signal.owner === this.focus ? tr('我方') : tr('玩家 {0} ', signal.owner)) +
                  powers[signal.unit] +
                  (signal.kind === 'ability:charging' ? tr(' 开始充能') : tr(' 已就绪')),
              )
              break
            case 'ability:launched':
              say(
                signal.unit === 'storm'
                  ? tr('闪电风暴接近中')
                  : tr('玩家 {0} 发动{1}', signal.owner, powers[signal.unit]),
                true,
              )
              break
            case 'ability:activated':
              if (signal.unit === 'storm') say(tr('闪电风暴已经来临'), true)
              break
          }
        }
      }
    })
  }
  advance() {
    if (this.online || this.match.ended) return
    this.match.advance()
    this.remember()
    if (
      !this.match.replay &&
      !this.spectating &&
      !this.defeated &&
      !this.match.ended &&
      this.match.observe(this.localPlayer).query().info.economy?.eliminated
    ) {
      // Changing seats clears the previous observer's effects. Retain
      // only the deaths and impacts just witnessed on the defeat tick.
      const last = this.notices.filter(
        ({ tick, signal }) =>
          tick === this.time && (signal.type === 'unit:destroyed' || signal.type === 'weapon:impact'),
      )
      this.defeated = true
      this.switchTo(this.perspectives[0]!)
      for (const { tick, signal } of last) this.recordEffect(signal, tick)
      say(tr('已战败，进入观战'))
      return
    }
    this.update()
  }
  private remember() {
    for (const [player, memory] of this.memories) {
      // Keep exact per-tick scouting even when the camera is elsewhere.
      // Control groups additionally need unit replacement notices.
      memory.observe(
        player === this.focus || memory.groups.size || this.online
          ? this.match.observe(player, player === this.focus && this.observer).query()
          : this.match.chart(player),
      )
    }
    if (this.focus === 0) this.memory.observe(this.match.overview().query())
    const film = this.match.replay
    if (film && (this.time - film.first) % 600 === 0 && !this.match.ended)
      this.match.bookmark(this.saveNotes())
  }
  row(id: number) {
    return this.current.get(id)
  }
  update(initial = false) {
    const prior = this.budget
    this.view = this.seat.query()
    if (this.build) {
      const d = this.catalog[this.build]!
      const job = this.budget.queues[d.group as Lane][0]
      if (job?.type !== this.build || job.offline || job.work < d.time * 1000) this.cancel()
    }
    // Both indices belong to the renderer. Published rows remain frozen.
    const spare = this.priorRows
    this.priorRows = this.current
    this.current = spare
    this.current.clear()
    if (this.focus && !initial && !this.quiet) {
      if (this.time === 1) announce(this, 'battlefieldcontrolonline')
      if (
        this.budget.available !== prior.available &&
        this.budget.available.some(
          (id) =>
            !prior.available.includes(id) &&
            prior.locked[id] !== 'BUILD_LIMIT' &&
            prior.locked[id] !== 'NO_PAD',
        )
      )
        announce(this, 'newconstructionoptions', 1, 4000)
      const stuck = Object.values(this.budget.queues).some(
        (q) =>
          q[0]?.stuck &&
          !q[0].offline &&
          !q[0].paused &&
          q[0].work < (this.catalog[q[0].type]?.time ?? 0) * 1000,
      )
      if (stuck && !this.stuck) announce(this, 'insufficientfunds', 2, 8000)
      this.stuck = stuck
    }
    const rows = this.view.rows
    this.busy.clear()
    this.multipleFactories.clear()
    this.factories.clear()
    this.launchers.length = this.broadcasts.length = 0
    const fresh = this.exhaust.advance(this.time)
    for (const r of rows) {
      this.current.set(r.id, r)
      if (fresh && r.combat?.missile) this.exhaust.emit(r, this.sprites)
      if (r.combat?.recharge) this.broadcasts.push(r)
      if (!r.own) continue
      const def = this.catalog[r.type]!
      if (def.special) this.launchers.push(r)
      const lane = def.producers.length && unitLane(def)
      if (lane) {
        if (this.factories.has(lane)) this.multipleFactories.add(lane)
        this.factories.add(lane)
      }
      const task = r.own.status?.mission
      if (task?.kind === 'rearm' && r.combat?.parked) this.busy.add(task.target)
    }
    for (const r of rows) {
      const replaced = r.own?.status?.replaces
      if (replaced && this.selected.delete(replaced)) this.selected.add(r.id)
      const prev = this.previous.get(r.id)
      const priorMotion = this.motion.get(r.id)
      if (!r.owner && !this.busy.has(r.id) && advanceIdleBuilding(this, r, prev, priorMotion)) continue
      const nextMotion = updateMotion(this, r, prev, priorMotion)
      if (nextMotion !== priorMotion) this.motion.set(r.id, nextMotion)
      if (!initial && !this.quiet) changedUnit(this, r, prev)
      if (!prev && !this.arrivals.has(r.id)) this.arrivals.set(r.id, r.own ? this.time : -1000)
      this.activity(r, nextMotion)
    }
    for (const id of this.selected) if (!this.current.has(id)) this.selected.delete(id)
    if (this.arrivals.size > this.current.size)
      for (const id of this.arrivals.keys())
        if (!this.current.has(id)) {
          this.arrivals.delete(id)
          this.motion.delete(id)
        }
    for (const [id, shot] of this.firing)
      if (
        !this.current.has(id) ||
        this.time - shot.tick >
          (this.sprites.trace(shot.signal.weapon)?.tilt
            ? Math.max(90, this.rules.weapons[shot.signal.weapon]?.rof ?? 0)
            : 90)
      )
        this.firing.delete(id)
    for (const [cell, spot] of this.scars) {
      if (this.time - spot.at <= 1350) break
      this.scars.delete(cell)
    }
    trimEffects(this.notices, this.time)
    if (this.focus && !this.previousLow && this.budget.low) {
      say(tr('电力不足'), true)
      announce(this, 'lowpower', 3, 5000)
    }
    this.previousLow = this.budget.low
  }
  // Live signals and the independent film renderer share this path.
  // Visibility has already been resolved by the observer.
  recordEffect(signal: Effect['signal'], tick: number) {
    this.notices.push({ tick, signal })
    if (signal.type === 'unit:damaged' && signal.underAttack && signal.subject) {
      const type = signal.subject.unit
      this.alerts.hit(signal, tick, building(this.catalog[type]!) || this.tag(type, 'miner'))
    }
    if (signal.type === 'battle:trace' && signal.actor) this.firing.set(signal.actor, { tick, signal })
    if (signal.type === 'weapon:impact' && !signal.air && signal.weapon) {
      const art = this.sprites.trace(signal.weapon)
      if (art?.crater || art?.scorch) this.markGround(signal, tick, art.crater ?? 0.8, art.impact)
    } else if (
      signal.type === 'battle:notice' &&
      signal.kind === 'ability:impact' &&
      signal.unit === 'storm'
    ) {
      this.markGround(signal, tick, 1.58)
    } else if (signal.type === 'unit:destroyed' && signal.subject && this.rules.strategy?.debris) {
      const u = signal.subject,
        d = this.rules.strategy.products[u.unit]
      if (
        !d ||
        d.group === 'infantry' ||
        u.airborne ||
        (signal.weapon && this.rules.strategy.weapons[signal.weapon]?.effect === 'erase')
      )
        return
      if (building(d) && !d.noRubbleArt && this.rules.units[u.unit]?.tags.includes('rubble')) return
      const images = d.explosions ?? this.sprites.actor(u.unit)?.explosions ?? []
      for (const blast of wreckBlasts(d.width, d.height, images, u.debrisSeed ?? u.id, building(d))) {
        const cell = {
          x: signal.x + Math.round((d.width - 1) / 2 + blast.x / 256),
          y: signal.y + Math.round((d.height - 1) / 2 + blast.y / 256),
        }
        this.markGround(cell, tick, 1, blast.image)
      }
    }
  }
  private markGround({ x, y }: Point, at: number, size: number, effect?: string) {
    const tile = this.rules.map.tiles[y]?.[x]
    if (!tile || !['g', 's', 'r', 'f'].includes(tile)) return
    const cell = x + y * this.rules.map.width
    const variant = (Math.imul(cell, 67) + at * 23) >>> 0
    let image = (tile === 'r' ? 'scorch:' : 'crater:') + (1 + (variant % 4))
    let scale = Math.max(size * (0.91 + (variant % 19) / 100), this.scars.get(cell)?.scale ?? 0)
    if (this.rules.strategy?.debris && effect) {
      const flags = this.sprites.animation('fx:' + effect)?.smudge
      if (!flags) return
      // 0x425066: when both flags are present, choose one, 50:50.
      const roll = Math.imul(variant ^ (variant >>> 11), 0x9e3779b1) >>> 0
      const burnt = flags.scorch && (!flags.crater || (roll & 1) === 0)
      const large =
        (flags.force || flags.large) && x + 1 < this.rules.map.width && y + 1 < this.rules.map.height
      const choices = burnt ? [1, 2, 3, 4, 5, 6, 9, 10] : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
      if (large) choices.push(...(burnt ? [7, 8, 11, 12] : [11, 12]))
      const id = flags.force ? 11 + (roll % 2) : choices[(roll >>> 1) % choices.length]!
      const name = 'ground:' + (burnt ? 'burnt' : 'crater') + String(id).padStart(2, '0')
      if (this.sprites.exists(name)) {
        image = name
        scale = 1
      }
    }
    this.scars.delete(cell)
    this.scars.set(cell, { x, y, image, at, scale })
    if (this.scars.size > 256) this.scars.delete(this.scars.keys().next().value!)
  }
  private activity(row: Row, motion: Motion) {
    const def = this.catalog[row.type]!
    if (!building(def)) return
    const work = !!row.own && def.producers.some((lane) => this.budget.queues[lane].length)
    // Public bay activity is visible even when the vehicle's private
    // mission is unavailable to a spectator or another house.
    const active = def.producers.includes('naval')
      ? !!row.combat?.gate || !!row.combat?.working
      : this.tag(row.type, 'depot')
        ? !!row.combat?.working
        : work || this.busy.has(row.id)
    if (active !== motion.active) {
      motion.activity = this.time
      motion.active = active
    }
  }
  send(type: string, payload: PlayerIntent['payload']) {
    if (this.observer || this.match.ended || this.budget.eliminated) return
    if (this.drafts.active && type.startsWith('order:')) {
      const error = this.drafts.queue(this, type, payload)
      if (error) say(error, true)
      return
    }
    if (!this.seat.send({ type, payload }))
      say(
        this.online
          ? tr('等待其他玩家')
          : this.observer
            ? tr('该位置仅供观察')
            : tr('仅供观察 · 无法下令'),
        true,
      )
  }
  cancel() {
    this.blueprint = undefined
    this.tool = 'select'
    this.build = ''
    this.launcher = 0
    this.origin = undefined
  }
  selectTool(mode: Tool) {
    if (this.auto || this.match.ended) return
    if (mode === 'rally' && !this.owned.some((r) => this.canRally(r))) return
    const enabled = this.tool !== mode
    this.cancel()
    if (enabled) this.tool = mode
  }
  product(type: string, alternate = false, count = 1) {
    if (this.auto || this.observer || this.match.ended || this.match.replay) return
    const d = this.catalog[type]!,
      lane = d.group as Lane,
      list = this.budget.queues[lane]
    const index = list.findIndex((j) => j.type === type),
      job = list[index]
    if (alternate) {
      if (!job) return
      if (count > 1 && !building(d)) {
        this.send('build:cancel', { lane, type, count })
        announce(this, 'canceled')
        this.cancel()
        return
      }
      const next = list.findLastIndex((j) => j.type === type)
      if (next > 0) this.send('build:cancel', { lane, index: next })
      else if (job.paused || job.work >= d.time * 1000) this.send('build:cancel', { lane, index })
      else this.send('build:pause', { lane, index })
      announce(this, next > 0 || job.paused || job.work >= d.time * 1000 ? 'canceled' : 'onhold')
      this.cancel()
      return
    }
    if (job?.offline) {
      say(tr('前置建筑暂时停用 · 等待恢复'), true)
      return
    }
    if (job?.paused && (count === 1 || building(d))) {
      this.send('build:resume', { lane, index })
      return
    }
    if (job && building(d)) {
      if (job.work >= d.time * 1000) {
        this.cancel()
        this.tool = 'place'
        this.build = type
      } else say(tr('建造中 · {0}', this.label(type)))
      return
    }
    if (this.budget.locked[type] === 'NO_PAD') {
      announce(this, 'unabletocomply', 2)
      say(tr('停机位已满 · {0}', this.label(type)), true)
      return
    }
    if (this.budget.locked[type] === 'BUILD_LIMIT') {
      announce(this, 'unabletocomply', 2)
      say(tr('已达建造上限 · {0}', this.label(type)), true)
      return
    }
    const room = queueLimit(lane) - list.length
    const limit =
      d.limit > 0
        ? d.limit -
          this.view.rows.filter((r) => r.own && r.type === type).length -
          list.filter((j) => j.type === type).length
        : count
    const pads = lane === 'aircraft' ? this.budget.pads - this.budget.aircraft - list.length : count
    const amount = Math.min(count, room, limit, pads)
    if (amount > 0) this.send('build:queue', amount > 1 ? { type, count: amount } : { type })
  }
  canRally(r: Row) {
    return acceptsRally(this.catalog[r.type]!, this.rules.units[r.type]!.tags)
  }
  canPack(r: Row) {
    return (
      (this.tag(r.type, 'yard') && this.rules.map.match!.redeploy !== false) ||
      !!(this.catalog[r.type]?.worker && building(this.catalog[r.type]!))
    )
  }
  // A mixed selection shares one desired state. One-shot abilities, transport
  // unloading and naming a primary factory do not toggle deployment.
  deployment(r: Row) {
    const d = this.catalog[r.type]!
    if (d.deploy) return this.drafts.deployed(r, building(d))
    if (d.alternate && this.rules.strategy!.weapons[d.alternate]?.effect === 'pulse') return
    if (d.alternate || this.tag(r.type, 'deployable'))
      return this.drafts.deployed(r, !!r.combat?.deployed)
    return undefined
  }
  command(type: string) {
    if (this.auto || this.match.ended) return
    const selected = this.owned
    const deploy = type === 'deploy' && selected.some((r) => this.deployment(r) === false)
    if (type === 'deploy' || type === 'return' || type === 'harvest') reply(this, type, selected)
    if (selected.length && (type === 'guard' || type === 'stop')) globalSound(this, type)
    for (const r of selected) {
      if (type === 'deploy' && r.combat?.passengers) {
        this.send('order:unload', { entity: r.id })
        continue
      }
      if (type === 'deploy') {
        const d = this.catalog[r.type]!
        if (this.tag(r.type, 'yard') && !this.canPack(r)) continue
        const state = this.deployment(r)
        if (state !== undefined) {
          if (state !== deploy) this.send('order:deploy', { entity: r.id, deployed: deploy })
          continue
        }
        if (!unitLane(d) && !d.alternate) continue
      }
      this.send('order:' + type, { entity: r.id })
    }
    this.cancel()
  }
  close() {
    this.drafts.finish()
    this.quiet = true
    this.unsubscribe()
    this.match.close()
  }
}
