import { record } from '@ra2remake/engine/packages/contracts/data.js'
import { unit, type Fields, type AnimationTrack } from '@ra2remake/view/apps/editor.js'
import type { Preview } from '@ra2remake/view/apps/bridge.js'
import { tr } from '@ra2remake/view/mods/language.js'
import {
  action,
  box,
  climateName,
  dialog,
  el,
  hint,
  input,
  label,
  searchable,
  select,
  type Studio,
} from './editor-ui.js'
import { decodePreview, drawPreview } from './minimap.js'
import { Textures } from './textures.js'

export function mapPreview(hash: string) {
  const root = box('miniMap', hint(tr('正在读取预览…')))
  void fetch('/editor/preview?tool=mod&hash=' + encodeURIComponent(hash))
    .then(async (r) => {
      if (!r.ok) throw Error()
      const data: Preview = await r.json()
      if (!root.isConnected) return
      const base = el('canvas'),
        canvas = el('canvas')
      canvas.width = 800
      canvas.height = 460
      canvas.setAttribute('aria-label', tr('小地图'))
      decodePreview(base, data)
      drawPreview(canvas, base, data)
      root.replaceChildren(canvas)
      if (!data.width) root.append(hint(tr('地图未提供预览图，仅显示出生点。')))
    })
    .catch(() => root.replaceChildren(hint(tr('无法读入预览，请检查地图文件'))))
  return root
}

function query(s: Studio, official: boolean) {
  const q = new URLSearchParams({ tool: 'mod' })
  const { source, pack } = s.history.doc
  if (source) q.set('source', source)
  if (official) q.set('official', '1')
  else for (const id of Object.keys(pack.requires ?? {})) q.append('include', id)
  return q
}
function climate(s: Studio) {
  return select(
    s.catalog.theaters.map((id) => [id, climateName(id)]),
    'temperate',
  )
}
async function media(url: string, body: unknown, signal: AbortSignal) {
  const r = await fetch('/editor/' + url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-RTS-Editor': '1' },
    body: JSON.stringify(body),
    signal,
  })
  if (!r.ok) throw Error()
  return r
}

class PreviewBank extends Textures {
  get catalog() {
    return this.index
  }
  // Use one bounding box for the entire animation, so moving parts don't
  // cause the sprite to jump or rescale on every frame.
  fit(canvas: HTMLCanvasElement, track: AnimationTrack) {
    const c = canvas.getContext('2d')!
    let left = Infinity,
      top = Infinity,
      right = -Infinity,
      bottom = -Infinity
    for (const k of new Set(track.directions.flat())) {
      for (const key of this.index.sequences[k] ?? [k]) {
        const f = this.index.frames[key]
        if (!f) continue
        const [w, h, x, y] = f
        left = Math.min(left, x)
        top = Math.min(top, y)
        right = Math.max(right, x + w)
        bottom = Math.max(bottom, y + h)
      }
    }
    const scale = Math.min(5, (canvas.width - 24) / (right - left), (canvas.height - 24) / (bottom - top))
    return (direction: number, tick: number) => {
      c.clearRect(0, 0, canvas.width, canvas.height)
      c.save()
      c.imageSmoothingEnabled = false
      c.translate(canvas.width / 2, canvas.height / 2)
      c.scale(scale, scale)
      c.translate(-(left + right) / 2, -(top + bottom) / 2)
      for (const key of track.directions[direction]!) this.draw(c, key, 0, 0, 1, tick)
      c.restore()
    }
  }
}

function animation(host: HTMLElement, bank: PreviewBank, tracks: AnimationTrack[], signal: AbortSignal) {
  const canvas = el('canvas'),
    controls = box('stack')
  canvas.width = 400
  canvas.height = 240
  const pose = select(tracks.map((t) => t.name)),
    direction = select([]),
    frame = input(0, 'range', 0)
  let timer = 0,
    playing = true
  const play = action(tr('暂停'), () => {
    playing = !playing
    update()
  })
  controls.append(
    box('row', label(tr('动画'), pose), label(tr('方向'), direction)),
    box('row', play, frame),
  )
  frame.setAttribute('aria-label', tr('帧'))
  host.append(box('motion', canvas, controls))
  if (tracks.some((t) => t.name === 'walk')) pose.value = 'walk'
  let render: ReturnType<PreviewBank['fit']>
  function paint() {
    const t = tracks[pose.selectedIndex]!,
      n = frame.valueAsNumber
    if (t.frames === 1) direction.selectedIndex = n
    render(direction.selectedIndex, n)
    frame.title = String(n + 1) + ' / ' + String(+frame.max + 1)
  }
  function update() {
    window.clearInterval(timer)
    play.textContent = playing ? tr('暂停') : tr('播放')
    paint()
    if (playing && Number(frame.max))
      timer = window.setInterval(() => {
        frame.valueAsNumber = (frame.valueAsNumber + 1) % (+frame.max + 1)
        paint()
      }, 110)
  }
  pose.onchange = () => {
    const t = tracks[pose.selectedIndex]!
    render = bank.fit(canvas, t)
    direction.replaceChildren(...t.directions.map((_, i) => new Option(String(i + 1), String(i))))
    direction.disabled = t.directions.length === 1
    frame.max = String((t.frames === 1 ? t.directions.length : t.frames) - 1)
    frame.value = '0'
    play.disabled = frame.disabled = frame.max === '0'
    update()
  }
  direction.onchange = () => {
    if (tracks[pose.selectedIndex]!.frames === 1) {
      frame.value = direction.value
      playing = false
    }
    update()
  }
  frame.oninput = () => {
    playing = false
    update()
  }
  pose.dispatchEvent(new Event('change'))
  signal.addEventListener('abort', () => window.clearInterval(timer), { once: true })
  return controls
}

