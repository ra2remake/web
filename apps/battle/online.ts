import { RoomPanel } from './online-room.js'
import { download } from './archive.js'
import {
  defaultPort,
  seatName,
  spectatorLimit,
  type LobbyMessage,
  type Room,
  type Start,
} from '@ra2remake/client/index.js'
import { readRecord, type Archive } from '@ra2remake/engine/apps/local-match.js'
import { OnlineLobby } from '@ra2remake/view/apps/online.js'
import type { BattleCatalog, Entry } from '@ra2remake/view/apps/bridge.js'
import { tr, language, localTable } from '@ra2remake/view/mods/language.js'
import { button, element, input, say, countryName } from './client.js'
import { mapTitle } from './captions.js'
import type { Lobby } from './lobby.js'

const errors: Record<string, string> = localTable(() => ({
  ALREADY_READY: tr('请先取消准备'),
  MAP_SEAT_LOCKED: tr('地图已锁定此席位设置'),
  SEATS_LOCKED: tr('规则已锁定'),
  STALE_SETTINGS: tr('设置已更新，请重试'),
  INCOMPATIBLE_PLAYERS: tr('部分玩家不支持所选地图或 MOD'),
  POSITION_CONFLICT: tr('出生位置已被占用'),
  COLOR_CONFLICT: tr('颜色已被占用'),
  HOST_SPECTATING: tr('请先加入参战席位再关闭观战'),
  SPECTATORS_FULL: tr('观战席已满'),
  KICKED: tr('席位已关闭或改为 BOT，可重新加入'),
  CONNECTION_FAILED: tr('无法连接服务器，请检查地址和端口'),
  CONNECTION_LOST: tr('已断开连接，可用原用户名重新加入'),
  SERVER_CLOSED: tr('服务器已关闭'),
  TIMEOUT: tr('等待玩家超时，对局已结束'),
  PLAYER_LEFT: tr('有玩家离开，对局已结束'),
  INVALID_ADDRESS: tr('请输入 ws:// 或 wss:// 地址'),
  INVALID_NAME: tr('名称或消息为空、过长或包含无效字符'),
  NAME_IN_USE: tr('用户名已被使用'),
  INCOMPATIBLE_PROTOCOL: tr('服务器与客户端的协议版本不同'),
  FILE_TOO_LARGE: tr('文件超过 64 MiB 限制'),
  ROOM_UNAVAILABLE: tr('房间不可用，请刷新列表'),
  MISSING_MODS: tr('缺少或版本不兼容的 MOD'),
  MISSING_MAP: tr('缺少房间所需的地图'),
  INCOMPATIBLE_RULES: tr('本地规则或地图数据与服务器不一致'),
  SEAT_NOT_OPEN: tr('该席位不开放'),
  BOT_RULES_UNSUPPORTED: tr('比赛 Bot 不支持当前规则'),
  BOT_REVOKED: tr('比赛 Bot 已撤销，请重新选择'),
  BOT_PROVIDER_UNAVAILABLE: tr('比赛 Bot 服务暂不可用'),
  BOT_VERSION_CONFLICT: tr('比赛 Bot 版本冲突'),
  BOT_DIGEST_MISMATCH: tr('比赛 Bot 版本校验失败'),
  BOT_SAVE_UNSUPPORTED: tr('比赛 Bot 不支持存档'),
  UNKNOWN_BOT: tr('服务器不支持这个 BOT'),
  NOT_PLAYING: tr('等待其他玩家'),
  RATE_LIMIT: tr('操作过快，请稍后再试'),
}))
function reason(code: string, missing?: string[]) {
  if (code === 'LEFT') return ''
  return (
    (Object.hasOwn(errors, code) ? errors[code] : tr('联机错误 · {0}', code)) +
    (missing?.length ? ' · ' + missing.join(', ') : '')
  )
}
function action(text: string, click: () => void) {
  const b = document.createElement('button')
  b.type = 'button'
  b.textContent = text
  b.onclick = click
  return b
}
function line(text: string, tag = 'div') {
  const node = document.createElement(tag)
  node.textContent = text
  return node
}
const phases: Record<Room['phase'], string> = localTable(() => ({
  lobby: tr('等待加入'),
  confirming: tr('核对规则'),
  loading: tr('正在载入'),
  playing: tr('对战中'),
  paused: tr('等待重连'),
  ended: tr('对局结束'),
}))

