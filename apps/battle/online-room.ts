import { describe } from '@ra2remake/engine/apps/local-match.js'
import { mechanics } from '@ra2remake/mechanics/mods/editions.js'
import { activeBots } from '@ra2remake/mechanics/apps/bot-catalog.js'
import {
  seatName,
  spectatorLimit,
  type Room,
  type RoomSeat,
  type CreateRoom,
  type Policies,
} from '@ra2remake/client/index.js'
import { caption, tr } from '@ra2remake/view/mods/language.js'
import type { BattleCatalog } from '@ra2remake/view/apps/bridge.js'
import type { OnlineLobby } from '@ra2remake/view/apps/online.js'
import { colors } from './textures.js'
import {
  allowedController,
  balanced,
  lockedSeat,
  seatLimit,
  teamLimit,
} from '@ra2remake/engine/apps/lobby.js'
import { countryChoices, colorNames, type Lobby } from './lobby.js'
import { button, element, input, select } from './client.js'

function field(
  name: string,
  label: string,
  options: [string, string][],
  value: string,
  edit: boolean,
  changed: (v: string) => void,
) {
  const node = document.createElement('select')
  node.className = name
  node.ariaLabel = label
  for (const [id, title] of options) node.add(new Option(title, id))
  node.value = value
  node.disabled = !edit
  node.onchange = () => changed(node.value)
  return node
}
const rules = () => document.querySelector<HTMLElement>('.setupGrid .rules, #roomRules .rules')!
const picker = () => document.querySelector<HTMLElement>('.mapSelect')!

