import { alliedStarts } from '@ra2remake/engine/apps/lobby.js'
import { matchBots } from '@ra2remake/mechanics/apps/bot-catalog.js'
import type { BotModule } from '@ra2remake/game/apps/controllers.js'
import { mapEnabled } from '@ra2remake/game/apps/maps.js'
import { bindImports } from './imports.js'
import { SpriteLayer } from './sprite-layer.js'
import { FrameClock, FrameCounter } from '@ra2remake/view/apps/render/pacing.js'
import { mapTitle } from './captions.js'
import { bindMarkup } from '../web/markup.js'
import { displayModes, touchScreen } from './display.js'
import { tr, setLanguage, language, isLanguage } from '@ra2remake/view/mods/language.js'
import { buildWorld } from '../scene.js'
import type { Recipe } from '../scene.js'
import { battleSettings } from '@ra2remake/mechanics/apps/rules/settings.js'
import type { BattleCatalog } from '@ra2remake/view/apps/bridge.js'
import { Settings, modError } from './settings.js'
import { LibraryPanel } from './archive.js'
import { bindPlayback } from './playback.js'
import { describe, resolveRecord } from '@ra2remake/engine/apps/local-match.js'
import type { Archive, Launch } from '@ra2remake/engine/apps/local-match.js'
import { available, readProfile } from './profile.js'
import type { Profile } from './profile.js'
import { Media } from './media.js'
import { Soundtrack } from './audio.js'
import { Mixer, menuClick, preview, stopPreview, unlockAudio } from './mixer.js'
import {
  Client,
  button,
  playbackRate,
  clock,
  element,
  countryName,
  select,
  say,
  typeMessages,
} from './client.js'
import type { Entry } from './client.js'
import { OnlinePanel } from './online.js'
import type { OnlineLobby } from '@ra2remake/view/apps/online.js'
import type { Start } from '@ra2remake/client/index.js'
import { Lobby } from './lobby.js'
import type { Setup } from './lobby.js'
import { Panel } from './panel.js'
import { Controls } from './input.js'
import { Scene } from './scene.js'
import { matchNotes } from './notes.js'
import { Textures, colors as teamColors } from './textures.js'

import { decodeProfile } from '@ra2remake/view/apps/profile.js'
import { catalog as gameCatalog } from '@ra2remake/game/apps/mods.js'
const embedded = !!document.querySelector('meta[name="spectator-parent"]')
const query = new URLSearchParams(embedded ? '' : location.search)
const load = element('loading'),
  progress = element<HTMLProgressElement>('progress')
const soundtrack = new Soundtrack()
let profile: Profile
let menu: Media
let lobby: Lobby | undefined
let archive: LibraryPanel
let online: OnlinePanel | undefined
let active:
  | {
      media: Media
      game: Client
      panel: Panel
      controls: Controls
      scene: Scene
      mixer: Mixer
      launch: Launch
      fps: FrameCounter
      tick: number
      playback: ReturnType<typeof bindPlayback>
    }
  | undefined
const timeline = new FrameClock(() => performance.now())
let previous = performance.now(),
  reported = false,
  aftermath = 0