export class OnlinePanel {
  private readonly session: OnlineLobby
  private readonly board: RoomPanel
  private film: { name: string; data: string } | undefined
  private readonly dialog = element<HTMLDialogElement>('network')
  private readonly status = element('netStatus')
  private loading: Start | undefined
  private stopped = ''
  private attempting = false
  private readonly key = 'rts-lab.network.v1'
  constructor(
    data: BattleCatalog,
    entries: Entry[],
    lobby: Lobby,
    private readonly begin: (session: OnlineLobby, start: Start) => Promise<void>,
    private readonly exit: () => void,
    private readonly replay: (file: Archive) => Promise<void>,
  ) {
    this.session = new OnlineLobby(data.networkMods ?? [], entries, (m) => this.update(m))
    const { session, dialog } = this
    this.board = new RoomPanel(lobby, session, data)
    button('netPublic').onclick = () => session.search(input('queryFilm').value)
    element<HTMLFormElement>('findFilms').onsubmit = (e) => {
      e.preventDefault()
      session.search(input('queryFilm').value)
    }
    button('prevFilm').onclick = () =>
      session.search(session.gallery!.query, session.gallery!.offset - 25)
    button('nextFilm').onclick = () =>
      session.search(session.gallery!.query, session.gallery!.offset + 25)
    button('lastFilm').onclick = button('onlineFilm').onclick = () => {
      if (this.film) download('replay', this.film.name, this.film.data)
    }
    input('netAddress').value =
      document.querySelector<HTMLMetaElement>('meta[name="battle-server"]')?.content ||
      (location.protocol === 'https:' ? 'wss://' : 'ws://') +
        location.hostname +
        ':' +
        defaultPort +
        '/battle'
    try {
      const saved = JSON.parse(localStorage.getItem(this.key) ?? 'null')
      if (saved?.address) input('netAddress').value = saved.address
      if (saved?.user) input('netName').value = saved.user
    } catch {
      /* Storage can be disabled. */
    }
    button('online').disabled = false
    button('online').onclick = () => this.open()
    button('netClose').onclick = () => this.close()
    dialog.oncancel = (e) => {
      e.preventDefault()
      this.close()
    }
    element<HTMLFormElement>('netLogin').onsubmit = (e) => {
      e.preventDefault()
      this.status.textContent = tr('正在连接…')
      this.attempting = true
      button('netConnect').disabled = true
      try {
        session.connect(
          input('netAddress').value.trim(),
          input('netName').value.trim(),
          lobby.configuration.imports,
        )
      } catch {
        this.failed('INVALID_ADDRESS')
      }
    }
    button('netRefresh').onclick = () => {
      this.status.textContent = ''
      session.browse()
      this.render()
    }
    button('netHistory').onclick = () => session.connection.send({ type: 'history' })
    button('netCreate').onclick = () => {
      this.status.textContent = ''
      this.board.create(input('roomName').value.trim() || tr('{0} 的房间', session.user!))
    }
    button('netLeave').onclick = () => this.leave()
    button('netStart').onclick = () => session.connection.send({ type: 'start' })
    button('serverSave').onclick = () => {
      if (session.own && !session.own.defeated && session.room?.phase === 'playing')
        session.connection.send({ type: 'save' })
    }
    button('networkChat').onclick = () => {
      if (!session.room) return
      element('chatBar').hidden = false
      input('chatText').focus()
    }
    const cancel = () => {
      input('chatText').value = ''
      element('chatBar').hidden = true
      element('field').focus()
    }
    input('chatText').onkeydown = (e) => {
      if (e.key === 'Escape' && !e.isComposing) {
        e.preventDefault()
        cancel()
      }
    }
    for (const [form, field] of [
      ['chatBar', 'chatText'],
      ['roomChat', 'roomText'],
    ] as const) {
      element<HTMLFormElement>(form).onsubmit = (e) => {
        e.preventDefault()
        if (session.room) session.chat(input(field).value)
        input(field).value = ''
        if (field === 'chatText') cancel()
        else input(field).focus()
      }
    }
  }
  private open() {
    this.status.textContent = ''
    this.render()
    if (!this.dialog.open) this.dialog.showModal()
    if (!this.session.user) input('netName').focus()
  }
  private close() {
    if (this.session.room) {
      this.leave()
      return
    }
    this.dialog.close()
    this.board.close()
    this.clearFilm()
    this.session.close()
    this.attempting = false
    button('netConnect').disabled = false
  }
  private clearFilm() {
    this.film = undefined
    button('onlineFilm').hidden = button('lastFilm').hidden = true
  }
  leave() {
    const phase = this.session.room?.phase
    if (!phase) return
    if (
      this.session.own &&
      !this.session.own.defeated &&
      phase !== 'confirming' &&
      phase !== 'lobby' &&
      phase !== 'ended' &&
      !confirm(tr('离开将结束所有玩家的对局，并在服务器保存进度。确定离开？'))
    )
      return
    this.session.connection.send({ type: 'leave' })
  }
  private failed(code: string, missing?: string[]) {
    if (this.attempting) {
      this.attempting = false
      this.session.close()
      button('netConnect').disabled = false
    }
    const text = reason(code, missing)
    if (this.loading && !this.dialog.open) say(text, true)
    else this.status.textContent = text
  }
  private async play(message: Start) {
    this.loading = message
    this.board.close()
    this.waiting()
    this.dialog.close()
    try {
      await this.begin(this.session, message)
      if (this.loading === message) this.waiting()
    } catch (error) {
      if (this.loading !== message) return
      this.stopped = reason(error instanceof Error ? error.message : String(error))
      this.session.connection.send({ type: 'leave' })
    }
  }
  private async watch(text: string) {
    this.dialog.close()
    try {
      const file = readRecord(text)
      if (file.kind !== 'replay') throw Error('INVALID_REPLAY')
      await this.replay(file)
      this.close()
    } catch (error) {
      this.open()
      this.failed(error instanceof Error ? error.message : String(error))
    }
  }
  private update(message: LobbyMessage) {
    const { session } = this
    switch (message.type) {
      case 'welcome':
        this.attempting = false
        button('netConnect').disabled = false
        try {
          localStorage.setItem(
            this.key,
            JSON.stringify({ address: input('netAddress').value.trim(), user: session.user }),
          )
        } catch {
          /* optional */
        }
        this.status.textContent = session.shared.size ? '' : tr('与服务器没有共同的 MOD 地图')
        break
      case 'rooms':
        if (session.room || session.history || session.gallery) return
        break
      case 'public':
      case 'history':
        this.status.textContent = ''
        break
      case 'room':
        if (!this.loading) this.clearFilm()
        this.status.textContent = ''
        if (this.loading) {
          this.waiting()
          return
        }
        break
      case 'begin':
        void this.play(message)
        return
      case 'recording':
        this.film = message
        button('lastFilm').hidden = button('onlineFilm').hidden = false
        return
      case 'download':
        download('replay', message.name, message.data)
        return
      case 'error':
        if (!this.loading) this.board.refresh()
        this.failed(message.code, message.missing)
        return
      case 'saved':
        say(tr('已保存联机进度 · 第 {0} 帧', message.entry.tick))
        return
      case 'chat': {
        const player = session.room?.seats.find((s) => s.user === message.user)
        const text =
          '[' +
          (player ? seatName(session.room!.seats, player.player) : message.user) +
          '] ' +
          message.text
        if (this.loading) say(text, false, true)
        else {
          const log = element('netLog')
          log.append(line(text))
          while (log.childElementCount > 100) log.firstChild?.remove()
          log.scrollTop = log.scrollHeight
        }
        return
      }
      case 'replay':
        void this.watch(message.data)
        return
      case 'disconnect':
      case 'left': {
        this.board.close()
        if (message.type === 'disconnect') this.clearFilm()
        element('loadPeers').hidden = true
        if (this.loading) this.exit()
        this.loading = undefined
        element('chatBar').hidden = element('networkWait').hidden = true
        input('chatText').value = input('roomText').value = ''
        element('netLog').replaceChildren()
        button('netConnect').disabled = false
        this.attempting = false
        this.open()
        this.status.textContent = this.stopped || reason(message.reason)
        this.stopped = ''
        return
      }
    }
    this.render()
  }
  private waiting() {
    const room = this.session.room
    if (!room) return
    const wait = element('networkWait')
    const loading = element('loadPeers')
    const all = [...room.seats.filter((s) => s.user && s.connected), ...room.audience]
    wait.hidden = room.phase === 'ended' || room.phase === 'playing'
    loading.hidden = wait.hidden && all.every((s) => s.progress === 100)
    const spectator = !this.session.own || !!this.session.own.defeated
    button('serverSave').hidden = spectator
    button('serverSave').disabled = spectator || !!room.saveDisabled || room.phase !== 'playing'
    button('serverSave').title = room.saveDisabled ? reason(room.saveDisabled) : tr('联机存档')
    if (wait.hidden && loading.hidden) return
    for (const parent of [loading, wait]) {
      parent.replaceChildren(
        line(room.phase === 'paused' ? tr('等待断线玩家重连') : tr('正在载入'), 'strong'),
      )
      for (const s of all) {
        const row = line(
          (room.audience.some((a) => a.user === s.user) ? tr('观战席') + ' · ' : '') +
            ('player' in s ? seatName(room.seats, s.player) : s.user),
        )
        const bar = document.createElement('progress')
        bar.max = 100
        bar.value = s.progress ?? 0
        row.append(bar, line(bar.value + '%', 'span'))
        parent.append(row)
      }
    }
  }
  private title(room: Room) {
    const entry = this.session.maps.get(room.launch.map.hash)
    return (
      (entry ? mapTitle(entry) : room.launch.map.title) +
      ' · ' +
      tr(
        '房主 {0}',
        seatName(room.seats, room.seats.find((s) => s.user === room.host)?.player ?? 0) ?? room.host,
      ) +
      ' · ' +
      phases[room.phase]
    )
  }
  private dependencies(room: Room) {
    return 'MOD · ' + room.mods.map((m) => m.id + '@' + m.version).join('  /  ')
  }
  private render() {
    const { session } = this
    const { room, user, gallery } = session
    const history = session.history ?? gallery?.entries
    element('netLogin').hidden = !!user
    element('netBrowser').hidden = !user || !!room
    element('netRoom').hidden = !room
    element('netIdentity').textContent =
      room && session.own ? (seatName(room.seats, session.own.player) ?? '') : (user ?? '')
    element('findFilms').hidden = !gallery
    button('prevFilm').disabled = !gallery?.offset
    button('nextFilm').disabled = !gallery?.more
    if (!user) return
    if (room) {
      element('roomTitle').textContent = room.name
      element('roomInfo').textContent =
        this.title(room) + (room.restored === undefined ? '' : ' · ' + tr('第 {0} 帧', room.restored))
      element('roomMods').textContent = this.dependencies(room)
      element('requiredList').textContent = this.dependencies(room)
      this.board.render(room)
      return
    }
    const list = element('netList')
    const previous = new Map(
      [...list.querySelectorAll('select')].map((slot) => [slot.dataset.room, slot.value]),
    )
    button('netRefresh').textContent = history ? tr('房间列表') : tr('刷新')
    button('netCreate').disabled = !session.shared.size
    list.replaceChildren()
    if (history) {
      if (!history.length) list.append(line(gallery ? tr('未找到录像') : tr('还没有联机存档或录像'), 'p'))
      for (const file of history) {
        const card = document.createElement('article')
        const details = document.createElement('div')
        const replay = file.kind === 'replay'
        details.append(
          line(
            (replay ? tr('录像') : file.automatic ? tr('自动存档') : tr('存档')) +
              ' · ' +
              file.room +
              ' · ' +
              file.map,
            'strong',
          ),
          ...(file.players ? [line(file.players.join(' · '))] : []),
          line(new Date(file.time).toLocaleString(language) + ' · ' + tr('第 {0} 帧', file.tick)),
        )
        card.append(
          details,
          action(replay ? tr('播放录像') : tr('恢复房间'), () =>
            session.connection.send({ type: replay ? 'replay' : 'restore', id: file.id }),
          ),
        )
        if (replay)
          card.append(
            action(tr('下载录像'), () => session.connection.send({ type: 'download', id: file.id })),
          )
        list.append(card)
      }
      return
    }
    if (!session.rooms.length) list.append(line(tr('当前没有房间，可以创建一个房间。'), 'p'))
    for (const r of session.rooms) {
      const card = document.createElement('article')
      const details = document.createElement('div')
      const missing = session.missing(r)
      const seats = session.seats(r)
      const unavailable = missing.length
        ? reason('MISSING_MODS', missing)
        : !session.shared.has(r.launch.map.hash)
          ? reason('MISSING_MAP')
          : ''
      const taken = r.seats.filter((s) => s.bot || s.connected).length
      const canWatch = session.canWatch(r)
      details.append(
        line(r.name + ' · ' + taken + '/' + r.seats.length, 'strong'),
        line(this.title(r)),
        line(
          tr('可用席位 {0}', seats.length) +
            ' · ' +
            (r.policies.spectators === 'off'
              ? tr('禁用观战')
              : tr('观战空位 {0}', spectatorLimit - r.audience.length)),
        ),
        line(this.dependencies(r), 'small'),
      )
      if (unavailable) details.append(line(unavailable, 'em'))
      card.append(details)
      const actions = document.createElement('div')
      const slot = document.createElement('select')
      slot.ariaLabel = tr('选择席位')
      slot.dataset.room = r.id
      for (const s of seats) slot.add(new Option(this.describeSeat(r, s.player), String(s.player)))
      const choice = previous.get(r.id)
      if (choice && seats.some((s) => String(s.player) === choice)) slot.value = choice
      if (seats.length) actions.append(slot)
      const join = action(r.phase === 'paused' ? tr('重新加入') : tr('加入房间'), () =>
        session.join(r, Number(slot.value)),
      )
      join.disabled = !!unavailable || !seats.length
      actions.append(join)
      if (canWatch) {
        const watch = action(tr('加入观战'), () => session.connection.send({ type: 'watch', room: r.id }))
        watch.disabled = !!unavailable
        actions.append(watch)
      }
      card.append(actions)
      list.append(card)
    }
  }
  private describeSeat(room: Room, n: number) {
    const seat = room.seats[n - 1]
    const country = seat?.country,
      pos = seat?.position,
      team = seat?.team
    return [
      tr('席位 {0}', n),
      country?.startsWith('?')
        ? country === '?allies'
          ? tr('随机盟军')
          : country === '?soviet'
            ? tr('随机苏军')
            : tr('随机国家')
        : country
          ? countryName(country)
          : '',
      pos !== undefined ? tr('位置 {0}', pos < 0 ? tr('随机') : pos + 1) : '',
      team === -1 ? tr('{0} 队', tr('随机')) : team ? tr('{0} 队', team) : '',
    ]
      .filter(Boolean)
      .join(' · ')
  }
}
