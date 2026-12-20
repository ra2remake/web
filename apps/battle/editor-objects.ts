import { record } from '@ra2remake/engine/packages/contracts/data.js'
import type {
  Fields,
  ObjectChoice,
  PlacedItem,
  Point,
  SimpleProperty,
} from '@ra2remake/view/apps/editor.js'
import { caption, resolveText, tr } from '@ra2remake/view/mods/language.js'
import type { Studio } from './editor-ui.js'
import { action, box, dialog, editorMessage, el, hint, input, label, say, select } from './editor-ui.js'

function unitTitle(s: Studio, id: string) {
  const art = s.data.presentation[id]
  const text = record(art) ? art.label : undefined
  const names = s.catalog.unitNames?.map((table) => table[id]).find((row) => row && row.source === text)
  return names ? resolveText(names, id) : caption(text, id)
}
export function objectLibrary(s: Studio, pick: (row: ObjectChoice) => void) {
  const groups: Record<string, string> = {
    structure: tr('建筑'),
    civilian: tr('中立建筑'),
    defense: tr('防御建筑'),
    infantry: tr('步兵'),
    vehicle: tr('车辆'),
    aircraft: tr('飞行器'),
    naval: tr('舰船'),
    resources: tr('资源'),
    tree: tr('树木'),
    decor: tr('装饰物'),
    markers: tr('地图标记'),
    bridge: tr('桥梁'),
  }
  const labels: Record<string, string> = {
    mine: tr('矿柱'),
    ore: tr('矿石'),
    gem: tr('宝石'),
    start: tr('出生点'),
    zone: tr('触发区'),
  }
  const rows = s.map!.objectChoices(s.history.doc.map!, s.data, s.catalog.scenery).map((row) => {
    const { kind, id, group } = row
    const title =
      kind === 'unit'
        ? unitTitle(s, id)
        : kind === 'tree'
          ? tr('树木') + ' · ' + id
          : (labels[kind] ?? id)
    const type = groups[group] ?? group
    return { row, title, type, query: (title + ' ' + id + ' ' + type).toLowerCase() }
  })
  const filter = select(
    [
      ['', tr('全部类型')],
      ...[...new Set(rows.map((r) => r.row.group))].map((id): [string, string] => [id, groups[id] ?? id]),
    ],
    s.selection.group ?? '',
  )
  filter.id = 'objectType'
  const search = input(s.selection.objectSearch ?? '', 'search'),
    count = el('small'),
    list = box('list objectList')
  search.placeholder = tr('输入名称或 ID 搜索')
  search.id = 'objectSearch'
  const draw = () => {
    const q = search.value.trim().toLowerCase()
    s.selection.objectSearch = search.value
    s.selection.group = filter.value
    const result = rows.filter(
      ({ row, query }) => (!filter.value || filter.value === row.group) && query.includes(q),
    )
    count.textContent = tr('共 {0} 条', result.length)
    list.replaceChildren()
    for (const { title, type, row } of result) {
      const key = row.kind + ':' + row.id
      const b = action(
        title,
        () => {
          list.querySelector('.active')?.classList.remove('active')
          b.classList.add('active')
          s.selection.choice = key
          pick(row)
        },
        s.selection.choice === key ? 'active' : '',
      )
      b.dataset.object = row.id
      b.append(el('small', '', title === row.id ? type : row.id + ' · ' + type))
      b.title = title + ' · ' + row.id
      list.append(b)
    }
    if (!result.length) list.append(hint(tr('没有匹配的内容')))
  }
  filter.onchange = search.oninput = draw
  draw()
  return box('objectLibrary', label(tr('物件类型'), filter), search, count, list)
}
function name(s: Studio, item: PlacedItem) {
  const { id, layer } = item
  switch (layer) {
    case 'structures':
    case 'civilians':
      return unitTitle(s, id)
    case 'fields':
      return id === 'ore' ? tr('矿石') : tr('宝石')
    case 'mines':
      return tr('矿柱')
    case 'starts':
      return tr('出生点 {0}', id)
    case 'zones':
      return tr('触发区') + ' · ' + id
    case 'obstacles':
      return id === 'terrain:tree' ? tr('树木') : id
    default:
      return id
  }
}

