import { caption, resolveText, localTable, tr } from '@ra2remake/view/mods/language.js'
import { check, identifier, record } from '@ra2remake/engine/packages/contracts/data.js'
import {
  unit,
  saveEntry,
  deleteEntry,
  templates,
  objectJSON,
  readJSON,
} from '@ra2remake/view/apps/editor.js'
import type { Fields, Json, Project } from '@ra2remake/view/apps/editor.js'
import { eventOptions } from '@ra2remake/view/apps/editor-events.js'
import {
  action,
  box,
  code,
  dialog,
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
import { unitPreview } from './editor-preview.js'
import type { Studio } from './editor-ui.js'
const titles = localTable(
  (): Record<string, string> => ({
    units: tr('单位'),
    products: tr('生产定义'),
    attributes: tr('物件属性'),
    settings: tr('全局设置'),
    weapons: tr('武器'),
    sides: tr('阵营'),
    modes: tr('游戏模式'),
    terrain: tr('地形通行'),
    presentation: tr('外观'),
    patches: tr('规则补丁'),
    events: tr('事件规则'),
    eventtypes: tr('事件类型'),
    triggers: tr('地图触发器'),
    zones: tr('触发区域'),
    controllers: tr('指挥官'),
    behaviors: tr('单位行为'),
  }),
)
const descriptions = localTable(
  (): Record<string, string> => ({
    units: tr('选择单位编辑属性，或复制为新 ID。基础数值会再应用当前游戏的全局倍率。'),
    eventtypes: tr('创建可复用事件类型，包含监听事件、条件和默认动作。可在事件规则或地图触发器中引用。'),
    events: tr('随 MOD 或当前地图生效的事件。所有条件同时满足才执行动作。'),
    triggers: tr('使用画布选中的坐标创建事件。区域进入事件需先在地图上定义触发区。'),
    zones: tr('坐标对应地图上的一个触发格，用区域 ID 关联进入事件。'),
    controllers: tr('使用同一个 BOT ID 覆盖已有策略。策略可控制出击时机、生产目标和各兵种的行动。'),
    behaviors: tr('ID 填写单位编号。玩家单位与中立单位的自主行为分别配置，直接下达的命令仍有效。'),
    patches: tr('按顺序执行。可使用 add、replace、remove、merge、append、multiply 或 increment。'),
  }),
)
const fields = localTable(
  (): Record<string, string> => ({
    hp: tr('生命'),
    cost: tr('价格'),
    armor: tr('装甲'),
    sight: tr('视野'),
    speed: tr('速度'),
    movement: tr('移动类型'),
    weapons: tr('主武器'),
    tags: tr('标签'),
    windup: tr('前摇'),
    tech: tr('科技等级'),
    group: tr('类别'),
    power: tr('电力'),
    limit: tr('建造上限'),
    width: tr('占地宽度'),
    height: tr('占地高度'),
    time: tr('生产帧数'),
    faction: tr('阵营'),
    label: tr('显示名'),
    image: tr('图像'),
    cameo: tr('图标'),
    range: tr('射程'),
    rof: tr('装填时间'),
    damage: tr('伤害'),
    resource: tr('绑定图片'),
    player: tr('玩家'),
    neutral: tr('中立'),
    x: 'X',
    y: 'Y',
    unit: tr('单位'),
    amount: tr('数量'),
    type: tr('类型'),
    enabled: tr('启用'),
    key: tr('变量'),
    value: tr('数值'),
    every: tr('周期（帧）'),
    once: tr('仅一次'),
    delay: tr('延迟（帧）'),
    priority: tr('优先级'),
    min: tr('最小值'),
    max: tr('最大值'),
    zone: tr('区域'),
    reward: tr('奖励编号'),
    slot: tr('出生点（从 0 起）'),
    duration: tr('持续帧数'),
    radius: tr('半径'),
    mode: tr('战术'),
    targets: tr('各单位目标数量'),
    orders: tr('各单位战术'),
    cadence: tr('决策间隔（帧）'),
    threshold: tr('出击兵力'),
    after: tr('准备帧数'),
    produce: tr('自动发展'),
    preferred: tr('优先选择'),
    id: tr('覆盖的策略 ID'),
    minArmy: tr('最低兵力'),
    minCredits: tr('最低资金'),
    maxHealth: tr('生命上限 %'),
    threatRadius: tr('基地威胁距离'),
    target: tr('优先目标 ID'),
    tag: tr('单位标签'),
    equals: tr('等于'),
    kind: tr('类型'),
    rule: tr('规则 ID'),
    team: tr('小队'),
    tx: tr('目标 X'),
    ty: tr('目标 Y'),
    wait: tr('等待帧数'),
    back: tr('返回帧数'),
    create: tr('创建单位'),
    capture: tr('占领'),
    spy: tr('间谍'),
    sites: tr('建筑位置'),
  }),
)
const modes = localTable((): [string, string][] => [
  ['attack', tr('进攻')],
  ['hold', tr('留守')],
  ['defend', tr('防守')],
  ['scout', tr('侦察')],
])
const policy = localTable((): [string, string][] => [
  ['default', tr('沿用规则')],
  ['passive', tr('被动停火')],
  ['retaliate', tr('遭袭还击')],
  ['sight', tr('视野内接敌')],
  ['pursue', tr('追击')],
  ['hunt', tr('搜索敌军')],
])
const clauseNames = localTable(
  (): Record<string, string> => ({
    'clock:period': tr('周期计时'),
    'clock:delay': tr('随机延时'),
    'unit:destroyed': tr('单位被摧毁'),
    'zone:entered': tr('进入区域'),
    'building:entered': tr('进入建筑'),
    'site:changed': tr('建筑状态改变'),
    variable: tr('变量相等'),
    owner: tr('所属玩家'),
    tag: tr('单位标签'),
    set: tr('设置变量'),
    'field:crate': tr('放置箱子'),
    'field:hazard': tr('风暴或辐射'),
    spawn: tr('增援'),
    'field:transfer': tr('转移归属'),
    'field:patrol': tr('中立巡逻'),
    score: tr('奖励分数'),
    toggle: tr('开关事件'),
    end: tr('判定胜利'),
  }),
)
const own = (doc: Project, table: string, id: string) =>
  table === 'presentation'
    ? !!doc.pack.presentation?.[id]
    : !!doc.pack.definitions?.[table]?.[id] ||
      !!doc.pack.patches?.some((p) => p.path[0] === table && p.path[1] === id)
function tables(s: Studio) {
  switch (s.page) {
    case 'bots':
      return ['controllers', 'behaviors']
    case 'events':
      return ['eventtypes', 'events']
    case 'triggers':
      return ['triggers', 'zones']
    case 'units':
      return ['units']
    default:
      return [
        ...new Set([
          'settings',
          'weapons',
          'sides',
          'modes',
          'terrain',
          'products',
          'presentation',
          'patches',
          ...Object.keys(s.data.tables).filter(
            (k) => !['units', 'maps', 'behaviors', 'events', 'eventtypes', 'controllers'].includes(k),
          ),
          ...(s.selection.custom ? [s.selection.custom] : []),
        ]),
      ]
  }
}
export function records(s: Studio, desk: HTMLElement) {
  const { doc } = s.history,
    { pack, map } = doc,
    keys = tables(s)
  const table = keys.find((k) => k === s.selection['table' + s.page]) ?? keys[0]!
  const special = table === 'zones' || table === 'triggers',
    patch = table === 'patches',
    isUnit = table === 'units'
  const rows: Fields = special
    ? (map!.field[table] ?? {})
    : patch
      ? Object.fromEntries((pack.patches ?? []).map((v, i) => [String(i), v as unknown as Json]))
      : table === 'presentation'
        ? s.data.presentation
        : (s.data.tables[table] ?? {})
  const ids = Object.keys(rows).filter((k) => !k.startsWith('resource:'))
  const isMine = (id: string) =>
    special ||
    patch ||
    own(doc, table, id) ||
    (isUnit && (own(doc, 'products', id) || own(doc, 'presentation', id)))
  ids.sort((a, b) => (patch ? +a - +b : Number(isMine(b)) - Number(isMine(a))))
  const selected = s.selection[table]
  const id = selected !== undefined && Object.hasOwn(rows, selected) ? selected : (ids[0] ?? '')
  const fresh = s.selection.new === 'yes' || !id
  const catalog = el('aside', 'collection')
  desk.append(catalog)
  function choose(key: string, newItem = false, template?: Fields) {
    if (!s.flush()) return
    s.selection[table] = key
    s.selection.new = newItem ? 'yes' : ''
    s.selection.template = template ? JSON.stringify(template) : ''
    s.refresh()
  }
  const category = select(
    keys.map((k) => [k, titles[k] ?? k]),
    table,
  )
  function switchTable(t: string) {
    if (!s.flush()) return
    s.selection['table' + s.page] = t
    s.selection.new = ''
    s.selection.template = ''
    s.refresh()
  }
  category.onchange = () => switchTable(category.value)
  const overrides = new Map<string, boolean>()
  const inherited = (key: string) => Object.hasOwn(s.ref.tables.units ?? {}, key)
  const overridden = (key: string) => {
    if (!overrides.has(key))
      overrides.set(key, isMine(key) && s.mod!.differences(s.ref, key, unit(s.data, key)).length > 0)
    return overrides.get(key)!
  }
  const origin = (key: string) =>
    inherited(key)
      ? [tr('依赖包'), s.ref.unitSources?.[key], overridden(key) ? tr('已覆盖') : '']
          .filter(Boolean)
          .join(' · ')
      : tr('本 MOD')
  if (isUnit && s.mod) catalog.classList.add('unitCatalog')
  const note = (key: string) => {
    const v = rows[key],
      art = s.data.presentation[key],
      d = s.data.tables.products?.[key]
    if (patch) return String((v as Fields).op) + ' · ' + ((v as Fields).path as string[]).join('/')
    const label = record(art) ? art.label : undefined
    const names = s.catalog.unitNames?.map((table) => table[key]).find((v) => v && v.source === label)
    const display = names
      ? resolveText(names, key)
      : key.startsWith('mode:') && label
        ? caption(label, key)
        : label
    return [
      isUnit && s.mod ? '' : isMine(key) ? tr('● 本地') : tr('参考'),
      display,
      isUnit && record(d) ? d.group : '',
      table !== 'presentation' && record(v) && v.label,
      isUnit && s.mod ? '\n' + origin(key) : '',
    ]
      .filter(Boolean)
      .join('  ')
  }
  const filter = 'filter:' + table
  const results = searchable(
    ids,
    (k) => k,
    note,
    (k) => choose(k),
    fresh ? undefined : id,
    isUnit && s.mod
      ? (k) => {
          const source = s.selection.unitSource
          if (!source) return true
          const dep = inherited(k)
          if (source === 'changed') return dep && overridden(k)
          return source === 'dependency' ? dep : !dep
        }
      : undefined,
  )
  if (isUnit && s.mod) {
    category.replaceChildren(
      new Option(tr('所有来源'), ''),
      new Option(tr('本 MOD'), 'local'),
      new Option(tr('依赖包'), 'dependency'),
      new Option(tr('已覆盖'), 'changed'),
    )
    category.value = s.selection.unitSource ?? ''
    category.onchange = () => {
      s.selection.unitSource = category.value
      results.draw()
    }
  }
  if (s.selection[filter]) {
    results.search.value = s.selection[filter]!
    results.draw()
  }
  results.search.addEventListener('input', () => (s.selection[filter] = results.search.value))
  catalog.append(el('h3', '', tr('内容目录')), category)
  if (s.page === 'rules')
    catalog.append(
      action(
        tr('＋ 自定义规则表'),
        () => {
          const name = prompt(tr('输入规则表 ID'))
          if (name) {
            s.selection.custom = identifier(name)
            switchTable(name)
          }
        },
        'quiet',
      ),
    )
  catalog.append(
    box(
      'spread',
      results.count,
      action(tr('＋ 新建'), () => choose('', true), 'primary'),
    ),
    results.search,
    results.list,
  )
  results.list.querySelector('.active')?.scrollIntoView({ block: 'nearest' })
  const pane = editPane(
    desk,
    titles[table] ?? table,
    descriptions[table] ?? tr('对参考条目的修改会生成局部补丁。选择本地条目可删除或还原。'),
  )
  const raw =
    fresh && s.selection.template
      ? objectJSON(s.selection.template)
      : fresh
        ? isUnit
          ? unit(s.data, id || Object.keys(s.data.tables.units ?? {})[0] || '')
          : patch
            ? { op: 'replace', path: ['settings', 'strategy', 'oreValue'], value: 25, replaces: '*' }
            : table === 'controllers'
              ? { ...structuredClone(templates.controllers), label: tr('自定义指挥官') }
              : structuredClone(templates[table] ?? {})
        : isUnit
          ? unit(s.data, id)
          : rows[id]!
  if (fresh && special && record(raw)) {
    if (table === 'zones') Object.assign(raw, s.point)
    if (table === 'triggers' && Array.isArray(raw.actions) && record(raw.actions[0]))
      Object.assign(raw.actions[0], s.point)
  }
  const key = input(fresh ? '' : id)
  key.id = 'entryId'
  key.placeholder = table === 'behaviors' ? tr('单位 ID') : tr('小写英文 ID')
  key.readOnly = !fresh
  if (table === 'behaviors') key.setAttribute('list', 'units')
  const json = code(raw)
  json.id = 'entryData'
  const controls = box('card')
  const changes = el('details', 'overrides')
  changes.hidden = true
  const preview =
    isUnit && s.mod
      ? unitPreview(s, () => ({ id: key.value.trim(), row: objectJSON(json.value) }))
      : undefined
  function highlight(value: Fields) {
    if (!s.mod || !isUnit || fresh) return
    const diffs = s.mod.differences(s.ref, id, value)
    const format = (v?: Json) => (v === undefined ? '—' : JSON.stringify(v))
    changes.hidden = !diffs.length
    changes.replaceChildren(el('summary', '', tr('已覆盖 {0} 个属性 · 依赖值 → 本 MOD', diffs.length)))
    for (const d of diffs) {
      changes.append(
        box(
          'diffRow',
          el('code', '', d.path),
          el('span', '', format(d.before)),
          el('span', '', '→'),
          el('strong', '', format(d.after)),
        ),
      )
    }
    for (const node of controls.querySelectorAll<HTMLElement>('[data-path]')) {
      const matches = diffs.filter(
        (d) => d.path === node.dataset.path || d.path.startsWith(node.dataset.path + '.'),
      )
      node.parentElement!.classList.toggle('overridden', !!matches.length)
      node.title = matches.map((d) => format(d.before) + ' → ' + format(d.after)).join('\n')
    }
  }
  const sync = () => {
    const value = readJSON(json.value)
    controls.replaceChildren()
    if (record(value))
      form(s, table, value as Fields, controls, () => {
        json.value = JSON.stringify(value, null, 2)
        highlight(value as Fields)
        s.pending(save)
      })
    else controls.append(hint(tr('标量与数组可直接在 JSON 编辑区修改。')))
    if (record(value)) highlight(value as Fields)
    else changes.hidden = true
  }
  const localSave = (project: Project) => {
    const data = readJSON(json.value)
    const name = patch ? (fresh ? String(ids.length) : id) : identifier(key.value.trim())
    if (fresh && !patch && Object.hasOwn(rows, name)) throw Error(tr('ID 已存在，请选择该条目修改'))
    saveEntry(project, s.ref, table, name, data)
    s.selection[table] = name
    if (fresh) {
      delete s.selection[filter]
      if (isUnit) delete s.selection.unitSource
    }
    s.selection.new = ''
    s.selection.template = ''
  }
  function save() {
    s.change(localSave)
    say(tr('已应用 · {0}', key.value || titles[table] || table))
  }
  const del = () => {
    if (!confirm(tr('移除本地条目或覆盖内容 {0}？', id))) return
    s.change((d) => {
      deleteEntry(d, table, id)
      s.selection[table] = ''
    })
  }
  json.oninput = () => s.pending(save)
  json.onchange = () => {
    try {
      sync()
    } catch (e) {
      fail(e)
    }
  }
  key.oninput = () => s.pending(save)
  const toolbar = box(
    'spread',
    el(
      'span',
      'badge',
      fresh ? tr('新建') : isUnit && s.mod ? origin(id) : isMine(id) ? tr('当前项目') : tr('参考条目'),
    ),
  )
  if (!fresh) toolbar.append(action(tr('复制为新条目'), () => choose(id, true, objectJSON(json.value))))
  if (patch && !fresh)
    for (const [delta, title] of [
      [-1, tr('上移')],
      [1, tr('下移')],
    ] as const) {
      if (+id + delta >= 0 && +id + delta < ids.length)
        toolbar.append(
          action(title, () => {
            if (s.flush())
              s.change((d) => {
                const p = d.pack.patches!
                p.splice(+id + delta, 0, ...p.splice(+id, 1))
                s.selection[table] = String(+id + delta)
              })
          }),
        )
    }
  if (!patch)
    pane.append(
      label(isUnit ? tr('单位 ID') : table === 'behaviors' ? tr('单位 ID') : tr('条目 ID'), key),
    )
  if (table === 'controllers') {
    if (doc.native?.length) {
      const providers = box(
        'card',
        el('h3', '', tr('原生 BOT 入口')),
        hint(tr('导出时复用已安装的实现。可在这里修改名称或移除入口，也可用下方同名策略覆盖决策。')),
      )
      for (const bot of doc.native) {
        providers.append(
          box(
            'spread',
            el('span', '', caption(bot.label, bot.id) + ' · ' + bot.id),
            box(
              'row',
              action(tr('编辑入口'), () => {
                const name = input(bot.label),
                  tip = input(bot.hint ?? ''),
                  preferred = select(
                    [
                      ['0', tr('否')],
                      ['1', tr('是')],
                    ],
                    bot.preferred ? '1' : '0',
                  )
                const d = dialog(
                  tr('原生 BOT · {0}', bot.id),
                  label(tr('名称'), name),
                  label(tr('说明'), tip),
                  label(tr('优先选择'), preferred),
                  box(
                    'row',
                    action(
                      tr('应用'),
                      () => {
                        s.change(() =>
                          Object.assign(bot, {
                            label: name.value,
                            hint: tip.value,
                            preferred: preferred.value === '1',
                          }),
                        )
                        d.close()
                      },
                      'primary',
                    ),
                    action(
                      tr('移除入口'),
                      () => {
                        s.change((state) => {
                          state.native = state.native!.filter((n) => n.id !== bot.id)
                        })
                        d.close()
                      },
                      'danger',
                    ),
                  ),
                )
              }),
              action(tr('覆盖逻辑'), () =>
                choose('', true, { ...templates.controllers, id: bot.id, label: bot.label }),
              ),
            ),
          ),
        )
      }
      pane.append(providers)
    }
    const options = select([
      ['', tr('选择要覆盖的已安装 BOT')],
      ...s.catalog.bots.map(
        (b) => [b.id, caption(b.label, b.id) + ' · ' + b.id + ' / ' + b.owner] as [string, string],
      ),
    ])
    options.onchange = () => {
      const type = s.catalog.bots.find((t) => t.id === options.value)
      if (type)
        choose('', true, {
          ...templates.controllers,
          id: type.id,
          label: tr('{0} · 自定义', caption(type.label, type.id)),
        })
    }
    pane.append(options)
    if (fresh && record(raw) && typeof raw.id === 'string') key.value = 'override-' + raw.id
  }
  pane.append(
    toolbar,
    ...(preview ? [changes, preview.node] : []),
    box(
      'columns',
      controls,
      box('card', box('spread', el('h3', '', 'JSON'), action(tr('同步表单'), sync)), json),
    ),
    box(
      'actions',
      action(tr('应用修改'), save, 'primary'),
      action(tr('重置表单'), () => {
        s.selection.new = ''
        s.selection.template = ''
        s.refresh()
      }),
      ...(!fresh && isMine(id) ? [action(tr('移除本地内容'), del, 'danger')] : []),
    ),
  )
  sync()
  return preview?.dispose
}
function form(s: Studio, table: string, data: Fields, host: HTMLElement, changed: () => void) {
  const redraw = () => {
    changed()
    host.replaceChildren()
    form(s, table, data, host, changed)
  }
  const list = (t: string) => Object.keys(s.data.tables[t] ?? {})
  function field(target: Fields, key: string, options?: [string, string][]) {
    const v = target[key]
    const object = typeof v === 'object',
      bool = typeof v === 'boolean'
    const node = options
      ? select(options, String(v ?? ''))
      : bool
        ? select(
            [
              ['true', tr('是')],
              ['false', tr('否')],
            ],
            String(v),
          )
        : input(object ? JSON.stringify(v) : String(v ?? ''), typeof v === 'number' ? 'number' : 'text')
    if (key === 'unit') node.setAttribute('list', 'units')
    node.setAttribute('data-field', key)
    if (table === 'units')
      node.dataset.path =
        (target === data.unit ? 'unit.' : target === data.product ? 'product.' : 'appearance.') + key
    const save = () => {
      try {
        const next =
          typeof v === 'number'
            ? Number(node.value)
            : bool
              ? node.value === 'true'
              : object
                ? readJSON(node.value)
                : node.value
        if (key === 'resource' && !next) delete target[key]
        else target[key] = next
        node.setCustomValidity('')
        changed()
      } catch (e) {
        node.setCustomValidity(tr('请输入有效 JSON'))
        fail(e)
      }
    }
    node.oninput = save
    return label(fields[key] ?? key, node)
  }
  const group = (title: string, target: Fields, keys = Object.keys(target)) => {
    const grid = box('grid')
    host.append(el('h3', '', title), grid)
    for (const k of keys) grid.append(field(target, k))
  }
  if (table === 'units') {
    const u = data.unit as Fields,
      p = data.product as Fields,
      a = data.appearance as Fields
    check(record(u) && record(p) && record(a), 'INVALID_UNIT')
    group(
      tr('作战参数'),
      u,
      ['hp', 'cost', 'speed', 'sight', 'armor', 'movement', 'windup', 'weapons', 'tags'].filter(
        (k) => u[k] !== undefined,
      ),
    )
    group(
      tr('生产与建造'),
      p,
      ['group', 'tech', 'time', 'faction', 'power', 'limit', 'width', 'height'].filter(
        (k) => p[k] !== undefined,
      ),
    )
    group(tr('名称与外观'), a, ['label', 'image', 'cameo'])
    const art = Object.keys(s.data.presentation).filter(
      (k) =>
        k.startsWith('resource:') &&
        record(s.data.presentation[k]) &&
        (s.data.presentation[k] as Fields).pixels,
    )
    host.append(
      field(a, 'resource', [
        ['', tr('原有图像')],
        ...art.map((k) => [k.slice(9), k.slice(9)] as [string, string]),
      ]),
      hint(tr('图片可在资源库导入。武器和标签使用 JSON 数组。')),
    )
    return
  }
  if (table === 'controllers') {
    group(
      tr('控制器'),
      data,
      [
        'label',
        'id',
        'cadence',
        'threshold',
        'after',
        'radius',
        'produce',
        'preferred',
        'enabled',
      ].filter((k) => data[k] !== undefined),
    )
    host.append(
      field(data, 'mode', modes),
      field(data, 'targets'),
      field(data, 'orders'),
      hint(tr('数量如 {"htnk": 8}。单位命令支持 attack、hold、defend、scout。')),
    )
    const id = input(),
      count = input(3, 'number', 0, 500),
      mode = select(modes)
    id.setAttribute('list', 'units')
    host.append(
      box('row', label(tr('单位'), id), label(tr('目标数'), count)),
      mode,
      action(tr('加入单位指令'), () => {
        const name = identifier(id.value)
        ;((data.targets ??= {}) as Fields)[name] = +count.value
        ;((data.orders ??= {}) as Fields)[name] = mode.value
        redraw()
      }),
    )
    host.append(
      el('hr'),
      el('h3', '', tr('条件决策')),
      hint(tr('从上到下匹配第一条满足条件的规则。单位或标签留空表示全部，威胁距离为 0 时忽略敌军位置。')),
    )
    const rules = (data.rules ?? []) as Fields[]
    rules.forEach((rule, i) => {
      host.append(
        box(
          'spread',
          el('span', 'badge', tr('条件 {0}', i + 1)),
          action(tr('上移'), () => {
            if (i) {
              rules.splice(i - 1, 0, ...rules.splice(i, 1))
              redraw()
            }
          }),
          action(
            tr('删除'),
            () => {
              rules.splice(i, 1)
              redraw()
            },
            'danger',
          ),
        ),
        box(
          'grid',
          ...['unit', 'tag', 'after', 'minArmy', 'minCredits', 'maxHealth', 'threatRadius', 'target'].map(
            (k) => field(rule, k),
          ),
        ),
        field(rule, 'mode', [...modes, ['retreat', tr('撤回基地')]]),
      )
    })
    host.append(
      action(tr('＋ 条件决策'), () => {
        rules.push({
          unit: '',
          tag: '',
          after: 0,
          minArmy: 0,
          minCredits: 0,
          maxHealth: 30,
          threatRadius: 0,
          target: '',
          mode: 'retreat',
        })
        data.rules = rules
        redraw()
      }),
    )
    return
  }
  if (table === 'behaviors') {
    host.append(field(data, 'player', policy), field(data, 'neutral', policy))
    return
  }
  if (['events', 'eventtypes', 'triggers'].includes(table)) {
    const m = s.history.doc.map
    const options = eventOptions(
      s.point,
      m?.field.tiles.length ?? 40,
      list('units')[0] ?? 'unit',
      Object.keys(m?.field.zones ?? {})[0] ?? 'zone1',
    )
    if (table !== 'eventtypes' && list('eventtypes').length) {
      const t = select(
        [['', tr('直接设置事件')], ...list('eventtypes').map((k) => [k, k] as [string, string])],
        String(data.template ?? ''),
      )
      t.onchange = () => {
        if (t.value) {
          data.template = t.value
          delete data.on
          delete data.actions
        } else {
          delete data.template
          Object.assign(data, structuredClone(templates.events))
        }
        redraw()
      }
      host.append(label(tr('复用事件类型'), t))
    }
    if (data.template)
      host.append(hint(tr('使用模板中的事件和动作。可在 JSON 中添加 on 参数或 actions 覆盖。')))
    const block = (kind: 'events' | 'actions' | 'conditions', obj: Fields, idx: number) => {
      const types = options[kind],
        key = kind === 'conditions' ? 'when' : 'actions'
      const dropdown = select(
        Object.keys(types).map((k) => [k, clauseNames[k] ?? k]),
        String(obj.type),
      )
      dropdown.onchange = () => {
        const next = { type: dropdown.value, ...types[dropdown.value] }
        if (kind === 'events') data.on = next
        else (data[key] as Json[])[idx] = next
        redraw()
      }
      const row = box('row', dropdown)
      if (kind !== 'events')
        row.append(
          action(
            tr('移除'),
            () => {
              ;(data[key] as Json[]).splice(idx, 1)
              redraw()
            },
            'quiet',
          ),
        )
      host.append(
        row,
        box(
          'grid',
          ...Object.keys(obj)
            .filter((k) => k !== 'type')
            .map((k) => field(obj, k)),
        ),
      )
    }
    if (record(data.on)) {
      host.append(el('h3', '', tr('触发方式')))
      block('events', data.on, 0)
    }
    group(
      tr('执行设置'),
      data,
      ['once', 'delay', 'enabled', 'priority'].filter((k) => data[k] !== undefined),
    )
    for (const kind of ['conditions', 'actions'] as const) {
      const key = kind === 'conditions' ? 'when' : 'actions'
      host.append(el('hr'), el('h3', '', kind === 'conditions' ? tr('附加条件') : tr('触发效果')))
      const rows = data[key]
      if (Array.isArray(rows))
        rows.forEach((v, i) => {
          if (record(v)) block(kind, v, i)
        })
      host.append(
        action(kind === 'conditions' ? tr('＋ 条件') : tr('＋ 动作'), () => {
          ;((data[key] ??= []) as Json[]).push(
            kind === 'conditions'
              ? { type: 'variable', key: 'phase', equals: 0 }
              : { type: 'set', key: 'phase', value: 1 },
          )
          redraw()
        }),
      )
    }
    return
  }
  group(titles[table] ?? table, data)
  if (!Object.keys(data).length) host.append(hint(tr('在 JSON 编辑区添加属性，再同步到此表单。')))
  const name = input(),
    value = input('0')
  host.append(
    el('hr'),
    box('row', label(tr('属性名'), name), label(tr('JSON 值'), value)),
    action(tr('添加属性'), () => {
      check(
        /^[a-zA-Z_][\w:.\-]*$/.test(name.value) && !(name.value in data) && name.value !== 'prototype',
        tr('无效或重复的属性名'),
      )
      data[name.value] = readJSON(value.value)
      redraw()
    }),
  )
}