async function fetchLocal(path: string) {
  const response = await fetch(path)
  if (!response.ok) throw Error(await response.text())
  return response
}
export function failure(error: unknown) {
  if (embedded) {
    window.dispatchEvent(new Event('spectator-render-failed'))
    return
  }
  const reason = modError(error)
  const missing = reason.match(/NO_DEPLOYMENT_AREA (\d+)/)
  const message = missing ? tr('玩家 {0} 的出生点附近无法展开，请更换位置或减少人数', missing[1]) : reason
  document.body.dataset.failure = message
  console.error(error)
  load.hidden = false
  element('loadStatus').textContent = tr('载入失败 · {0}', message)
  button('retry').hidden = !lobby
  button('failedMenu').hidden = !menu
}
function dispose() {
  active?.controls.close()
  active?.scene.close()
  active?.game.close()
  active?.mixer.reset()
  active?.game.sprites.clear()
  active?.game.ground.clear()
  active = undefined
}
function exitOnline() {
  if (active?.game.online) {
    for (const d of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) d.close()
    dispose()
    delete document.body.dataset.ready
    delete document.body.dataset.mapHash
  }
  front()
}
async function start(
  { params, entry, seed, auto, catalog, plan, media, colors, strategies, randomSlots }: Setup,
  review?: string,
  file?: Archive,
  network?: { session: OnlineLobby; start: Start },
) {
  const page = document.body.dataset.page ?? 'front'
  if (profile.options.volume && navigator.userActivation?.isActive) unlockAudio()
  delete document.body.dataset.failure
  delete document.body.dataset.ready
  button('failedMenu').hidden = true
  load.querySelector('h1')!.textContent = network?.start.room.name ?? tr('遭遇战')
  load.hidden = false
  button('retry').hidden = true
  element('loadStatus').textContent = tr('准备战场 · {0}', mapTitle(entry))
  progress.value = 1
  try {
    const loaded = () => {
      progress.value++
      if (!embedded && network && network.session.room?.id === network.start.room.id)
        network.session.connection.send({
          type: 'progress',
          room: network.start.room.id,
          progress: progress.value * 20,
        })
    }
    const get = async (key: string) => {
      const gallery = review !== undefined && key === 'art' ? 'gallery=1&' : ''
      const response = await fetchLocal('/battle/' + key + '?' + gallery + params)
      loaded()
      return response
    }
    const [recipe, terrain, actors] = await Promise.all([
      fetchLocal('/battle/start?recipe=1&' + params).then((r) => {
        loaded()
        return r.json() as Promise<Recipe>
      }),
      get('ground').then((r) => r.arrayBuffer()),
      get('art').then((r) => r.arrayBuffer()),
    ])
    const settings = battleSettings(params)
    // Only now are the actual waypoints available. The preview may still be
    // loading. Network, save and replay launches already carry resolved slots.
    if (!file && !network && randomSlots?.some(Boolean) && recipe.field.starts.length === entry.players) {
      settings.positions = alliedStarts(
        settings.positions,
        settings.teams,
        randomSlots,
        recipe.field.starts,
        seed,
        entry.problemSlot,
      )
      params = new URLSearchParams(params)
      params.set('slots', settings.positions.join(','))
    }
    const result = buildWorld(recipe, entry, settings, { list: catalog, plan })
    if (review !== undefined) colors = [...teamColors]
    const lighting = review === undefined ? result.landscape.lighting : undefined
    const types = matchBots(
      media.catalog.bots ?? [],
      plan.enabled,
      file?.bots,
      entry.controllers,
      entry.lobby?.disableBots,
    )
    let bots
    if (!network && file?.kind !== 'replay') {
      const modules = new Map<string, BotModule>()
      const ids = file?.bots ?? strategies ?? [types[0]?.id]
      for (const { id, folder } of types)
        if (folder && ids.includes(id) && !modules.has(folder)) {
          const url = '/modules/' + folder + '/bots.js'
          modules.set(folder, await import(url))
        }
      if (modules.size || types.some((t) => t.program)) {
        const { controllers } = await import('@ra2remake/game/apps/controllers.js')
        bots = controllers(types, (folder) => modules.get(folder))
      }
    }
    const game = new Client(
      entry,
      { ...result, unitNames: media.catalog.unitNames?.[media.yr ? 'yr' : 'ra2'] },
      new Textures(terrain, colors, lighting),
      new Textures(actors, colors, lighting),
      seed,
      auto,
      {
        ...(file ? { file } : strategies ? { strategies } : {}),
        ...(bots ? { controllers: bots } : {}),
      },
      network?.session.connection.bind(network.start, result.packs, result.id),
    )
    document.body.dataset.mapHash = entry.hash
    document.body.dataset.page = 'battle'
    if (review !== undefined) {
      soundtrack.apply(media, { ...profile.options, music: 0 }, false)
      const { openReview } = await import('./review.js')
      await openReview(game, media, review, profile.options.volume)
      progress.value = 5
      load.hidden = true
      document.body.dataset.ready = 'yes'
      return
    }
    dispose()
    for (const id of ['config', 'speed', 'files', 'pause']) element(id).hidden = !!network
    for (const id of ['networkChat', 'serverSave']) element(id).hidden = !network
    select('seat').disabled = game.perspectives.length === 1
    button('menu').textContent = network ? tr('离开房间') : tr('菜单')
    button('menu').title = network ? tr('离开房间') : tr('返回主菜单，暂停当前对局')
    button('again').textContent = network ? tr('返回房间列表') : tr('新遭遇战')
    stopPreview()
    game.shroud = game.savedShroud ?? profile.options.shroud
    applyOptions(game)
    if (embedded) game.quiet = true
    const speed = params.get('initialSpeed')
    if (speed && /^[1-5]$/.test(speed)) select('speed').value = speed
    soundtrack.apply(media, profile.options, false)
    media.notice('battleAlert', [...new Set([...game.ground.warnings, ...game.sprites.warnings])])
    if (media.warnings.length) game.warnings.push('资源缺失，请查看战场上方的资源警告。')
    element('notifications').replaceChildren()
    button('pause').disabled = false
    element('transport').hidden = !game.match.replay
    element('playbackError').hidden = true
    const panel = new Panel(game, (clip, done) => {
        if (clip && !game.quiet) void preview(media, profile.options.volume || 60, clip, done)
        else stopPreview()
      }),
      scene = new Scene(game, SpriteLayer.from(query.get('renderer'))),
      controls = new Controls(game, scene, panel)
    const mixer = new Mixer(game, media, scene.land, () => profile.options.volume || 60)
    game.sound = mixer.play
    scene.onLoops = (sources) => mixer.loops(sources)
    if (game.camera) {
      scene.land.center = { x: game.camera.x, y: game.camera.y }
      scene.land.zoom = game.camera.zoom
      scene.land.bound()
    }
    const playback = bindPlayback(
      game,
      panel,
      scene,
      () => {
        mixer.reset()
        timeline.reset()
        previous = performance.now()
        scene.drag = undefined
        scene.pointer = undefined
        element('notifications').replaceChildren()
      },
      () => report(game),
    )
    const launch = describe(entry, plan.enabled, params, colors)
    element('fps').textContent = '— FPS'
    active = {
      game,
      panel,
      scene,
      controls,
      media,
      mixer,
      launch,
      playback,
      fps: new FrameCounter(),
      tick: game.time,
    }
    const refreshView = () => {
      mixer.reset()
      if (game.focus) scene.land.focus(game.home)
      panel.sync()
      scene.draw()
    }
    if (game.online) {
      const installView = game.online.onView
      game.online.onView = () => {
        installView()
        refreshView()
      }
    }
    select('seat').onchange = () => {
      game.switchTo(Number(select('seat').value))
      if (!game.online) refreshView()
    }
    button('help').onclick = () => {
      const field = element<HTMLTextAreaElement>('matchNotes')
      field.value = matchNotes(game, scene, { params, seed, auto }, types)
      field.onclick = () => field.select()
      element<HTMLDetailsElement>('infoBox').open = false
      const manual = element<HTMLDialogElement>('manual')
      manual.showModal()
      manual.scrollTop = 0
    }
    button('sound').onclick = () => {
      if (embedded && game.quiet) unlockAudio()
      game.quiet = !game.quiet
      if (game.quiet) mixer.reset()
      else game.sound('select')
      panel.sync()
    }
    reported = false
    aftermath = 0
    timeline.reset()
    progress.value = 5
    load.hidden = true
    if (file)
      say(
        tr(
          '{0} · P 继续{1}',
          game.match.replay ? tr('录像已载入') : tr('进度已恢复'),
          game.match.presentationChanged ? tr(' · 表现资源有变化') : '',
        ),
      )
    else if (embedded) say(tr('观战席'))
    else if (game.online) say(tr('联机对战 · 按回车键进行全场聊天'))
    else if (game.auto) say(tr('观战模式 · 可切换全图与玩家视野'))
    else if (game.rules.map.match?.front) say(tr('请在步兵或载具页生产部队，按 O 查看解锁时间'))
    else if (touchScreen().matches) say(tr('观察可拖动画面，指令可框选单位'))
    else say(tr('基地车已选中 · 按 D 展开基地'))
    panel.sync()
    scene.draw()
    previous = performance.now()
    if (game.online) network!.session.connection.ready(game.online)
    document.body.dataset.ready = 'yes'
    return active
  } catch (error) {
    if (file || network) {
      document.body.dataset.page = page
      if (active) document.body.dataset.ready = 'yes'
      load.hidden = true
      previous = performance.now()
      throw error
    }
    failure(error)
    return undefined
  }
}
export function report(game: Client) {
  const winner = game.view.info.outcome?.winner
  const box = element('result')
  box.replaceChildren()
  const h = document.createElement('h2')
  const victors = game.view.info.outcome?.winners
  h.textContent = victors
    ? tr(
        '第 {0} 队获胜 · 玩家 {1}',
        game.rules.map.match!.teams[victors[0]!],
        victors.map((id) => game.playerName(id) ?? id).join(tr('、')),
      )
    : winner
      ? tr(
          '玩家 {0} · {1} 获胜',
          game.playerName(winner) ?? winner,
          countryName(game.rules.map.match!.countries[winner]!),
        )
      : tr('平局')
  const summary = document.createElement('div')
  summary.className = 'outcome'
  summary.append(h, mapTitle(game.entry) + ' · ' + clock(game.time, game.rules.tickRate))
  const table = document.createElement('table')
  const head = table.createTHead().insertRow()
  for (const name of [tr('玩家'), tr('队伍'), tr('生产'), tr('采矿收入'), tr('额外收入'), tr('击毁')]) {
    const col = document.createElement('th')
    col.textContent = name
    head.append(col)
  }
  const body = table.createTBody()
  for (const info of game.match.results()) {
    const b = info.economy!,
      player = info.player
    const row = body.insertRow()
    const won = victors?.includes(player) ?? winner === player
    const team = game.rules.map.match!.teams[player]
    const name = row.insertCell()
    name.style.borderLeftColor = game.colors[player]!
    name.textContent = (game.playerName(player) ?? player) + ' · ' + countryName(b.country)
    if (won) {
      row.className = 'victor'
      const mark = document.createElement('strong')
      mark.textContent = tr('胜')
      name.append(mark)
    }
    row.insertCell().textContent = team ? tr('{0} 队', String(team)) : tr('独立')
    for (const value of [b.built, b.harvested, b.passiveIncome, b.killed])
      row.insertCell().textContent = value.toLocaleString(language)
  }
  box.append(summary, table)
  button('resultFilm').hidden = !!game.match.replay || !!game.online
  if (game.online) button('pause').hidden = false
  element('autoResult').textContent = ''
  element<HTMLDialogElement>('over').showModal()
}
export function frame(at: number) {
  const elapsed = Math.min(Math.max(at - previous, 0), 180)
  previous = at
  if (
    active &&
    document.body.dataset.page === 'battle' &&
    load.hidden &&
    !document.querySelector('dialog[open]')
  ) {
    const { game, panel, scene, controls } = active
    const tick = game.online ? active.tick : game.time
    if (!game.online && !game.paused && !game.match.ended && !document.hidden) {
      const rate = playbackRate(game.rules.tickRate, Number(select('speed').value))
      timeline.advance(elapsed, rate, () => {
        try {
          game.advance()
        } catch (error) {
          if (!active?.playback) throw error
          active.playback.fail(error)
          return false
        }
        return !game.match.ended
      })
    }
    if (
      game.time !== tick ||
      (game.online && game.focus !== Number(select('seat').value)) ||
      game.tool !== 'select' ||
      game.selected.size !== 0
    )
      panel.sync()
    typeMessages(at, game.sound)
    active.tick = game.time
    active.playback?.sync()
    const fraction = game.online
      ? Math.max(0, Math.min(1, ((at - game.lastFrame) * game.online.start.rate) / 1000))
      : timeline.fraction
    controls.scroll(elapsed, game.match.ended || game.paused ? 1 : fraction)
    panel.animate(at, fraction)
    // The last simulation tick is immutable. Give its wrecks and corpses
    // time to animate before the modal report covers the battlefield.
    const ending =
      game.match.ended &&
      game.notices.some(({ signal, tick }) => signal.type === 'unit:destroyed' && tick === game.time)
    aftermath = ending ? Math.min(40, aftermath + (elapsed * game.rules.tickRate) / 1000) : 0
    scene.draw(game.match.ended || game.paused ? 1 : fraction, true, aftermath)
    const fps = active.fps.rendered(at)
    if (fps !== undefined) element('fps').textContent = fps + ' FPS'
    controls.update()
    if (game.match.ended && game.match.replay && !game.paused) {
      game.paused = true
      panel.sync()
    }
    if (game.match.ended && !game.match.replay && !reported && (!ending || aftermath >= 40)) {
      reported = true
      report(game)
      if (!game.online) void archive.write('replay', 'auto')
    }
  } else active?.fps.reset()
  if (!embedded || active) animation = requestAnimationFrame(frame)
}
let animation = 0
export function stopSpectator() {
  cancelAnimationFrame(animation)
  dispose()
  load.hidden = true
  document.body.dataset.page = 'front'
  delete document.body.dataset.ready
  for (const d of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) d.close()
}
export async function spectatorResources() {
  const data = (await (await fetchLocal('/battle/manifest')).json()) as BattleCatalog
  if (!data.available) throw Error('RESOURCES_UNAVAILABLE')
  profile = decodeProfile(data, gameCatalog, () => null).profile
  profile.options.music = 0
  profile.options.volume = 0
  setLanguage(profile.options.language)
  bindMarkup(document)
  const maps = (await (await fetchLocal('/battle/maps')).json()) as Entry[]
  return {
    mods: data.networkMods ?? [],
    maps,
    async play(session: OnlineLobby, message: Start) {
      const catalog = available(data, profile)
      const selected = session.selection(message, catalog)
      const media = new Media(data, selected.plan)
      media.skin()
      selected.params.set('mods', media.ids.join(','))
      const result = await start(
        { ...selected, catalog, media, auto: false, seed: 0 },
        undefined,
        undefined,
        { session, start: message },
      )
      if (!result || result.game.ground.warnings.length || result.game.sprites.warnings.length)
        throw Error('RESOURCES_UNAVAILABLE')
      animation = requestAnimationFrame(frame)
      return result.game
    },
  }
}

