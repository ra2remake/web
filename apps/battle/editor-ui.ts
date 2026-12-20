import { language, localTable, tr } from '@ra2remake/view/mods/language.js'
import { mapTitle, warningText } from './captions.js'
import type {
  History,
  Reference,
  Project,
  Catalog,
  MapTools,
  ModTools,
  MapRef,
  Palette,
  Point,
} from '@ra2remake/view/apps/editor.js'
const climates = localTable(
  (): Record<string, string> => ({
    temperate: tr('温带'),
    snow: tr('雪地'),
    urban: tr('城市'),
    newurban: tr('新都市'),
    desert: tr('沙漠'),
    lunar: tr('月球'),
  }),
)
const periods = localTable(
  (): Record<string, string> => ({
    dawn: tr('黎明'),
    day: tr('白昼'),
    dusk: tr('黄昏'),
    night: tr('夜晚'),
  }),
)
export const climateName = (id: string) => climates[id] ?? id
export const periodName = (id: string) => periods[id] ?? id

export function projectTitle(doc: Project, catalog: Catalog) {
  if (!doc.map) return doc.name
  const original = doc.source && catalog.maps.find((row) => row.hash === doc.source)
  return original && original.title === doc.map.title ? mapTitle(original) : doc.map.title
}

// Preserve the original validation code and any IDs for troubleshooting.
const errors = localTable(
  (): Record<string, string> => ({
    INVALID_INTEGER: tr('请输入范围内的整数'),
    INVALID_ID: tr('ID 须以小写字母开头，限用小写字母、数字及 . _ : -'),
    INVALID_MAP_NAME: tr('请输入地图标题和名称，长度不超过 160 个字符'),
    INVALID_STARTS: tr('请放置 1 至 16 个互不重叠的出生点'),
    BAD_GRID: tr('地图网格与尺寸不符'),
    BAD_SURFACE: tr('地表图块数据不完整'),
    BAD_BOUNDS: tr('地图边界无效'),
    INVALID_CELL: tr('格子超出地图范围'),
    INVALID_TILE: tr('地表图块无效'),
    UNKNOWN_UNIT: tr('找不到单位'),
    UNKNOWN_TERRAIN: tr('未知地形'),
    UNKNOWN_ZONE: tr('找不到触发区域'),
    UNKNOWN_EVENT_TYPE: tr('找不到事件类型'),
    INVALID_TRIGGER: tr('无效的触发器'),
    INVALID_MAP_RULES: tr('地图局部规则格式无效'),
    INVALID_MAP_PROJECT: tr('地图项目无效'),
    USER_MAP_CHANGED: tr('原地图已被替换或不在用户地图库中，请另存为新地图。'),
    MISSING_MODE: tr('请指定游戏模式'),
    INVALID_PATCH: tr('规则补丁无效'),
    INVALID_UNIT: tr('单位定义无效'),
    INVALID_RESOURCE: tr('资源数据无效'),
    DUPLICATE_DEFINITION: tr('该定义已存在'),
    DEPENDENCY_MISSING: tr('缺少依赖'),
    VERSION_CONFLICT: tr('依赖版本不符'),
    PROJECT_TOO_LARGE: tr('项目大小超过限制'),
    READ_ONLY_INSTALLATION: tr('当前安装仅可导出到用户目录。'),
    EDITOR_NOT_INSTALLED: tr('未安装对应的编辑器包'),
    INVALID_EDITION: tr('基础版本的 ID、版本或依赖已更改'),
    MANIFEST_TOO_LARGE: tr('内容清单大小超过限制'),
  }),
)
export function editorMessage(error: unknown): string {
  if (error instanceof SyntaxError) return tr('请输入有效 JSON')
  const text = error instanceof Error ? error.message : String(error)
  const code = text.split(' ')[0]!
  if (Object.hasOwn(errors, code)) return errors[code] + ' (' + text + ')'
  if (text.startsWith('文件操作失败 '))
    return tr('文件操作失败 · {0}', text.slice('文件操作失败 '.length))
  if (text.startsWith('依赖版本冲突 '))
    return tr('依赖版本冲突 · {0}', text.slice('依赖版本冲突 '.length))
  if (text.startsWith('可导出新包，覆盖源版本需先解决 '))
    return tr(
      '可导出新包，覆盖源版本需先解决 {0}',
      editorMessage(text.slice('可导出新包，覆盖源版本需先解决 '.length)),
    )
  return warningText(text)
}
export type Page =
  | 'terrain'
  | 'project'
  | 'units'
  | 'rules'
  | 'assets'
  | 'events'
  | 'bots'
  | 'triggers'
  | 'maps'
  | 'raw'
