import type { Point, Brush } from '@ra2remake/view/apps/editor.js'
import { localTable, tr } from '@ra2remake/view/mods/language.js'
import {
  climateName,
  periodName,
  projectTitle,
  editorMessage,
  action,
  box,
  code,
  dialog,
  el,
  fail,
  hint,
  input,
  label,
  say,
  select,
} from './editor-ui.js'
import { objectJSON } from '@ra2remake/view/apps/editor.js'
import type { Studio } from './editor-ui.js'
import { Textures, colors as teams } from './textures.js'
import { objectLibrary, cellItems } from './editor-objects.js'

const colors: Record<string, string> = {
  g: '#718b57',
  s: '#a28c5a',
  r: '#aaa696',
  a: '#bcb082',
  w: '#32789c',
  b: '#635e55',
  j: '#ae8258',
  f: '#625451',
  x: '#182430',
}
const surfaces = localTable(
  (): Record<string, string> => ({
    g: tr('平地'),
    s: tr('粗糙地'),
    w: tr('水域'),
    a: tr('海岸'),
    r: tr('道路'),
    b: tr('岩石'),
    f: tr('铁路'),
    j: tr('桥梁'),
    x: tr('界外'),
  }),
)
const items = localTable(
  (): Record<string, [string, string]> => ({
    inspect: [tr('选取'), '#ffffff'],
    erase: [tr('清空物品'), '#ff9384'],
    ore: [tr('矿石'), '#f1bc43'],
    gem: [tr('宝石'), '#ef8ed5'],
    mine: [tr('矿柱'), '#ffe3a2'],
    tree: [tr('树木'), '#34704f'],
    unit: [tr('单位'), '#eb8252'],
    start: [tr('出生点'), '#8ff4e1'],
    'remove-start': [tr('移除起点'), '#cc6262'],
    zone: [tr('触发区'), '#ed83ff'],
    level: [tr('高度'), '#a8c7cd'],
    decor: [tr('装饰物'), '#f6d4bc'],
  }),
)
export function terrain(s: Studio, desk: HTMLElement) {
  const doc = s.history.doc,
    m = doc.map!,
    { field: f, landscape: l } = m,
    kit = s.map!
  const left = el('aside'),
    stage = el('section', 'stage'),
    right = el('aside', 'inspector')
  const canvas = el('canvas'),
    c = canvas.getContext('2d')!,
    mini = el('canvas', 'minimap'),
    mc = mini.getContext('2d')!
  canvas.id = 'mapCanvas'
  canvas.setAttribute('aria-label', tr('地图画布'))
  const still = el('canvas')
  const backing = still.getContext('2d')!
  const hud = box('hud'),
    percent = el('span'),
    info = el('output')
  info.id = 'cellInfo'
  const options = box('stack'),
    brushes = box('two tools'),
    terrain = box('two tools')
  const size = input(1, 'number', 1, 16),
    amount = input(10, 'number', 1, 11),
    level = input(0, 'number', 0, 31),
    hp = input(256, 'number', 1, 256)
  const unit = input(s.selection.unit ?? Object.keys(s.data.tables.units ?? {})[0] ?? '')
  unit.setAttribute('list', 'units')
  const object = input(s.selection.decoration ?? 'tree01'),
    zone = input('zone1'),
    slot = select([]),
    tile = select([])
  const color = (key: string) =>
    key === 'g'
      ? ((
          {
            snow: '#c2d4db',
            desert: '#bc9e71',
            urban: '#79867b',
            newurban: '#79867b',
            lunar: '#888397',
          } as Record<string, string>
        )[l.theater] ?? colors.g!)
      : (colors[key] ?? '#668168')
  let tool = s.selection.brush ?? 'inspect',
    scale = 1,
    base = 1,
    ox = 0,
    oy = 0,
    active = false,
    pan = false,
    sx = 0,
    sy = 0,
    grid = true
  let hover: Point | undefined, anchor: Point | undefined
  const points = new Map<number, number>()
  const a = l.surface
  for (let i = 0; i < a.length; i += 5) points.set(a[i]! + 512 * a[i + 1]!, i)
  function choose(id: string) {
    tool = s.selection.brush = id
    for (const b of left.querySelectorAll('button[data-tool]'))
      b.classList.toggle('active', b.getAttribute('data-tool') === tool)
    options.replaceChildren()
    if (['start', 'unit'].includes(tool)) {
      const previous = slot.value
      slot.replaceChildren(...f.starts.map((_, i) => new Option(tr('出生点 {0}', i + 1), String(i + 1))))
      if (tool === 'unit') slot.prepend(new Option(tr('中立单位'), '0'))
      if (tool === 'start' && f.starts.length < 16)
        slot.add(new Option(tr('新增 {0}', f.starts.length + 1), String(f.starts.length + 1)))
      slot.value =
        tool === 'start'
          ? String(Math.min(16, f.starts.length + 1))
          : previous && +previous <= f.starts.length
            ? previous
            : '0'
      options.append(label(tool === 'unit' ? tr('所属玩家') : tr('放置或移动'), slot))
    }
    if (tool === 'unit')
      options.append(
        ...(s.selection.library === 'on'
          ? [el('strong', 'pickedId', unit.value)]
          : [label(tr('单位 ID'), unit)]),
        label(tr('生命比例（1 到 256）'), hp),
        action(tr('查看单位定义'), () => {
          s.selection.units = unit.value
          delete s.selection['filter:units']
          s.go('units')
        }),
      )
    if (tool === 'decor') options.append(label(tr('地表资源名'), object))
    if (['tree', 'mine', 'bridge'].includes(tool) && s.selection.decoration)
      options.append(el('strong', 'pickedId', s.selection.decoration))
    if (tool === 'zone') options.append(label(tr('区域 ID'), zone))
    if (tool === 'level') options.append(label(tr('海拔'), level))
    if (tool === 'ore' || tool === 'gem') options.append(label(tr('每格储量'), amount))
    if (tool.startsWith('tile-')) {
      const all = s.tiles[l.theater] ?? []
      tile.replaceChildren(
        new Option(tr('自动选择'), ''),
        ...all
          .filter((t) => t[2] === tool.slice(5))
          .map(([id, sub, , file]) => new Option(file + ' · ' + id + '/' + sub, id + ':' + sub)),
      )
      options.append(label(tr('地表图块'), tile))
    }
    if (tool.startsWith('tile-') || ['level', 'ore', 'gem', 'erase'].includes(tool))
      options.append(label(tr('笔刷半径（格）'), size))
  }
  function toolButton(id: string, text: string, tint: string) {
    const b = action(
        text,
        () => {
          delete s.selection.decoration
          delete s.selection.choice
          choose(id)
        },
        'tool',
      ),
      swatch = el('span')
    swatch.style.background = tint
    b.prepend(swatch)
    b.setAttribute('data-tool', id)
    return b
  }
  for (const code of Object.keys(s.data.tables.terrain ?? {}))
    terrain.append(toolButton('tile-' + code, surfaces[code] ?? code, color(code)))
  for (const [id, [text, tint]] of Object.entries(items)) brushes.append(toolButton(id, text, tint))
  const paints = box('', el('h3', '', tr('地形画笔')), terrain, el('h3', '', tr('地图对象')), brushes)
  const paintTab = action(tr('画笔'), () => toggle(false)),
    objectTab = action(tr('物件库'), () => toggle(true))
  const inspect = action(tr('选取'), () => {
    choose('inspect')
    delete s.selection.choice
    library.querySelector('.active')?.classList.remove('active')
  })
  const library = objectLibrary(s, (row) => {
    if (row.kind === 'unit') unit.value = s.selection.unit = row.id
    if (row.decoration) object.value = s.selection.decoration = row.decoration
    else delete s.selection.decoration
    choose(row.kind)
    say(tr('已选择 {0}，点击地图放置', row.id))
  })
  function toggle(open: boolean) {
    s.selection.library = open ? 'on' : 'off'
    paintTab.classList.toggle('active', !open)
    objectTab.classList.toggle('active', open)
    left.classList.toggle('libraryOpen', open)
    left.replaceChildren(
      box('two tools', paintTab, objectTab),
      ...(open ? [inspect, options, library] : [paints, options]),
    )
    choose(tool)
  }
  toggle(s.selection.library === 'on')
  const detail = el('div')
  const project = (p: Point) => kit.project(l.width, p)
  const coord = (p: Point) => {
    const q = project(p)
    return { x: ox + q.x * scale, y: oy + (q.y * scale) / 2 }
  }
  function sample(p: Point) {
    const index = points.get(p.x + p.y * 512)
    if (index === undefined || p.x < 0 || p.y < 0 || p.x >= f.tiles.length || p.y >= f.tiles.length) {
      info.textContent = tr('界外')
      return
    }
    const same = (o: Point) => o.x === p.x && o.y === p.y
    const unit = [...f.structures, ...f.civilians].find(same)
    const start = f.starts.findIndex(same)
    const deposit = f.fields.find(same),
      decor = l.decorations.find(same)
    info.textContent = [
      'X ' + p.x + '   Y ' + p.y + '   Z ' + parseInt(f.levels[p.y]![p.x]!, 32),
      (surfaces[f.tiles[p.y]![p.x]!] ?? f.tiles[p.y]![p.x]) +
        ' · ' +
        tr('图块 {0}/{1}', a[index + 3], a[index + 4]),
      start >= 0 ? tr('出生点 {0}', start + 1) : '',
      unit
        ? unit.type + ' · ' + (unit.slot === undefined ? tr('中立') : tr('玩家 {0}', unit.slot + 1))
        : '',
      deposit ? (deposit.kind === 'ore' ? tr('矿石') : tr('宝石')) + ' × ' + (deposit.amount - 1) : '',
      decor?.name,
    ]
      .filter(Boolean)
      .join('\n')
  }
  const stats = () => {
    detail.replaceChildren(
      el('h2', '', projectTitle(doc, s.catalog)),
      hint(
        l.width +
          ' × ' +
          l.height +
          '  ·  ' +
          climateName(l.theater) +
          '  ·  ' +
          periodName(l.lighting.period),
      ),
      box(
        'pills',
        el('span', 'badge', tr('玩家数：{0}', f.starts.length)),
        el('span', 'badge', tr('矿格：{0}', f.fields.length)),
        el('span', 'badge', tr('单位：{0}', f.civilians.length + f.structures.length)),
      ),
    )
    const p = kit.preview(m)
    mini.width = p.width
    mini.height = p.height
    const image = mc.createImageData(p.width, p.height),
      raw = atob(p.rgb)
    for (let i = 0; i < raw.length / 3; i++) {
      for (let j = 0; j < 3; j++) image.data[i * 4 + j] = raw.charCodeAt(i * 3 + j)
      image.data[i * 4 + 3] = 255
    }
    mc.putImageData(image, 0, 0)
    mc.fillStyle = '#fff'
    for (const point of p.markers) mc.fillRect(point.x * p.width - 2, point.y * p.height - 2, 4, 4)
  }
  const x = input(s.point.x, 'number'),
    y = input(s.point.y, 'number')
  const selection = cellItems(s, afterEdit, editCell)
  function afterEdit(p: Point) {
    // Failed edits roll History back to a fresh document. A corrected form
    // can still submit, but its old canvas now points to the previous copy.
    if (m !== s.history.doc.map) {
      s.point = p
      s.refresh()
      return
    }
    focus(p)
    if (tool === 'unit' || tool === 'start') choose(tool)
    void updateTextures()
    stats()
    draw()
  }
  function focus(p: Point) {
    selection.redraw(p)
    s.point = p
    x.value = String(p.x)
    y.value = String(p.y)
    sample(p)
  }
  function editCell(pos: Point = s.point) {
    const area = code(kit.objects(s.history.doc.map!, pos))
    area.style.height = '44vh'
    const d = dialog(
      tr('格子 {0}, {1}', pos.x, pos.y),
      hint(
        tr(
          'structures 为建筑，civilians 为移动单位。slot 从 0 开始对应出生点，省略表示中立。保留 sourceId 和 tag 可维持导入事件的关联。',
        ),
      ),
      area,
      action(
        tr('应用物件修改'),
        () => {
          s.change((doc) => kit.editObjects(doc, pos, objectJSON(area.value)), false)
          d.close()
          afterEdit(pos)
        },
        'primary',
      ),
    )
  }
  right.append(
    detail,
    mini,
    action(tr('地图设置'), () => s.go('project')),
    el('hr'),
    box(
      'spread',
      el('h3', '', tr('当前格')),
      action(tr('编辑 JSON'), () => editCell()),
    ),
    info,
    selection.wrap,
    box('row', label('X', x), label('Y', y)),
    box(
      'row',
      action(tr('定位'), () => {
        const p = { x: +x.value, y: +y.value }
        focus(p)
        center(p)
      }),
      action(tr('放置'), () => commit([{ x: +x.value, y: +y.value }])),
    ),
    el('hr'),
    action(tr('在此添加触发器'), () => {
      s.selection.tabletriggers = 'triggers'
      s.selection.spawnTrigger = 'yes'
      s.go('triggers')
    }),
    el('hr'),
    hint(tr('单击使用笔刷，左键拖动框选填充，松开后可一次撤销。右键或中键平移，滚轮缩放。')),
  )
  stats()
  focus(s.point)
  function center(p: Point) {
    const q = project(p)
    ox = canvas.clientWidth / 2 - q.x * scale
    oy = canvas.clientHeight / 2 - (q.y * scale) / 2
    draw()
  }
  mini.onclick = (e) => {
    const [left, top, cols, rows] = l.bounds as [number, number, number, number]
    const k = Math.min(mini.clientWidth / mini.width, mini.clientHeight / mini.height)
    center(
      kit.locate(l.width, {
        x: left * 2 + cols + (e.offsetX - mini.clientWidth / 2) / k,
        y: top * 2 + rows + (e.offsetY - mini.clientHeight / 2) / k,
      }),
    )
  }
  function commit(ps: Point[], end?: Point) {
    if (!ps.length) {
      draw(false)
      return
    }
    const p = end ?? ps.at(-1)!
    focus(p)
    if (tool === 'inspect') {
      draw()
      return
    }
    const value =
      tool === 'unit'
        ? unit.value
        : tool === 'zone'
          ? zone.value
          : tool === 'decor'
            ? object.value
            : tool.slice(5)
    const [id, sub] = tile.value.split(':')
    const brush: Brush = {
      kind: tool.startsWith('tile-') ? 'terrain' : tool,
      value,
      // A drag has an explicit footprint. Brush radius applies to clicks only.
      size: end ? 1 : +size.value,
      slot: +slot.value,
      amount: +amount.value,
      hp: +hp.value,
      level: +level.value,
      ...(['tree', 'mine', 'bridge'].includes(tool) && s.selection.decoration
        ? { decoration: s.selection.decoration }
        : {}),
      ...(id ? { tile: +id, sub: Number(sub) } : {}),
    }
    try {
      s.change((d) => kit.paint(d, s.data, s.palette, ps, brush), false)
      if (tool === 'remove-start') choose(tool)
      if (tool === 'unit') s.selection.unit = unit.value
      afterEdit(p)
      say(tr('已更新地图 · {0}, {1}', p.x, p.y))
    } catch (e) {
      s.refresh()
      fail(e)
    }
  }
  function diamond(x: number, y: number, size: number) {
    c.beginPath()
    c.moveTo(x - size, y)
    c.lineTo(x, y - size / 2)
    c.lineTo(x + size, y)
    c.lineTo(x, y + size / 2)
    c.closePath()
  }
  let textures: Textures | undefined,
    request = '',
    pending: AbortController | undefined
  let textured = s.selection.textured !== 'off'
  const viewMode = action(tr('读取贴图…'), () => {
    textured = !textured
    s.selection.textured = textured ? 'on' : 'off'
    viewMode.textContent = textured ? tr('查看通行') : tr('查看贴图')
    draw()
  })
  viewMode.disabled = true
  async function updateTextures() {
    const body = JSON.stringify(kit.groundRequest(doc, s.palette, s.data))
    if (body === request) return
    request = body
    pending?.abort()
    const ctrl = (pending = new AbortController())
    try {
      const result = await fetch('/editor/ground?tool=map', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-RTS-Editor': '1' },
        signal: ctrl.signal,
        body,
      })
      if (!result.ok) throw Error((await result.json()).error)
      const buffer = await result.arrayBuffer()
      if (ctrl.signal.aborted) return
      const bank = new Textures(buffer, teams, l.lighting)
      if (!bank.exists('tile:0:0')) throw Error(tr('当前气候的本地资源不完整'))
      textures?.clear()
      textures = bank
      viewMode.disabled = false
      viewMode.textContent = textured ? tr('查看通行') : tr('查看贴图')
      draw()
    } catch (error) {
      if (ctrl.signal.aborted) return
      if (!textures) viewMode.textContent = tr('仅通行图')
      viewMode.title = editorMessage(error)
    }
  }
  const buildings: { key: string; x: number; y: number; item: Point }[] = []
  function baseLayer() {
    const ground = textured ? textures : undefined
    const ratio = scale / 30
    const width = canvas.clientWidth,
      height = canvas.clientHeight
    c.clearRect(0, 0, width, height)
    percent.textContent = Math.round((scale / base) * 100) + '%'
    for (let i = 0; i < a.length; i += 5) {
      const x = a[i]!,
        y = a[i + 1]!,
        px = ox + (x - y + l.width - 1) * scale,
        py = oy + ((x + y - l.width - 1) * scale) / 2
      if (px < -scale || px > width + scale || py < -scale || py > height + scale) continue
      const v = f.tiles[y]?.[x] ?? 'x'
      c.fillStyle = color(v)
      diamond(px, py, scale + 0.65)
      c.fill()
      const z = parseInt(f.levels[y]?.[x] ?? '0', 32)
      // Keep the brush projection flat even on raised land. Height is
      // encoded by lighting, so selection and grid lines always coincide.
      const key = 'tile:' + a[i + 3] + ':' + a[i + 4]
      if (ground && v !== 'x' && ground.exists(key)) {
        c.save()
        c.translate(px, py)
        c.scale(ratio, ratio)
        ground.draw(c, key, 0, 0, 0, (x * 31 + y * 127 + x * y * 11) % 97, z)
        c.restore()
      } else {
        c.fillStyle = 'rgba(0,0,0,' + ((x * 139 + y * 173) % 7) * 0.009 + ')'
        c.fill()
      }
      if (z && !ground) {
        c.fillStyle = 'rgba(245,239,194,' + Math.min(0.5, z * 0.034) + ')'
        c.fill()
      }
      if (grid && scale > 5) {
        c.strokeStyle = '#0c161c38'
        c.lineWidth = 0.65
        c.stroke()
      }
    }
    function dots(rows: Point[], tint: string, r: number, square = false) {
      for (const item of rows) {
        const { x, y } = coord(item)
        if (x < 0 || y < 0 || x > width || y > height) continue
        c.fillStyle = tint
        const d = Math.max(1, scale * r)
        if (square) c.fillRect(x - d, y - d, d * 2, d * 2)
        else {
          c.beginPath()
          c.arc(x, y, d, 0, Math.PI * 2)
          c.fill()
        }
      }
    }
    const sprite = (p: Point, key: string) => {
      if (!ground?.exists(key)) return false
      const { x, y } = coord(p)
      if (x < -scale * 4 || y < -scale * 4 || x > width + scale * 4 || y > height + scale * 4) return true
      c.save()
      // Bridge sprites include the rise above their foundation. The editor
      // projects a flat picking grid, so put the roadway back over its cells.
      const lift = /^decor:bridgeb?[12]:/.test(key) ? 2 * scale : 0
      c.translate(x, y + lift)
      c.scale(ratio, ratio)
      ground.draw(c, key, 0, 0)
      c.restore()
      return true
    }
    const drawn = new Set<number>()
    for (const item of l.decorations) {
      const key = 'decor:' + item.name + ':' + item.frame
      if (sprite(item, key)) drawn.add(item.x + 512 * item.y)
      else dots([item], '#394230', 0.23)
    }
    const unsprited = (v: Point) => !drawn.has(v.x + 512 * v.y)
    dots(f.obstacles.filter(unsprited), '#234e39', 0.32)
    for (const item of f.fields) {
      const key =
        item.kind + ':' + ((item.x * 17 + item.y) % 6) + ':' + Math.max(0, Math.min(11, item.amount - 1))
      if (scale < 8 || !sprite(item, key))
        dots([item], item.kind === 'gem' ? '#f287e1' : '#ffe073', 0.18 + item.amount / 54)
    }
    dots(f.mines.filter(unsprited), '#e67a2e', 0.48, true)
    buildings.length = 0
    const visible = new Set<Point>()
    for (const item of [...f.structures].sort((a, b) => a.x + a.y - b.x - b.y)) {
      const name = 'actor:' + item.type
      if (!ground || scale < 8 || !ground.exists(name)) {
        dots([item], '#252825', 0.92, true)
        dots([item], item.slot === undefined ? '#d79051' : teams[item.slot + 1]!, 0.73, true)
        continue
      }
      visible.add(item)
      const { x, y } = coord(item)
      if (x < -scale * 12 || x > width + scale * 12 || y < -scale * 12 || y > height + scale * 12)
        continue
      const owner = item.slot === undefined ? 0 : item.slot + 1
      const damaged = item.hp <= 128 && ground.exists(name + ':damaged')
      const layers = [
        ':base',
        ':shadow',
        '',
        ':back',
        ':front',
        ':charge',
        ...(ground.actor(item.type)?.layerOrder ?? []).map((v) => ':' + v),
        ':turret:0',
        ':barrel:0',
      ]
      c.save()
      c.translate(x, y)
      c.scale(ratio, ratio)
      for (const layer of layers) {
        const normal = name + layer
        const alt = layer === ':shadow' ? name + ':damaged:shadow' : normal + ':damaged'
        const key = damaged && ground.exists(alt) ? alt : normal
        if (!ground.exists(key)) continue
        ground.draw(c, key, 0, 0, owner)
        if (layer !== ':shadow') buildings.push({ key, x, y, item })
      }
      c.restore()
    }
    for (const item of f.civilians)
      dots([item], item.slot === undefined ? '#ffb179' : teams[item.slot + 1]!, 0.53)
    dots(Object.values(f.zones ?? {}) as Point[], '#fb77f7', 0.4, true)
    if (scale >= 13) {
      c.font = '11px Consolas'
      c.textAlign = 'center'
      for (const item of [...f.structures, ...f.civilians]) {
        if (visible.has(item)) continue
        const { x, y } = coord(item)
        c.fillStyle = '#102127ed'
        const text = (item.slot !== undefined ? 'P' + (item.slot + 1) + ' ' : '') + item.type
        const w = c.measureText(text).width + 6
        c.fillRect(x - w / 2, y - 16, w, 14)
        c.fillStyle = '#fff'
        c.fillText(text, x, y - 5)
      }
    }
    for (const [i, item] of f.starts.entries()) {
      const { x, y } = coord(item)
      c.beginPath()
      c.arc(x, y, 12, 0, Math.PI * 2)
      c.fillStyle = '#0b2a2c'
      c.fill()
      c.lineWidth = 2
      c.strokeStyle = '#9effe6'
      c.stroke()
      c.fillStyle = 'white'
      c.textAlign = 'center'
      c.font = 'bold 13px Consolas'
      c.fillText(String(i + 1), x, y + 4)
    }
  }
  function draw(repaint = true) {
    // During pointer motion, redraw just the marquee and selection on top
    // of a cached scene, even on a 16-player map.
    if (repaint) {
      baseLayer()
      backing.clearRect(0, 0, still.width, still.height)
      backing.drawImage(canvas, 0, 0)
    } else {
      c.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight)
      c.drawImage(still, 0, 0, canvas.clientWidth, canvas.clientHeight)
    }
    c.strokeStyle = '#fff'
    c.lineWidth = 1.8
    if (anchor && hover && (anchor.x !== hover.x || anchor.y !== hover.y)) {
      const a = coord(anchor),
        b = coord(hover)
      // Pad by half the spacing between projected cell centers, including
      // for a one-row or one-column selection.
      const x = Math.min(a.x, b.x) - scale / 2,
        y = Math.min(a.y, b.y) - scale / 4
      const width = Math.abs(b.x - a.x) + scale,
        height = Math.abs(b.y - a.y) + scale / 2
      c.fillStyle = '#64dabb40'
      c.fillRect(x, y, width, height)
      c.strokeRect(x, y, width, height)
    }
    for (const p of [s.point, ...(hover ? [hover] : [])]) {
      const { x, y } = coord(p)
      diamond(x, y, f.starts.some((v) => v.x === p.x && v.y === p.y) ? Math.max(28, scale) : scale)
      c.stroke()
    }
  }
  function fit() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight,
      k = window.devicePixelRatio
    canvas.width = Math.round(w * k)
    canvas.height = Math.round(h * k)
    still.width = canvas.width
    still.height = canvas.height
    c.setTransform(k, 0, 0, k, 0, 0)
    scale = base = Math.min((w - 24) / (l.width * 2), (h - 20) / l.height)
    ox = w / 2 - (l.width - 1) * scale
    oy = h / 2 - (l.height * scale) / 2
    draw()
  }
  function zoom(factor: number, x = canvas.clientWidth / 2, y = canvas.clientHeight / 2) {
    const next = Math.min(Math.max(64, base), Math.max(base * 0.5, scale * factor))
    ox = x + ((ox - x) * next) / scale
    oy = y + ((oy - y) * next) / scale
    scale = next
    draw()
  }
  const zoomBar = box(
    'zoom',
    viewMode,
    action(tr('网格'), () => {
      grid = !grid
      draw()
    }),
    action('−', () => zoom(0.8)),
    percent,
    action('+', () => zoom(1.25)),
    action(tr('适应'), fit),
  )
  stage.append(canvas, hud, zoomBar)
  desk.append(left, stage, right)
  const at = (e: PointerEvent) => {
    if (tool === 'inspect' && textures) {
      const hit = buildings.findLast((b) =>
        textures!.opaque(b.key, ((e.offsetX - b.x) * 30) / scale, ((e.offsetY - b.y) * 30) / scale),
      )
      if (hit) return { x: hit.item.x, y: hit.item.y }
    }
    return kit.locate(l.width, { x: (e.offsetX - ox) / scale, y: ((e.offsetY - oy) * 2) / scale })
  }
  canvas.ondblclick = () => {
    if (tool !== 'inspect') return
    const item = kit.placedAt(m, s.data, s.point)[0]
    if (item) selection.edit(item)
  }
  canvas.oncontextmenu = (e) => e.preventDefault()
  canvas.onwheel = (e) => {
    e.preventDefault()
    zoom(e.deltaY < 0 ? 1.16 : 1 / 1.16, e.offsetX, e.offsetY)
  }
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId)
    pan = e.button !== 0
    active = true
    sx = e.clientX
    sy = e.clientY
    hover = at(e)
    anchor = pan || ['inspect', 'start', 'zone'].includes(tool) ? undefined : hover
    draw(false)
  }
  canvas.onpointermove = (e) => {
    if (active && pan) {
      ox += e.clientX - sx
      oy += e.clientY - sy
      sx = e.clientX
      sy = e.clientY
    }
    hover = at(e)
    hud.textContent =
      'X ' +
      hover.x +
      '   Y ' +
      hover.y +
      '   /   ' +
      (surfaces[f.tiles[hover.y]?.[hover.x] ?? 'x'] ?? '')
    draw(active && pan)
  }
  canvas.onpointerup = (event) => {
    if (!active) return
    active = false
    const start = anchor
    anchor = undefined
    if (pan) return
    const end = (hover = at(event))
    if (start && (start.x !== end.x || start.y !== end.y)) commit(kit.boxCells(m, start, end), end)
    else commit([end])
  }
  canvas.onpointercancel = () => {
    active = false
    anchor = undefined
    hover = undefined
    draw(false)
  }
  const observer = new ResizeObserver(fit)
  observer.observe(stage)
  fit()
  void updateTextures()
  return () => {
    observer.disconnect()
    pending?.abort()
    textures?.clear()
  }
}