export function unitPreview(
  s: Studio,
  read: () => { id: string; row: Fields },
  official = false,
  theater = 'temperate',
) {
  const climateSelect = climate(s),
    body = box('mediaBody'),
    params = query(s, official)
  climateSelect.value = theater
  let request: AbortController | undefined
  const dispose = () => request?.abort()
  async function load() {
    dispose()
    const { signal } = (request = new AbortController())
    body.replaceChildren(hint(tr('正在读取预览…')))
    try {
      const { id, row } = read()
      if (!id) {
        body.replaceChildren(hint(tr('请输入单位 ID')))
        return
      }
      const ref = record(row.appearance) && row.appearance.resource
      const resource = ref && !official ? s.data.presentation['resource:' + ref] : undefined
      const r = await media(
        'actor?' + params,
        { id, row, theater: climateSelect.value, resource },
        signal,
      )
      const bytes = await r.arrayBuffer()
      if (signal.aborted) return
      const bank = new PreviewBank(bytes)
      signal.addEventListener('abort', () => bank.clear(), { once: true })
      const tracks = s.mod!.tracks(bank.catalog, id)
      body.replaceChildren()
      const controls = tracks.length ? animation(body, bank, tracks, signal) : body
      if (!tracks.length) body.append(hint(tr('本地没有可预览的图像。')))
      const clips: [string, string][] = []
      for (const [action, group] of Object.entries(bank.catalog.actors?.[id]?.sounds ?? {})) {
        for (const clip of bank.catalog.sounds?.groups[group]?.clips ?? [])
          clips.push([clip, action + ' · ' + clip.replace(/^sample:/, '')])
      }
      if (clips.length) {
        clips.sort((a, b) => Number(b[1].startsWith('voice')) - Number(a[1].startsWith('voice')))
        const sounds = select(clips),
          audio = el('audio')
        audio.controls = true
        audio.preload = 'none'
        const choose = () => {
          audio.src = '/editor/clip?' + params + '&clip=' + encodeURIComponent(sounds.value)
        }
        sounds.onchange = choose
        choose()
        controls.append(label(tr('语音与音效'), sounds), audio)
        signal.addEventListener(
          'abort',
          () => {
            audio.pause()
            audio.removeAttribute('src')
            audio.load()
          },
          { once: true },
        )
      } else controls.append(hint(tr('本地没有可试听的音频。')))
    } catch {
      if (!signal.aborted) body.replaceChildren(hint(tr('无法读取资源，请检查单位定义和本地文件。')))
    }
  }
  const head = box('row', el('h3', '', tr('资源预览')), climateSelect)
  climateSelect.setAttribute('aria-label', tr('气候'))
  climateSelect.onchange = load
  if (!official) head.append(action(tr('刷新预览'), load))
  void load()
  return { node: box('card mediaPreview', head, body), dispose }
}

type OfficialRow = { id: string; files: string[]; sounds: string[] }
export function officialLibrary(s: Studio, pane: HTMLElement) {
  const theater = climate(s),
    body = box('officialRows'),
    q = query(s, true)
  theater.setAttribute('aria-label', tr('气候'))
  pane.append(
    box(
      'card officialLibrary',
      box('spread', el('h3', '', tr('官方资源 · 只读')), theater),
      hint(tr('按单位列出引用的本地官方文件和音效组。点击条目预览。')),
      body,
    ),
  )
  const units = Object.fromEntries(
    Object.keys(s.data.tables.units ?? {}).map((id) => [id, s.data.presentation[id] ?? {}]),
  )
  let request: AbortController | undefined
  async function load() {
    request?.abort()
    const { signal } = (request = new AbortController())
    body.replaceChildren(hint(tr('正在读取预览…')))
    try {
      const r = await media('official?' + q, { units, theater: theater.value }, signal)
      const rows: OfficialRow[] = await r.json()
      if (signal.aborted) return
      if (!rows.length) {
        body.replaceChildren(hint(tr('未找到引用的本地官方资源。')))
        return
      }
      const v = searchable(
        rows,
        (r) => r.id,
        (r) => [...r.files, ...r.sounds].join(' · '),
        (r) => {
          const p = unitPreview(s, () => ({ id: r.id, row: unit(s.data, r.id) }), true, theater.value)
          const d = dialog(
            tr('官方资源 · 只读') + ' / ' + r.id,
            p.node,
            el('code', '', [...r.files, ...r.sounds].join(' · ')),
          )
          d.addEventListener('close', p.dispose, { once: true })
        },
      )
      body.replaceChildren(box('spread', v.search, v.count), v.list)
    } catch {
      if (!signal.aborted) body.replaceChildren(hint(tr('无法读取资源，请检查单位定义和本地文件。')))
    }
  }
  theater.onchange = load
  void load()
  return () => request?.abort()
}