export interface Studio {
  history: History
  catalog: Catalog
  ref: Reference
  data: Reference
  palette: Palette
  tiles: Record<string, [number, number, string, string][]>
  map?: MapTools
  mod?: ModTools
  page: Page
  point: Point
  selection: Record<string, string>
  change: (fn: (doc: Project) => void, render?: boolean) => void
  go: (page: Page) => void
  pending: (apply?: () => void | boolean) => void
  flush: () => boolean
  pickMap: (action: (map: MapRef) => void) => void
  refresh: () => void
  storeResource: (id: string, resource: import('@ra2remake/view/apps/editor.js').Fields) => Promise<void>
  pickResource: (
    use: (id: string, resource: import('@ra2remake/view/apps/editor.js').Fields) => void,
  ) => Promise<void>
  referenceIds: string
  openMod: (id: string) => Promise<Project>
  mapAvailable: boolean
}
export const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text) e.textContent = text
  return e
}
export function box(cls: string, ...children: (HTMLElement | string)[]) {
  const e = el('div', cls)
  e.append(...children)
  return e
}
export const hint = (s: string) => el('p', '', s)
export function say(message: string, bad = false) {
  const e = get('status')
  e.className = bad ? 'danger' : ''
  e.textContent = message
  e.title = message
}
export function fail(error: unknown) {
  say(editorMessage(error), true)
}
export function action(text: string, fn: () => unknown, cls = '', tip = '') {
  const b = el('button', cls, text)
  b.type = 'button'
  if (tip) b.title = tip
  b.onclick = () => {
    try {
      Promise.resolve(fn()).catch(fail)
    } catch (e) {
      fail(e)
    }
  }
  return b
}
export function input(value: string | number = '', kind = 'text', min?: number, max?: number) {
  const i = el('input')
  i.type = kind
  i.value = String(value)
  if (min !== undefined) i.min = String(min)
  if (max !== undefined) i.max = String(max)
  return i
}
export function label(text: string, control: HTMLElement) {
  const l = el('label', '', text)
  l.append(control)
  return l
}
export function select(options: readonly (string | [string, string])[], value?: string) {
  const s = el('select')
  for (const row of options)
    s.add(typeof row === 'string' ? new Option(row, row) : new Option(row[1], row[0]))
  if (value !== undefined) {
    if (![...s.options].some((o) => o.value === value)) s.add(new Option(value, value))
    s.value = value
  }
  return s
}
export function code(value: unknown) {
  const e = el('textarea')
  e.spellcheck = false
  e.value = JSON.stringify(value, null, 2)
  e.setAttribute('aria-label', tr('JSON 数据'))
  return e
}
export function dialog(title: string, ...children: HTMLElement[]) {
  const d = get<HTMLDialogElement>('dialog')
  d.replaceChildren(
    box(
      'spread',
      el('h2', '', title),
      action(tr('关闭'), () => d.close(), 'quiet'),
    ),
    ...children,
  )
  if (!d.open) d.showModal()
  return d
}
export function editPane(desk: HTMLElement, title: string, info: string) {
  const pane = el('section', 'editPane'),
    wrap = box('wrap', el('h1', '', title), hint(info))
  pane.append(wrap)
  desk.append(pane)
  return wrap
}
export function searchable<T>(
  items: T[],
  identify: (row: T) => string,
  describe: (row: T) => string,
  selectItem: (row: T) => void,
  selected?: string,
  include?: (row: T) => boolean,
  extra?: (row: T) => HTMLElement | undefined,
) {
  const search = input('', 'search'),
    list = box('list'),
    count = el('small')
  search.placeholder = tr('输入名称或 ID 搜索')
  const draw = () => {
    const q = search.value.trim().toLowerCase()
    let result = q
      ? items.filter((row) => (identify(row) + ' ' + describe(row)).toLowerCase().includes(q))
      : items
    if (include) result = result.filter(include)
    // Keep the selected entry accessible even if it was on a later
    // page before an edit caused the panel to be rebuilt.
    if (selected) {
      const i = result.findIndex((row) => identify(row) === selected)
      if (i >= 120) {
        const rows = result.slice()
        rows.unshift(...rows.splice(i, 1))
        result = rows
      }
    }
    count.textContent = tr('共 {0} 条', result.length.toLocaleString(language))
    list.replaceChildren()
    let offset = 0
    const more = () => {
      const next = result.slice(offset, offset + 120)
      for (const row of next) {
        const title = identify(row),
          desc = describe(row)
        const b = action(title, () => selectItem(row), title === selected ? 'active' : '')
        b.title = title + ' · ' + desc
        if (desc) b.append(el('small', '', desc))
        const control = extra?.(row)
        list.append(control ? box('libraryEntry', b, control) : b)
      }
      offset += next.length
      if (offset < result.length) {
        const b = action(tr('继续加载'), () => {
          b.remove()
          more()
        })
        list.append(b)
      }
    }
    more()
    if (!result.length) list.append(hint(tr('没有匹配的内容')))
  }
  search.oninput = draw
  draw()
  return { search, list, count, draw }
}
export function download(name: string, blob: Blob) {
  const a = el('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}