function recoverAudio() {
  if (active && !active.game.quiet && document.body.dataset.page === 'battle') unlockAudio()
}
document.addEventListener('pointerdown', recoverAudio)
document.addEventListener('keydown', recoverAudio)
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    active?.mixer.reset()
    stopPreview()
  }
})
window.addEventListener('error', (e) => failure(e.error ?? e.message))
window.addEventListener('unhandledrejection', (e) => failure(e.reason))
function applyOptions(game: Client) {
  const options = profile.options
  select('speed').value = String(options.gameSpeed)
  element('notifications').style.fontSize = (14 * options.messageSize) / 100 + 'px'
  element('superClocks').style.fontSize = (18 * options.timerSize) / 100 + 'px'
  game.classicCursor = options.classicCursor
  game.healthBars = options.healthBars
  game.edgeScroll = options.edgeScroll
  game.scrollSpeed = options.scrollSpeed
  game.quiet = !options.volume
}
function front() {
  load.hidden = true
  document.body.dataset.page = 'front'
  button('resume').hidden = !active
  if (active) {
    active.scene.drag = undefined
    active.scene.pointer = undefined
    active.game.cancel()
  }
  active?.mixer.reset()
  stopPreview()
  soundtrack.apply(menu, profile.options, true)
}
function resume() {
  if (!active) return
  document.body.dataset.page = 'battle'
  active.scene.land.resize()
  active.scene.draw()
  active.panel.sync()
  active.scene.canvas.focus()
  previous = performance.now()
  soundtrack.apply(active.media, profile.options, false)
}
// Keep both tools optional. Read the current language when the button is
// clicked, including changes made after the availability check.
function bindEditors() {
  const tools = [
    ['mapEditor', 'map-editor', 'map'],
    ['modMaker', 'mod-maker', 'mod'],
  ] as const
  const update = () => {
    for (const [id, name] of tools) {
      const b = button(id)
      b.title = b.disabled ? tr('未安装 · {0}', '@ra2remake/' + name) : tr('在新窗口中打开')
    }
  }
  void fetch('/editor/status')
    .then((r) => r.json())
    .then((status) => {
      for (const [id, name, key] of tools) {
        const b = button(id)
        b.disabled = !status[key]
        if (!b.disabled)
          b.onclick = () => window.open('/' + name + '?lang=' + language, '_blank', 'noopener')
      }
      update()
    })
    .catch(update)
  return update
}
export async function boot() {
  let pending: ReturnType<typeof start> | undefined
  const data = (await (await fetchLocal('/battle/manifest')).json()) as BattleCatalog
  const saved = readProfile(data)
  profile = saved.profile
  const click = (event: Event) => {
    const item = event.target instanceof Element && event.target.closest('button')
    if (
      !item ||
      !menu ||
      (document.body.dataset.page === 'battle' && item.closest('header,main,#transport'))
    )
      return
    if ((event.type === 'pointerdown') !== item.matches(':disabled')) return
    void menuClick(menu, profile.options.volume, item.matches(':disabled,[aria-disabled=true]'))
  }
  document.addEventListener('click', click, true)
  document.addEventListener('pointerdown', click, true)
  const requested = query.get('lang')
  if (isLanguage(requested)) profile.options.language = requested
  setLanguage(profile.options.language)
  const translatePage = bindMarkup(document)
  const display = displayModes()
  const launch = (...args: Parameters<typeof start>) => {
    pending = start(...args)
    display.enterBattle()
    return pending
  }
  const translateEditors = bindEditors()
  const maps = data.available ? ((await (await fetchLocal('/battle/maps')).json()) as Entry[]) : []
  function refresh(warning = '') {
    menu = new Media(data, profile.plan)
    menu.skin()
    menu.notice('mediaAlert')
    const ready = maps.length && !button('skirmish').disabled
    button('skirmish').disabled = button('openReview').disabled = !ready
    element('frontStatus').textContent =
      warning ||
      (!data.available
        ? tr('未载入游戏数据')
        : !maps.length
          ? tr('没有可用地图')
          : !ready
            ? tr('请在设置中启用原版国家与单位 MOD')
            : tr(
                '{0} 个 MOD 已启用\n{1} 张地图',
                profile.plan.enabled.length,
                maps.filter((m) => mapEnabled(m, profile.plan)).length.toLocaleString(language),
              ))
  }
  const openFile = async (file: Archive) => {
    const catalog = available(data, profile)
    const { plan, entry, params } = resolveRecord(file, maps, catalog)
    const media = new Media(data, plan)
    params.set('mods', media.ids.join(','))
    const colors = file.launch.colors.length
      ? [...file.launch.colors]
      : teamColors.slice(0, file.bots.length + 1)
    await launch(
      { entry, plan, catalog, params, colors, media, auto: file.auto, seed: file.seed },
      undefined,
      file,
    )
  }
  archive = new LibraryPanel(
    () => (active ? { game: active.game, launch: active.launch, land: active.scene.land } : undefined),
    openFile,
  )
  refresh(saved.warning)
  bindImports()
  const prefs = new Settings(data, soundtrack, (next, warning) => {
    const originalSpeed = profile.options.gameSpeed
    const currentSpeed = select('speed').value
    const changed = profile.options.language !== next.options.language
    profile = next
    if (changed) {
      translatePage()
      display.refresh()
      translateEditors()
      element('notifications').replaceChildren()
      if (query.has('lang')) {
        const url = new URL(location.href)
        url.searchParams.delete('lang')
        history.replaceState(history.state, '', url)
      }
    }
    refresh(warning)
    lobby?.configure(profile)
    if (active) {
      active.mixer.reset()
      applyOptions(active.game)
      if (originalSpeed === profile.options.gameSpeed) select('speed').value = currentSpeed
      if (changed) {
        active.panel.localize()
        active.playback?.sync()
        active.media.notice('battleAlert', [
          ...new Set([...active.game.ground.warnings, ...active.game.sprites.warnings]),
        ])
      }
      active.panel.sync()
      active.controls.cursor()
    }
    const inGame = active && document.body.dataset.page === 'battle'
    soundtrack.apply(inGame ? active!.media : menu, profile.options, !inGame)
    if (lobby?.dialog.open && warning) element('error').textContent = warning
  })
  if (maps.length) {
    lobby = new Lobby(maps, data, profile, query, launch)
    online = new OnlinePanel(
      data,
      maps,
      lobby,
      async (session, message) => {
        const catalog = available(data, profile)
        const selected = session.selection(message, catalog)
        const media = new Media(data, selected.plan)
        selected.params.set('mods', media.ids.join(','))
        await launch({ ...selected, catalog, media, auto: false, seed: 0 }, undefined, undefined, {
          session,
          start: message,
        })
      },
      exitOnline,
      openFile,
    )
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>('dialog [data-close]'))
    b.onclick = () => b.closest('dialog')!.close()
  button('openReview').onclick = () => {
    const params = new URLSearchParams({ review: 'htnk', action: 'attack', lang: language })
    if (select('list').value) params.set('map', select('list').value)
    window.open('/battle?' + params, '_blank', 'noopener')
  }
  button('preferences').onclick = () => prefs.open(profile)
  button('lobbySettings').onclick = () => prefs.open(lobby?.configuration ?? profile)
  button('skirmish').onclick = button('config').onclick = () => lobby?.open()
  button('again').onclick = () => {
    element<HTMLDialogElement>('over').close()
    if (active?.game.online) online?.leave()
    else lobby?.open()
  }
  button('menu').onclick = button('failedMenu').onclick = () => {
    if (active?.game.online) online?.leave()
    else front()
  }
  button('resume').onclick = resume
  button('retry').onclick = () => {
    front()
    lobby?.open()
  }
  front()
  document.body.dataset.started = 'yes'
  if (query.has('show')) {
    const sheet = query.get('show')
    if (sheet === 'lobby') lobby?.open()
    if (sheet === 'online') button('online').click()
    if (sheet === 'imports' || sheet === 'basic' || sheet === 'manage' || sheet === 'shortcuts')
      prefs.open(profile, sheet)
    if (sheet === 'resources') menu.details()
    if (sheet === 'files' || sheet === 'replays') archive.open(sheet === 'files' ? 'save' : 'replay')
  }
  return {
    data,
    lobby,
    launch,
    review: (setup: Setup, unit: string) => start(setup, unit),
    get pending() {
      return pending
    },
    get current() {
      return active
    },
  }
}