function control(row: SimpleProperty) {
  const { value, control, choices, min, max } = row
  if (control === 'boolean')
    return select(
      [
        ['true', tr('是')],
        ['false', tr('否')],
      ],
      String(value),
    )
  if (control === 'select')
    return select(
      (choices ?? []).map((id) => [id, id === 'ore' ? tr('矿石') : id === 'gem' ? tr('宝石') : id]),
      String(value),
    )
  return input(String(value), control, min, max)
}

export function cellItems(s: Studio, after: (point: Point) => void, advanced: (p: Point) => void) {
  const kit = s.map!,
    m = s.history.doc.map!,
    wrap = box('cellItems')
  function edit(item: PlacedItem) {
    const fields = box('propertyGrid'),
      error = el('output', 'danger')
    const read: (() => void)[] = [],
      changes: Fields = {}
    const rows = kit.properties(m, s.data, item)
    const x = input(item.point.x, 'number', 0, m.field.tiles.length - 1),
      y = input(item.point.y, 'number', 0, m.field.tiles.length - 1)
    fields.append(label('X', x), label('Y', y))
    if (item.layer === 'structures' || item.layer === 'civilians') {
      const obj = m.field[item.layer][Number(item.index)]!
      const initial = String(
        obj.slot ?? (!obj.ignoreGrant && obj.tag ? m.field.grants['tag-' + obj.tag] : undefined) ?? -1,
      )
      const owner = select(
        [
          ['-1', tr('中立')],
          ...m.field.starts.map((_, i): [string, string] => [String(i), tr('玩家 {0}', i + 1)]),
        ],
        initial,
      )
      owner.dataset.field = 'slot'
      fields.append(label(tr('所属玩家'), owner))
      read.push(() => {
        if (owner.value !== initial) changes.slot = Number(owner.value)
      })
    }
    for (const row of rows) {
      const node = control(row)
      node.dataset.field = row.key
      const l = label(caption(row.label, row.key), node)
      l.title = row.key
      fields.append(l)
      read.push(() => {
        const v =
          row.control === 'number'
            ? Number(node.value)
            : row.control === 'boolean'
              ? node.value === 'true'
              : node.value
        if (v !== row.value) changes[row.key] = v
      })
    }
    const form = el('form')
    const title = name(s, item)
    const d = dialog(
      title === item.id ? title : title + ' · ' + item.id,
      hint(tr('修改仅作用于选中的物件。其他属性可在 JSON 中编辑。')),
      form,
    )
    const submit = el('button', 'primary', tr('应用物件修改'))
    submit.type = 'submit'
    form.append(
      fields,
      error,
      box(
        'actions',
        submit,
        action(tr('编辑 JSON'), () => advanced(item.point)),
      ),
    )
    for (const node of fields.querySelectorAll<HTMLInputElement>('input[type="number"]'))
      node.required = true
    form.onsubmit = (e) => {
      e.preventDefault()
      try {
        for (const k of Object.keys(changes)) delete changes[k]
        for (const fn of read) fn()
        const pos = { x: +x.value, y: +y.value }
        s.change((doc) => kit.updateItem(doc, s.data, item, { ...pos, ...changes }), false)
        d.close()
        after(pos)
      } catch (e) {
        error.textContent = editorMessage(e)
        if (m !== s.history.doc.map) s.refresh()
      }
    }
  }
  function redraw(p: Point) {
    const items = kit.placedAt(m, s.data, p)
    wrap.replaceChildren()
    for (const item of items) {
      const title = name(s, item),
        head = el('b', '', title)
      head.title = item.layer + ' · ' + item.id
      const b = action(tr('编辑'), () => edit(item))
      const del = action(
        tr('删除'),
        () => {
          if (
            item.layer === 'starts' &&
            !confirm(
              tr(
                '调整后将移除出生点 {0}，剩余出生点会重新编号，被移除玩家的单位将转为中立。继续吗？',
                item.id,
              ),
            )
          )
            return
          s.change((doc) => kit.deleteItem(doc, item), false)
          after(p)
          say(tr('已删除 {0}', title))
        },
        'danger',
      )
      wrap.append(box('placed', head, b, del))
    }
  }
  return { wrap, redraw, edit }
}