// Share the same map picker, rule fields and translations with local play.
// Only the authoritative room snapshot supplies seat identities and permissions.
export class RoomPanel {
  private returnControls: (() => void) | undefined
  private last = ''
  private pending = false
  constructor(
    private lobby: Lobby,
    private session: OnlineLobby,
    private data: BattleCatalog,
  ) {
    button('netReady').onclick = () => session.prepare(!session.own?.ready)
    button('netConfirm').onclick = () => session.confirm(true)
    button('netCancel').onclick = () => session.confirm(false)
    button('watchSeat').onclick = () => session.connection.send({ type: 'watch', room: session.room!.id })
    const send = () => this.update()
    element('roomEdition').addEventListener('change', () => this.update(true))
    for (const id of ['roomRules', 'netPolicies']) element(id).addEventListener('change', send)
    element('roomMap').addEventListener('change', (e) => {
      if (e.target === select('list') || e.target === select('mode')) this.update(true)
    })
  }
  private settings(name: string, currentMap?: string): CreateRoom | undefined {
    const setup = this.lobby.networkSetup(currentMap)
    if (!setup) return
    const { entry, plan, params, colors, seed } = setup
    const launch = describe(entry, plan.enabled, params, colors)
    const policies: Policies = {
      spectators: select('spectators').value as Policies['spectators'],
      defeated: select('defeatMode').value as Policies['defeated'],
      publicReplay: input('publicReplay').checked,
    }
    const slots = Array.from(
      { length: seatLimit(entry) },
      (_, i) => entry.lobby?.seats?.[i]?.bot ?? 'open',
    )
    return {
      name,
      enabled: launch.enabled,
      map: entry.hash,
      seed,
      colors,
      seat: slots.indexOf('open') + 1,
      slots,
      settings: { [mechanics.id]: launch.options },
      policies,
    }
  }
  create(name: string) {
    this.lobby.beginNetwork(this.session.shared)
    input('publicReplay').checked = false
    select('spectators').value = 'follow'
    const setup = this.settings(name)
    if (!setup) {
      this.close()
      element('netStatus').textContent = tr('与服务器没有共同的 MOD 地图')
      return
    }
    this.session.create(setup)
  }
  private mount() {
    this.lobby.beginNetwork(this.session.shared)
    const restore: (() => void)[] = []
    for (const [target, node] of [
      ['roomRules', rules()],
      ['roomMap', picker()],
      ['roomEdition', select('edition').parentElement!],
    ] as const) {
      const marker = document.createComment(target)
      node.replaceWith(marker)
      element(target).append(node)
      restore.push(() => marker.replaceWith(node))
    }
    this.returnControls = () => restore.forEach((f) => f())
  }
  close() {
    element('roomSeats').replaceChildren()
    this.last = ''
    this.pending = false
    this.lock(false)
    this.returnControls?.()
    this.returnControls = undefined
    this.lobby.endNetwork()
  }
  private update(changingMap = false) {
    const { room, own, host } = this.session
    if (!host || !room || room.phase !== 'lobby' || own?.ready || this.pending) return
    for (const node of rules().querySelectorAll('input')) if (!node.reportValidity()) return
    const setup = this.settings(room.name, changingMap ? undefined : room.launch.map.hash)
    if (!setup) {
      this.refresh()
      return
    }
    this.pending = true
    button('netReady').disabled = button('netStart').disabled = true
    this.session.configure(setup)
  }
  refresh() {
    this.last = ''
    if (this.session.room) this.render(this.session.room)
    else this.close()
  }
  private lock(locked: boolean) {
    for (const id of ['roomMap', 'roomEdition', 'roomRules', 'netPolicies']) {
      element(id).toggleAttribute('inert', locked)
      element(id).classList.toggle('locked', locked)
    }
  }
  render(room: Room) {
    if (!this.returnControls) this.mount()
    const { session } = this
    const { own, host } = session
    const key = room.id + '/' + room.revision
    if (this.last !== key || this.pending) {
      this.lobby.roomSettings(room)
      this.last = key
      this.pending = false
    }
    this.lobby.showPreset(session.maps.get(room.launch.map.hash), own?.country)
    const confirming = room.phase === 'confirming'
    const lobby = room.phase === 'lobby'
    const editable = lobby && room.restored === undefined && !own?.ready
    const manage = host && editable
    this.lock(!manage)
    select('spectators').value = room.policies.spectators
    input('publicReplay').checked = room.policies.publicReplay
    const people = room.seats.filter((s) => s.user)
    const seats = element('roomSeats')
    const bots = activeBots(
      this.data.bots ?? [],
      room.launch.enabled,
      session.maps.get(room.launch.map.hash)?.controllers,
      session.maps.get(room.launch.map.hash)?.lobby?.disableBots,
    )
    const labels = new Map(
      room.bots.map((id) => [id, caption(bots.find((b) => b.id === id)?.label ?? id, id)]),
    )
    const owner = session.welcome?.extensions?.provider
    const refresh = button('refreshBots')
    refresh.hidden =
      !manage ||
      !owner ||
      !room.launch.enabled.includes(owner) ||
      !!session.maps.get(room.launch.map.hash)?.lobby?.disableBots
    refresh.onclick = () => session.refreshBots()
    for (const bot of session.directory) labels.set(bot.controllerId, bot.label)
    seats.replaceChildren(...room.seats.map((s) => this.seat(s, room, labels, manage, editable)))
    element('watchCount').textContent =
      room.policies.spectators === 'off'
        ? tr('禁用观战')
        : tr('观战席 {0}/{1}', room.audience.length, spectatorLimit)
    element('watchers').textContent = room.audience.map((a) => a.user).join(' · ')
    button('watchSeat').hidden =
      !own || room.policies.spectators === 'off' || room.restored !== undefined || !lobby
    button('watchSeat').disabled = !editable || room.audience.length >= spectatorLimit
    button('netReady').hidden = !own || !lobby
    button('netReady').disabled = false
    button('netReady').textContent = own?.ready ? tr('取消准备') : tr('准备就绪')
    button('netStart').hidden = !host || !lobby
    button('netStart').disabled = !session.canStart
    button('netCancel').hidden = button('netConfirm').hidden = !confirming || !own
    button('netConfirm').disabled = !!own?.confirmed
    button('netConfirm').textContent = own?.confirmed ? tr('已确认') : tr('确认规则')
    element('phaseHint').textContent = confirming
      ? tr('请核对规则 · 已确认 {0}/{1}', people.filter((s) => s.confirmed).length, people.length)
      : tr('已准备 {0}/{1}', people.filter((s) => s.ready).length, people.length) +
        (room.seats.filter((s) => s.user || s.bot).length < this.session.minimumPlayers
          ? ' · ' + tr('至少需要 {0} 个参战席位', this.session.minimumPlayers)
          : '')
    if (room.saveDisabled === 'BOT_SAVE_UNSUPPORTED')
      element('phaseHint').textContent += ' · ' + tr('比赛 Bot 不支持存档')
    element('netRoom').classList.toggle('confirming', confirming)
    if (
      !balanced(
        session.maps.get(room.launch.map.hash)?.lobby,
        room.seats.filter((s) => s.user || s.bot).map((s) => s.player),
      )
    )
      element('phaseHint').textContent += ' · ' + tr('双方参战席位数必须相等')
  }
  private seat(s: RoomSeat, room: Room, bots: Map<string, string>, manage: boolean, editable: boolean) {
    const row = document.createElement('div')
    const { session } = this
    const send = session.connection.send.bind(session.connection)
    const lobby = session.maps.get(room.launch.map.hash)?.lobby
    const rule = lobby?.seats?.[s.player - 1]
    const lock = lockedSeat(rule)
    const mine = s.user === session.user
    const vacant = !s.user && !s.bot && !s.closed
    row.className = 'netSeat' + (mine ? ' mine' : '')
    row.style.borderLeftColor = s.color
    const index = document.createElement(vacant && editable ? 'button' : 'b')
    if (vacant && editable) {
      index.title = tr('换到此席')
      index.onclick = () => send({ type: 'seat', seat: s.player })
    }
    index.textContent = String(s.player)
    index.style.color = s.color
    const controller: [string, string][] = []
    if (s.user)
      controller.push(['user', seatName(room.seats, s.player)! + (s.user === room.host ? ' ★' : '')])
    else if (!rule?.bot) controller.push(['open', tr('开放玩家')])
    if (!rule?.bot) controller.push(['closed', tr('关闭席位')])
    for (const [id, label] of bots)
      if (allowedController(lobby, s.player, id)) controller.push([id, label])
    if (s.selection && !bots.has(s.selection.controllerId))
      controller.push([s.selection.controllerId, s.selection.label])
    if (s.identity && s.bot) {
      const option = controller.find(([id]) => id === s.bot)
      if (option) option[1] = seatName(room.seats, s.player)!
    }
    const change = field(
      'controller',
      tr('席位 {0}', s.player),
      controller,
      s.user ? 'user' : (s.bot ?? (s.closed ? 'closed' : 'open')),
      manage && !mine && !rule?.bot,
      (controller) => send({ type: 'slot', seat: s.player, controller }),
    )
    change.title = s.identity
      ? s.identity.nickname + '（' + s.identity.username + '）'
      : (change.selectedOptions[0]?.text ?? '')
    row.append(index, change)
    const edit = editable && (mine || (manage && !s.user && !s.closed))
    const country = field(
      'country',
      tr('国家'),
      countryChoices(this.lobby.countries),
      s.country,
      edit && lock.country === undefined,
      (country) => session.customize(s.player, { country }),
    )
    const color = field(
      'color',
      tr('颜色'),
      [['?', tr('随机')], ...colors.slice(1).map((v, i): [string, string] => [v, colorNames[i + 1]!])],
      s.color,
      edit && lock.color === undefined,
      (color) => session.customize(s.player, { color }),
    )
    color.style.borderLeftColor = s.color
    for (const o of color.options) o.style.color = o.value
    const team = field(
      'team',
      tr('队伍'),
      [
        ['-1', tr('随机')],
        ...Array.from({ length: teamLimit + 1 }, (_, i): [string, string] => [
          String(i),
          i ? tr('{0} 队', i) : tr('无'),
        ]),
      ],
      String(s.team),
      edit && lock.team === undefined,
      (n) => session.customize(s.player, { team: Number(n) }),
    )
    const count = session.maps.get(room.launch.map.hash)?.players ?? room.seats.length
    const pos = field(
      'slot',
      tr('位置'),
      [
        ['-1', tr('随机')],
        ...Array.from({ length: count }, (_, i): [string, string] => [String(i), String(i + 1)]),
      ],
      String(s.position),
      edit && lock.position === undefined,
      (n) => session.customize(s.player, { position: Number(n) }),
    )
    row.append(country, color, team, pos)
    if (vacant && editable) {
      const join = document.createElement('button')
      join.textContent = session.watching ? tr('加入参战') : tr('换到此席')
      join.onclick = () => send({ type: 'seat', seat: s.player })
      row.append(join)
    } else {
      const mark = document.createElement('span')
      mark.className = s.ready ? 'ready' : ''
      mark.textContent = !s.user
        ? s.bot
          ? 'BOT'
          : '—'
        : !s.connected
          ? tr('等待重连')
          : s.confirmed
            ? tr('已确认')
            : s.ready
              ? tr('已准备')
              : tr('未准备')
      row.append(mark)
    }
    return row
  }
}
