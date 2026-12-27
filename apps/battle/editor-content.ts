import { validateLobby, type LobbyRules, teamLimit } from '@ra2remake/engine/apps/lobby.js'
import { language, tr } from '@ra2remake/view/mods/language.js'
import { mapTitle } from './captions.js'
import {
  current,
  validateContent,
  readJSON,
  objectJSON,
  resource,
  remove,
} from '@ra2remake/view/apps/editor.js'
import type { Fields, MapData, Pack, Section } from '@ra2remake/view/apps/editor.js'
import { check, identifier, record } from '@ra2remake/engine/packages/contracts/data.js'
import {
  action,
  climateName,
  periodName,
  editorMessage,
  box,
  code,
  dialog,
  download,
  editPane,
  el,
  fail,
  hint,
  input,
  label,
  say,
  searchable,
  select,
} from './editor-ui.js'
import type { Studio } from './editor-ui.js'
import { records } from './editor-records.js'
import { mapPreview, officialLibrary } from './editor-preview.js'

function seatEditor(field: MapData['field'], bar: HTMLElement) {
  const rules = field.lobby ?? {},
    count = field.starts.length
  const details = el('details')
  const min = input(rules.minPlayers ?? '', 'number', 1, count)
  const max = input(rules.maxPlayers ?? '', 'number', 1, count)
  const external = input('', 'checkbox')
  external.checked = !!rules.disableBots
  details.append(
    el('summary', '', tr('开局人数与席位限制')),
    box(
      'grid',
      label(tr('最少人数'), min),
      label(tr('最多人数'), max),
      label(tr('禁用外部 BOT'), external),
    ),
    hint(
      tr('留空允许玩家选择。人数上下限相同即固定人数。禁用外部 BOT 后仍可在 BOT 面板添加本图专属策略。'),
    ),
  )
  const table = el('table', 'seatRules')
  const header = el('tr')
  for (const text of [tr('席位'), tr('国家 ID'), tr('颜色'), tr('队伍'), tr('位置')])
    header.append(el('th', '', text))
  table.append(header)
  const choice = (limit: number, value?: number, start = 1) =>
    select(
      [['', '—'], ...Array.from({ length: limit - start + 1 }, (_, n) => String(n + start))],
      String(value ?? ''),
    )
  const rows = Array.from({ length: count }, (_, i) => {
    const rule = rules.seats?.[i]
    const country = input(rule?.country ?? '')
    country.placeholder = 'americans'
    const color = choice(16, rule?.color),
      team = choice(teamLimit, rule?.team, 0),
      position = choice(count, rule?.position)
    const row = el('tr')
    row.append(el('th', '', String(i + 1)))
    for (const control of [country, color, team, position]) {
      const cell = el('td')
      cell.append(control)
      row.append(cell)
    }
    table.append(row)
    return { country, color, position, team }
  })
  details.append(table, hint(tr('颜色和出生位置从 1 开始编号。队伍 0 表示不组队。')))
  bar.append(details)
  return (target: MapData['field']) => {
    // Keep authored scenario restrictions outside the simple seat form.
    const policy: LobbyRules = { ...rules }
    delete policy.minPlayers
    delete policy.maxPlayers
    delete policy.disableBots
    delete policy.seats
    if (min.value) policy.minPlayers = Number(min.value)
    if (max.value) policy.maxPlayers = Number(max.value)
    if (external.checked) policy.disableBots = true
    const seats = rows.map(({ country, color, position, team }, i) => ({
      ...(rules.seats?.[i]?.bot ? { bot: rules.seats[i]!.bot! } : {}),
      ...(country.value.trim() ? { country: country.value.trim().toLowerCase() } : {}),
      ...(color.value ? { color: Number(color.value) } : {}),
      ...(team.value ? { team: Number(team.value) } : {}),
      ...(position.value ? { position: Number(position.value) } : {}),
    }))
    while (seats.length && !Object.keys(seats.at(-1)!).length) seats.pop()
    if (seats.length) policy.seats = seats
    validateLobby(policy, target.starts.length)
    if (Object.keys(policy).length) target.lobby = policy
    else delete target.lobby
  }
}
function properties(s: Studio, desk: HTMLElement) {
  const doc = s.history.doc,
    m = doc.map,
    pack = doc.pack
  const pane = editPane(
    desk,
    m ? tr('地图设置') : tr('MOD 概览'),
    m
      ? tr('保存时写入用户地图库，原始地图保持不变。')
      : s.catalog.developer
        ? tr('工作区模式 · 导出时可选择覆盖本地 MOD。')
        : tr('当前安装仅可导出到用户目录。'),
  )
  const name = input(m?.name ?? doc.name)
  const bar = box('card hero', el('h3', '', m ? tr('地图信息') : tr('包信息')))
  const stats = box('grid')
  for (const [title, count] of [
    [tr('单位'), Object.keys(pack.definitions?.units ?? {}).length],
    [tr('规则补丁'), pack.patches?.length ?? 0],
    [tr('资源'), Object.keys(pack.presentation ?? {}).filter((k) => k.startsWith('resource:')).length],
    [tr('事件'), Object.keys(pack.definitions?.events ?? {}).length],
    ['BOT', Object.keys(pack.definitions?.controllers ?? {}).length + (doc.native?.length ?? 0)],
    [m ? tr('出生点') : tr('地图'), m?.field.starts.length ?? doc.maps.length],
  ] as const)
    stats.append(box('card', el('b', 'metric', String(count)), el('small', '', title)))
  pane.append(stats, bar)
  let save: (factor?: [number, number]) => void | boolean
  if (m) {
    const l = m.landscape,
      title = input(m.title),
      width = input(l.width, 'number', 4, 400),
      height = input(l.height, 'number', 4, 400)
    const theater = select(
      s.catalog.theaters.map((id) => [id, climateName(id)]),
      l.theater,
    )
    const period = select([
      ['', tr('保留原始光照')],
      ['dawn', tr('黎明')],
      ['day', tr('白昼')],
      ['dusk', tr('黄昏')],
      ['night', tr('夜晚')],
    ])
    const clock = input('', 'time'),
      modes = input(m.modes.join(',')),
      grow = select(
        [
          ['yes', tr('开启')],
          ['no', tr('不再生')],
        ],
        m.field.grow ? 'yes' : 'no',
      )
    bar.append(
      box('row', label(tr('地图标题'), title), label(tr('内部名称'), name)),
      box('grid', label(tr('宽度'), width), label(tr('高度'), height), label(tr('气候'), theater)),
      box(
        'grid',
        label(tr('光照 · {0}', periodName(l.lighting.period)), period),
        label(tr('指定时间（优先）'), clock),
        label(tr('矿石再生'), grow),
      ),
      label(tr('模式标签（逗号分隔）'), modes),
      hint(tr('切换气候将按地形匹配新图块。缩小地图会裁剪边缘物件，可用撤销恢复。')),
    )
    const local = code({
      ...(m.field.front ? { front: m.field.front } : {}),
      edits: m.field.edits ?? [],
      diplomacy: m.field.diplomacy ?? {},
      overrides: m.field.overrides ?? {},
      grants: m.field.grants,
    })
    const more = el('details')
    more.append(el('summary', '', tr('地图局部规则、外交与归属')), local)
    bar.append(more)
    const saveSeats = seatEditor(m.field, bar)
    const horizontal = input(2, 'number', 1, 100),
      vertical = input(2, 'number', 1, 100)
    const preview = el('strong')
    function target() {
      const w = +width.value * +horizontal.value,
        h = +height.value * +vertical.value
      preview.textContent = w + ' × ' + h
      preview.className = w + h >= 512 || w > 400 || h > 400 ? 'danger' : 'metric'
    }
    for (const i of [width, height, horizontal, vertical]) i.oninput = target
    target()
    pane.append(
      box(
        'card',
        el('h2', '', tr('倍数扩大')),
        hint(
          tr('按上方尺寸逐格复制地形、树木和矿石。单位、矿柱和出生点各保留一份。宽高之和须小于 512。'),
        ),
        box(
          'row',
          label(tr('宽度倍数'), horizontal),
          label(tr('高度倍数'), vertical),
          preview,
          action(tr('应用倍数扩大'), () => {
            if (save([+horizontal.value, +vertical.value]) !== false) say(tr('设置已应用'))
          }),
        ),
      ),
    )
    save = (factor) => {
      const data = objectJSON(local.value)
      check(
        Array.isArray(data.edits) &&
          record(data.diplomacy) &&
          record(data.overrides) &&
          record(data.grants),
        'INVALID_MAP_RULES',
      )
      const lost = s.map!.clippedStarts(s.history.doc, +width.value, +height.value)
      if (
        lost.length &&
        !confirm(
          tr(
            '调整后将移除出生点 {0}，剩余出生点会重新编号，被移除玩家的单位将转为中立。继续吗？',
            lost.join(', '),
          ),
        )
      )
        return false
      s.change((d) => {
        const a = d.map!
        if (data.front === undefined) delete a.field.front
        else {
          check(record(data.front), 'INVALID_FRONT')
          a.field.front = data.front as Fields
        }
        Object.assign(a.field, {
          edits: data.edits,
          diplomacy: data.diplomacy,
          overrides: data.overrides,
          grants: data.grants,
        })
        if (+width.value !== a.landscape.width || +height.value !== a.landscape.height)
          s.map!.resize(d, +width.value, +height.value, true)
        if (factor) s.map!.expand(d, ...factor, current(d.pack, s.ref))
        if (theater.value !== a.landscape.theater || period.value || clock.value)
          s.map!.climate(d, s.palette, theater.value, clock.value || period.value)
        a.name = d.name = name.value.trim()
        a.title = title.value.trim()
        saveSeats(a.field)
        a.modes = modes.value.split(',').map((v) => identifier(v.trim()))
        a.field.grow = grow.value === 'yes'
        if (factor || lost.length)
          s.point = a.field.starts[0] ?? s.map!.locate(a.landscape.width, { x: 0, y: 0 })
      })
      return true
    }
  } else {
    const id = input(pack.id),
      version = input(pack.version),
      requires = code(pack.requires ?? {}),
      after = input(pack.loadAfter?.join(',') ?? ''),
      conflicts = input(pack.conflicts?.join(',') ?? '')

    const view = select(
      [
        ['simulation', tr('游戏内容')],
        ['appearance', tr('仅外观')],
      ],
      pack.viewOnly ? 'appearance' : 'simulation',
    )
    const priority = input(pack.priority ?? 0, 'number')
    const initialName = name.value
    name.oninput = () => {
      if ((!doc.source && id.value === 'custom:' + initialName) || id.dataset.auto) {
        id.dataset.auto = 'yes'
        id.value = 'custom:' + name.value
      }
    }
    id.oninput = () => delete id.dataset.auto
    bar.append(
      box(
        'row',
        label(tr('导出包名 · @ra2remake/'), name),
        label(tr('内容 ID'), id),
        label(tr('内容版本'), version),
      ),
      box('row', label(tr('包类型'), view), label(tr('加载优先级'), priority)),
      hint(tr('覆盖时保留源 ID 和版本。导出已有 MOD 时自动分配新 ID，基础版本将转为增量扩展包。')),
      box(
        'row',
        label(tr('在这些 MOD 后加载（逗号分隔）'), after),
        label(tr('互斥内容（逗号分隔）'), conflicts),
      ),
      label(tr('依赖的内容 ID 和精确版本'), requires),
    )
    const ids = (field: HTMLInputElement) =>
      field.value
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
        .map((v) => identifier(v))
    save = () =>
      s.change((d) => {
        d.name = name.value.trim()
        const p = d.pack
        p.id = identifier(id.value)
        p.version = version.value.trim()
        p.requires = objectJSON(requires.value) as Record<string, string>
        p.loadAfter = ids(after)
        p.conflicts = ids(conflicts)
        p.priority = +priority.value
        if (view.value === 'appearance') {
          check(
            !Object.values(p.definitions ?? {}).some((v) => Object.keys(v).length) && !p.patches?.length,
            tr('请先清空游戏规则'),
          )
          p.viewOnly = true
          delete p.definitions
          delete p.patches
        } else delete p.viewOnly
        validateContent(p)
      })
  }
  bar.oninput = () => s.pending(save)
  pane.append(
    box(
      'actions',
      action(
        tr('应用设置'),
        () => {
          if (save() !== false) say(tr('设置已应用'))
        },
        'primary',
      ),
      action(tr('还原表单'), s.refresh),
    ),
  )
  const installed = s.catalog.mods.filter((item) => item.id !== doc.source)
  const available = select(installed.map((v) => [v.id, v.folder + ' · ' + v.version]))
  const add = async () => {
    if (!s.flush()) return
    const dep = installed.find((v) => v.id === available.value)
    if (!dep) return
    s.change((d) => {
      ;(d.pack.requires ??= {})[dep.id] = dep.version
    })
    say(tr('已引入 {0}', dep.folder))
  }
  const dependencies = box('pills')
  for (const id of Object.keys(pack.requires ?? {}))
    dependencies.append(
      action(id + '  ×', async () => {
        if (!s.flush()) return
        s.change((d) => delete d.pack.requires![id])
      }),
    )
  pane.append(
    el('hr'),
    box(
      'card',
      el('h3', '', tr('依赖与参考数据')),
      hint(tr('引入后可在单位和规则面板使用其内容。开局时也需要启用这些 MOD。')),
      dependencies,
      available,
      box(
        'actions',
        action(tr('加入依赖'), add),
        ...(!m
          ? [
              action(tr('按类别合并'), async () => {
                if (!s.flush()) return
                const dep = installed.find((v) => v.id === available.value)
                if (dep) await mergePanel(s, dep)
              }),
            ]
          : []),
      ),
    ),
  )
}
async function mergePanel(s: Studio, item: Studio['catalog']['mods'][number]) {
  const doc = s.history.doc
  const source = await s.openMod(item.id)
  if (s.history.doc !== doc) return
  const parts = s.mod!.sections(source, item.edition)
  const names: Record<Section, string> = {
    units: tr('单位、生产与外观'),
    rules: tr('规则和其他数据'),
    assets: tr('资源'),
    events: tr('事件'),
    bots: tr('BOT 与单位行为'),
    maps: tr('地图'),
  }
  const rows = box('grid')
  const choices = [...parts].map(([part, count]) => {
    const choice = input(part, 'checkbox')
    choice.checked = true
    rows.append(label(names[part] + ' · ' + count, choice))
    return choice
  })
  const conflict = select([
    ['skip', tr('保留本项目的条目')],
    ['replace', tr('使用来源 MOD 的条目')],
  ])
  const info = hint(tr('将复制所选内容和必要的依赖。合并后请校验跨表引用。可通过撤销还原。'))
  const d = dialog(tr('合并 {0}', item.folder), info, rows)
  if (item.edition) d.append(hint(tr('基础版本的定义已在参考库中。可直接编辑所需条目，或通过依赖引用。')))
  if (source.native?.length) d.append(hint(tr('原生 BOT 通过依赖引用。可在 BOT 面板按 ID 覆盖其行为。')))
  if (!choices.length) {
    info.textContent = tr('此 MOD 没有可单独复制的数据。')
    return
  }
  const error = el('p', 'danger')
  d.append(
    label(tr('同名定义、同一行的补丁或相同地图'), conflict),
    error,
    action(
      tr('合并所选内容'),
      async () => {
        const selected = choices.filter((v) => v.checked).map((v) => v.value as Section)
        let stats = { copied: 0, skipped: 0 }
        try {
          s.change((project) => {
            stats = s.mod!.merge(project, source, selected, conflict.value === 'replace')
          })
        } catch (e) {
          error.textContent = editorMessage(e)
          return
        }
        d.close()
        say(tr('已复制 {0} 条，跳过 {1} 条', stats.copied, stats.skipped))
      },
      'primary',
    ),
  )
}
function raw(s: Studio, desk: HTMLElement) {
  const { pack, map } = s.history.doc
  const pane = editPane(
    desk,
    tr('源数据'),
    tr('编辑完整定义、补丁与显示资源。ID 使用小写英文开头，规则中的数值使用整数。'),
  )
  const which = select(
    map
      ? [
          ['pack', tr('地图扩展')],
          ['field', tr('地图逻辑')],
          ['landscape', tr('显示数据')],
        ]
      : [['pack', tr('MOD 内容')]],
  )
  const area = code(pack)
  area.style.height = '56vh'
  let selected = which.value
  const save = (render = true) => {
    const next = selected === 'landscape' ? JSON.parse(area.value) : objectJSON(area.value)
    s.change((doc) => {
      if (selected === 'pack') {
        validateContent(next as Pack)
        doc.pack = next as Pack
      } else {
        if (selected === 'field') doc.map!.field = next as MapData['field']
        else doc.map!.landscape = next as MapData['landscape']
        s.map!.validate(doc)
      }
    }, render)
  }
  area.oninput = () => s.pending(() => save(false))
  which.onchange = () => {
    if (!s.flush()) {
      which.value = selected
      return
    }
    selected = which.value
    const doc = s.history.doc
    const value =
      selected === 'pack' ? doc.pack : selected === 'field' ? doc.map!.field : doc.map!.landscape
    area.value = JSON.stringify(value, null, 2)
    s.pending()
  }
  pane.append(
    which,
    area,
    box(
      'actions',
      action(tr('应用 JSON'), save, 'primary'),
      action(tr('格式化'), () => {
        area.value = JSON.stringify(JSON.parse(area.value), null, 2)
      }),
      action(tr('下载 JSON'), () =>
        download(which.value + '.json', new Blob([area.value], { type: 'application/json' })),
      ),
      action(tr('放弃表单'), s.refresh),
    ),
  )
}
function mapsPanel(s: Studio, desk: HTMLElement) {
  const pane = editPane(
    desk,
    tr('地图库'),
    tr('从本地地图库选择地图并随 MOD 打包。编辑地形后，请先另存到用户地图库，再替换此处引用。'),
  )
  const rows = s.history.doc.maps
  const sources = new Map(s.catalog.maps.map((m) => [m.hash, m]))
  const view = searchable(
    rows,
    (m) => {
      const source = sources.get(m.hash)
      return source?.title === m.title ? mapTitle(source) : m.title
    },
    (m) => m.name + ' · ' + m.hash.slice(0, 12),
    (m) => {
      const title = input(m.title),
        name = input(m.name)
      const d = dialog(
        tr('地图条目'),
        mapPreview(m.hash),
        label(tr('标题'), title),
        label(tr('名称'), name),
        el('pre', '', m.hash),
        box(
          'row',
          action(
            tr('更新'),
            () => {
              check(title.value.trim() && name.value.trim(), tr('请输入名称'))
              s.change(() => {
                m.title = title.value.trim()
                m.name = name.value.trim()
              })
              d.close()
            },
            'primary',
          ),
          action(tr('替换地图'), () =>
            s.pickMap((other) => {
              if (rows.some((v) => v !== m && v.hash === other.hash))
                return say(tr('该地图已在包中'), true)
              s.change(() => Object.assign(m, { hash: other.hash, title: other.title, name: other.name }))
            }),
          ),
          s.mapAvailable
            ? action(tr('编辑副本'), () =>
                window.open('/map-editor?id=' + m.hash + '&lang=' + language, '_blank', 'noopener'),
              )
            : hint(tr('地图编辑器未安装')),
          action(
            tr('移出 MOD'),
            () => {
              s.change((doc) => s.mod!.exclude(doc, m.hash))
              d.close()
            },
            'danger',
          ),
        ),
      )
    },
  )
  pane.append(
    box(
      'spread',
      view.count,
      action(
        tr('＋ 加入地图'),
        () =>
          s.pickMap((entry) => {
            try {
              s.change((doc) => s.mod!.include(doc, entry))
            } catch (e) {
              fail(e)
            }
          }),
        'primary',
      ),
    ),
    view.search,
    view.list,
  )
}
async function upload(file: File): Promise<Fields> {
  check(file.size <= 3 * 1024 * 1024, tr('单个资源最大 3 MiB'))
  const bytes = new Uint8Array(await file.arrayBuffer())
  let text = ''
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp'].includes(file.type))
    return resource(file.name, btoa(text))
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height))
  const c = el('canvas'),
    ctx = c.getContext('2d')!
  const width = (c.width = Math.max(1, Math.round(bitmap.width * scale))),
    height = (c.height = Math.max(1, Math.round(bitmap.height * scale)))
  ctx.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  return resource(file.name, btoa(text), {
    width,
    height,
    rgba: ctx.getImageData(0, 0, width, height).data,
  })
}
function assets(s: Studio, desk: HTMLElement) {
  const pane = editPane(
    desk,
    tr('资源库'),
    tr('资源保存在当前地图或 MOD 中。图片可绑定为单位外观，JSON 文件可作为规则模板。'),
  )
  const id = input(),
    file = input('', 'file')
  file.onchange = () => {
    const name = file.files?.[0]?.name
    if (name && !id.value)
      id.value = name
        .toLowerCase()
        .replace(/\.[^.]+$/, '')
        .replace(/[^a-z0-9_.-]/g, '-')
  }
  const store = async () => {
    const selected = file.files?.[0]
    check(selected, tr('请选择资源文件'))
    const key = 'resource:' + identifier(id.value.trim())
    if (s.history.doc.pack.presentation?.[key] && !confirm(tr('替换此资源？'))) return
    const value = await upload(selected)
    await s.storeResource(key.slice(9), value)
    s.change((doc) => {
      ;(doc.pack.presentation ??= {})[key] = value
    })
    say(tr('资源已保存到项目和个人资源库'))
  }
  const reuse = () =>
    s.pickResource((name, data) => {
      const key = 'resource:' + identifier(id.value.trim() || name)
      if (s.history.doc.pack.presentation?.[key] && !confirm(tr('替换此资源？'))) return
      s.change((doc) => {
        ;(doc.pack.presentation ??= {})[key] = data
      })
    })
  pane.append(
    box(
      'card',
      box('row', label(tr('资源 ID'), id), label(tr('本地文件'), file)),
      box('row', action(tr('保存资源'), store, 'primary'), action(tr('从个人资源库添加'), reuse)),
      hint(tr('文件同时保存到个人资源库和当前项目。移除项目中的副本不会删除个人资源。')),
    ),
  )
  const grid = box('assets')
  for (const [key, r] of Object.entries(s.data.presentation)) {
    if (!key.startsWith('resource:') || !record(r) || typeof r.data !== 'string') continue
    const bytes = Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0)),
      name = String(r.name),
      preview = box('asset')
    if (r.pixels) {
      const img = el('img')
      img.src = 'data:image/png;base64,' + r.data
      img.alt = name
      preview.append(img)
    } else preview.append(el('code', '', name.split('.').at(-1)?.toUpperCase() ?? 'DATA'))
    const actions = box(
      'row',
      action(tr('下载'), () => download(name, new Blob([bytes]))),
      action(tr('收藏'), async () => {
        await s.storeResource(key.slice(9), r as Fields)
        say(tr('已收藏到个人资源库'))
      }),
    )
    if (name.endsWith('.json'))
      actions.append(
        action(tr('作为规则'), () => {
          const value = readJSON(new TextDecoder().decode(bytes))
          check(record(value), tr('规则必须是 JSON 对象'))
          s.selection.template = JSON.stringify(value)
          s.selection.new = 'yes'
          s.go('rules')
        }),
      )
    if (s.history.doc.pack.presentation?.[key])
      actions.append(
        action(tr('删除'), () => s.change((d) => remove(d.pack, 'presentation', key)), 'danger'),
      )
    const card = box(
      'card',
      preview,
      el('code', '', key.slice(9)),
      hint(name + ' · ' + Math.ceil(bytes.length / 1024) + ' KiB'),
      actions,
    )
    grid.append(card)
  }
  pane.append(grid)
  return s.mod ? officialLibrary(s, pane) : undefined
}
export function panel(s: Studio, desk: HTMLElement) {
  switch (s.page) {
    case 'project':
      return properties(s, desk)
    case 'maps':
      return mapsPanel(s, desk)
    case 'assets':
      return assets(s, desk)
    case 'raw':
      return raw(s, desk)
    default:
      return records(s, desk)
  }
}
