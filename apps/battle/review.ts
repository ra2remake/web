import { mapTitle, theaterName, armorName } from './captions.js'
import { bindMarkup } from '../web/markup.js'
import { tr, language } from '@ra2remake/view/mods/language.js'
import type { Client } from './client.js'
import { element, button, playbackRate, input, select } from './client.js'
import type { Media } from './media.js'
import { ReviewStage } from './review-stage.js'
import type { PreviewPose } from './review-stage.js'
import { ReviewAudio } from './review-audio.js'
import { actionList, actorList, weaponList, weaponStats } from './review-options.js'

async function layout() {
  const style = document.createElement('link')
  style.href = '/review.css'
  style.rel = 'stylesheet'
  const loaded = new Promise<void>((resolve, reject) => {
    style.onload = () => resolve()
    style.onerror = () => reject(Error(tr('不能加载试映样式')))
  })
  document.head.append(style)
  const [html] = await Promise.all([fetch('/review.html'), loaded])
  if (!html.ok) throw Error(tr('不能加载试映界面'))
  const root = document.createElement('div')
  root.id = 'review'
  root.innerHTML = await html.text()
  bindMarkup(root)
  const home = root.querySelector<HTMLAnchorElement>('a[href="/battle"]')
  if (home) home.href = '/battle?lang=' + language
  document.body.append(root)
  document.title = tr('战场试映 · RTS Lab')
}
export async function openReview(g: Client, media: Media, initial: string, volume: number) {
  await layout()
  const query = new URLSearchParams(location.search)
  const stage = new ReviewStage(g, element<HTMLCanvasElement>('rv-canvas')),
    audio = new ReviewAudio(g, media, volume)
  const time = input('rv-tick'),
    play = button('rv-play'),
    face = input('rv-facing'),
    arm = select('rv-weapon')
  const edition = select('rv-edition'),
    zoom = select('rv-zoom'),
    speed = select('rv-speed')
  const status = select('rv-status')
  status.value = query.get('status') ?? ''
  if (!status.value) status.value = ''
  const colors = element('rv-colors')
  const pose: PreviewPose = { type: '', action: 'idle', heading: 0, owner: 1, weapon: '', zoom: 1 }
  let linked = new Set<string>()
  let playing = !query.has('tick'),
    previous = 0,
    span = 1,
    tick = 0
  const number = (key: string, fallback: number) =>
    query.has(key) && Number.isFinite(Number(query.get(key))) ? Number(query.get(key)) : fallback
  const link = (freeze: boolean) => {
    const url = new URL('/battle', location.href),
      q = url.searchParams
    q.set('review', pose.type)
    q.set('lang', language)
    q.set('yr', edition.value)
    q.set('map', g.entry.hash)
    q.set('rate', speed.value)
    q.set('action', pose.action)
    q.set('weapon', pose.weapon)
    q.set('direction', face.value)
    q.set('color', String(pose.owner))
    q.set('zoom', zoom.value)
    if (status.value) q.set('status', status.value)
    else q.delete('status')
    if (freeze) q.set('tick', tick.toFixed(2))
    else q.delete('tick')
    return url
  }
  const draw = () => {
    stage.draw(pose, tick)
    time.value = String(tick)
    const value = Math.floor(tick) + ' / ' + span
    const field = element('rv-time')
    if (field.textContent !== value) field.textContent = value
  }
  const update = () => {
    pose.status = status.value
    pose.heading = face.valueAsNumber / 4
    const heading = pose.action === 'attack' || pose.action === 'fireprone' ? 1 : pose.heading
    element('rv-heading').textContent = String(heading * 4 + 1).padStart(2, '0') + ' / 32'
    // World north points up and right on an isometric screen.
    element('rv-arrow').setAttribute('transform', 'rotate(' + (heading * 45 + 45) + ' 31 22)')
    pose.zoom = Number(zoom.value)
    for (const b of colors.querySelectorAll('button'))
      b.setAttribute('aria-pressed', String(b.dataset.owner === String(pose.owner)))
    draw()
  }
  const setPlaying = (value: boolean) => {
    playing = value
    previous = 0
    play.textContent = playing ? tr('暂停') : tr('播放')
  }
  const action = (key: string) => {
    pose.action = key
    for (const btn of element('rv-actions').querySelectorAll('button'))
      btn.setAttribute('aria-pressed', String(btn.dataset.action === key))
    span = stage.span(pose)
    time.max = String(span - 0.05)
    tick = 0
    face.disabled = key === 'attack' || key === 'fireprone'
    const extra = !linked.has(pose.weapon)
    element('rv-hint').textContent = face.disabled
      ? tr('固定靶试射 · {0}', extra ? tr('外部武器') : tr('不结算伤害'))
      : key === 'death'
        ? tr('死亡效果 · {0}', arm.selectedOptions[0]?.textContent)
        : g.sprites.warnings.length || media.warnings.length
          ? tr('部分资源缺失，请在主菜单检查资源')
          : ''
    update()
  }
  const weapon = (next: string) => {
    pose.weapon = arm.value
    weaponStats(g, pose.type, pose.weapon, linked.has(pose.weapon))
    audio.weapon(g, pose.type, pose.weapon)
    actionList(g, pose.type, pose.weapon, next, action)
  }
  element('rv-theater').textContent = mapTitle(g.entry) + '  /  ' + theaterName(g.entry.theater)
  edition.value = media.yr ? '1' : '0'
  edition.onchange = () => location.assign(link(!playing))
  speed.value = String(number('rate', 3))
  if (!speed.value) speed.value = '3'
  zoom.value = String(number('zoom', 1))
  if (!zoom.value) zoom.value = '1'
  face.value = String(number('direction', 20))
  face.oninput = zoom.onchange = status.onchange = update
  const team = g.sprites.teams
  for (let index = 1; index < team.length; index++) {
    const color = document.createElement('button')
    color.style.background = team[index]!
    color.title = tr('队伍色 {0}', index)
    color.setAttribute('aria-label', color.title)
    color.dataset.owner = String(index)
    color.onclick = () => {
      pose.owner = index
      update()
    }
    colors.append(color)
  }
  pose.owner = Math.round(Math.max(1, Math.min(team.length - 1, number('color', 1))))
  arm.onchange = () =>
    weapon(pose.action === 'death' || pose.action === 'damage' ? pose.action : 'attack')
  actorList(g, initial.toLowerCase(), (type) => {
    const first = !pose.type
    pose.type = type
    const u = g.rules.units[type]!
    element('rv-title').textContent = g.label(type)
    element('rv-id').textContent = type.toUpperCase()
    element('rv-stats').textContent = [
      tr('生命 {0}', u.hp),
      tr('装甲 {0}', armorName(u.armor)),
      tr('视野 {0}', u.sight),
      tr('造价 {0}', u.cost),
    ].join('　·　')
    document.body.dataset.reviewUnit = type
    linked = weaponList(g, type, first ? (query.get('weapon') ?? '') : '')
    audio.actor(g, type)
    weapon(first ? (query.get('action') ?? 'idle') : pose.action)
  })
  if (initial && pose.type !== initial.toLowerCase())
    element('rv-hint').textContent = tr('当前版本或地图没有加载该单位，已切换至 {0}', g.label(pose.type))
  setPlaying(playing)
  tick = Math.min(span - 0.05, Math.max(0, number('tick', 0)))
  const seek = (value: number) => {
    setPlaying(false)
    tick = (value + span) % span
    draw()
  }
  time.oninput = () => seek(time.valueAsNumber)
  play.onclick = () => setPlaying(!playing)
  button('rv-prev').onclick = () => seek(Math.ceil(tick) - 1)
  button('rv-next').onclick = () => seek(Math.floor(tick) + 1)
  document.addEventListener('keydown', (e) => {
    if (
      e.code !== 'Space' ||
      e.repeat ||
      !(e.target instanceof HTMLElement) ||
      e.target.closest('button,select,input,a')
    )
      return
    e.preventDefault()
    play.click()
  })
  const copy = button('rv-link')
  copy.onclick = async () => {
    const url = link(!playing)
    history.replaceState(null, '', url)
    try {
      await navigator.clipboard.writeText(url.href)
      copy.textContent = tr('已复制链接')
    } catch {
      copy.textContent = tr('请复制地址栏')
    }
    setTimeout(() => {
      copy.textContent = tr('复制预览链接')
    }, 1800)
  }
  const frame = (now: number) => {
    if (playing && !document.hidden) {
      if (previous)
        tick =
          (tick +
            (Math.min(100, now - previous) * playbackRate(g.rules.tickRate, Number(speed.value))) /
              1000) %
          span
      previous = now
      draw()
    }
    requestAnimationFrame(frame)
  }
  new ResizeObserver(draw).observe(stage.canvas)
  draw()
  requestAnimationFrame(frame)
  document.body.dataset.reviewReady = 'yes'
}
