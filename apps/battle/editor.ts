import { exportList } from './editor-exports.js'
import { standaloneLanguage } from '../web/markup.js'
import { tr, language, isLanguage, localTable, setLanguage } from '@ra2remake/view/mods/language.js'
import { mapTitle } from './captions.js'
import { History, current } from '@ra2remake/view/apps/editor.js'
import type { MapRef, Project, Catalog } from '@ra2remake/view/apps/editor.js'
import {
  action,
  box,
  dialog,
  el,
  climateName,
  editorMessage,
  projectTitle,
  fail,
  get,
  hint,
  input,
  label,
  say,
  searchable,
  select,
} from './editor-ui.js'
import type { Studio, Page } from './editor-ui.js'
import { terrain } from './editor-field.js'
import { panel } from './editor-content.js'

const map = location.pathname === '/map-editor',
  tool = map ? 'map' : 'mod',
  query = new URLSearchParams(location.search)
const translateMarkup = standaloneLanguage()
const desk = get('desk')
const languageSelect = get<HTMLSelectElement>('editorLanguage')
let userMap = false
function editorURL(id?: string) {
  const params = new URLSearchParams({ lang: language })
  if (id) params.set('id', id)
  if (id && userMap) params.set('user', '1')
  return location.pathname + '?' + params
}
let studio: Studio,
  cleanup: (() => void) | undefined,
  apply: (() => void | boolean) | undefined,
  busy = false
let catalog: Catalog
const pages = localTable((): [Page, string][] => [
  ...(map ? [['terrain', tr('地形')] as [Page, string]] : []),
  ['project', map ? tr('地图设置') : tr('MOD 概览')],
  ['units', tr('单位')],
  ['rules', tr('规则')],
  ['assets', tr('资源库')],
  ['events', tr('事件')],
  [map ? 'triggers' : 'maps', map ? tr('触发器') : tr('地图库')],
  ['bots', tr('BOT 逻辑')],
  ['raw', tr('源数据')],
])
const api = async (path: string, params = new URLSearchParams(), body?: unknown) => {
  params.set('tool', tool)
  const r = await fetch(
    '/editor/' + path + '?' + params,
    body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-RTS-Editor': '1' },
          body: JSON.stringify(body),
        }
      : {},
  )
  const data = await r.json()
  if (!r.ok) throw Error(data.error)
  return data
}
function pending(edit?: () => void | boolean) {
  apply = edit
  header()
}
function flush() {
  if (!apply) return true
  const run = apply
  apply = undefined
  try {
    if (run() === false) {
      apply = run
      return false
    }
    return true
  } catch (err) {
    apply = run
    fail(err)
    return false
  }
}
function change(fn: (doc: Project) => void, render = true) {
  if (busy) throw Error(tr('正在保存，请稍候'))
  studio.history.change(fn)
  if (render) refresh()
  else header()
}
function header() {
  const { doc, dirty, canUndo, canRedo } = studio.history
  get('fileName').textContent = (apply || dirty ? '●  ' : '') + projectTitle(doc, catalog)
  get<HTMLButtonElement>('undo').disabled = !apply && !canUndo
  get<HTMLButtonElement>('redo').disabled = !!apply || !canRedo
  get('mode').textContent = map
    ? userMap
      ? tr('用户地图库')
      : tr('用户地图库  /  源地图受保护')
    : catalog.developer
      ? tr('开发者模式')
      : tr('安装模式  /  仅导出')
  languageSelect.disabled = busy
  const overwrite = get('overwrite')
  overwrite.hidden = map || !catalog.mods.some((m) => m.id === doc.source && m.writable)
  for (const b of get('save').querySelectorAll('button')) b.disabled = busy
}
function refresh() {
  cleanup?.()
  cleanup = undefined
  apply = undefined
  desk.replaceChildren()
  const s = studio
  get('tabs').replaceChildren(
    ...pages.map(([page, text]) => action(text, () => s.go(page), page === s.page ? 'active' : '')),
  )
  header()
  const needsReference = !['raw', 'project', 'maps'].includes(s.page)
  const deps = Object.keys(s.history.doc.pack.requires ?? {})
  const ids = JSON.stringify(deps)
  // Rebuild on demand so undo/redo, source JSON edits and the dependency
  // form all select the same set. Ignore stale replies after navigation.
  if (needsReference && s.referenceIds !== ids) {
    const loading = box('card', hint(tr('正在合并参考数据…')))
    desk.append(loading)
    const params = new URLSearchParams()
    if (!map && s.history.doc.source) params.set('id', s.history.doc.source)
    for (const id of deps) params.append('include', id)
    void api('reference', params)
      .then((ref) => {
        if (!loading.isConnected || studio !== s) return
        s.ref = ref
        s.referenceIds = ids
        refresh()
      })
      .catch((error) => {
        if (!loading.isConnected) return
        fail(error)
        loading.replaceChildren(
          hint(editorMessage(error)),
          action(tr('检查依赖'), () => s.go('project')),
        )
      })
    return
  }
  try {
    s.data = needsReference ? current(s.history.doc.pack, s.ref) : s.ref
    get('units').replaceChildren(
      ...Object.keys(s.data.tables.units ?? {}).map((id) => new Option('', id)),
    )
    if (s.page === 'terrain') cleanup = terrain(s, desk)
    else cleanup = panel(s, desk) || undefined
  } catch (error) {
    fail(error)
    desk.append(
      box(
        'card',
        el('h2', '', tr('内容暂时无法解析')),
        hint(editorMessage(error)),
        action(tr('查看源数据'), () => s.go('raw')),
      ),
    )
  }
}
function undo() {
  if (busy) return
  if (!apply) studio.history.undo()
  refresh()
  say(tr('已撤销'))
}
function redo() {
  if (!busy && !apply) {
    studio.history.redo()
    refresh()
    say(tr('已重做'))
  }
}
function pickMap(done: (map: MapRef) => void) {
  // A second editor or the importer may have added a map while this
  // project stayed open. Only replace the catalog, never reload the draft.
  const loading = hint(tr('正在读取地图库…'))
  const d = dialog(tr('地图库'), loading)
  void api('catalog')
    .then((latest) => {
      if (!d.open || !loading.isConnected) return
      catalog = studio.catalog = latest
      showMaps(done)
    })
    .catch((error) => {
      if (!d.open || !loading.isConnected) return
      loading.textContent = editorMessage(error)
      loading.after(action(tr('使用已有列表'), () => showMaps(done)))
    })
}
function showMaps(done: (map: MapRef) => void) {
  const providers = [...new Set(catalog.maps.map((m) => m.sourcePack ?? ''))].filter(
    (v) => v && v !== 'user',
  )
  const source = select([['', tr('所有来源')], ['user', tr('用户地图库')], ...providers])
  const container = box('stack mapPicker')
  const formatter = new Intl.DateTimeFormat(language, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
  const d = dialog(tr('地图库'), source, container)
  const draw = () => {
    const rows = catalog.maps.filter(
      (m) => !source.value || source.value === m.sourcePack || (source.value === 'user' && m.userMap),
    )
    // Show recent user edits first, preserving the order of packaged maps.
    rows.sort(
      (a, b) =>
        Number(b.userMap) - Number(a.userMap) ||
        (a.userMap ? (b.modifiedAt ?? 0) - (a.modifiedAt ?? 0) : 0),
    )
    const view = searchable(
      rows,
      mapTitle,
      (m) =>
        [
          ...(m.modifiedAt ? [tr('上次修改 {0}', formatter.format(m.modifiedAt))] : []),
          m.name,
          m.userMap ? tr('用户地图库') : m.sourcePack,
          tr('玩家数：{0}', m.players),
          m.width + ' × ' + m.height,
          climateName(m.theater),
        ].join('  ·  '),
      (m) => {
        d.close()
        done(m)
      },
      undefined,
      undefined,
      (m) =>
        map && m.userMap
          ? action(
              tr('删除'),
              async () => {
                if (
                  !confirm(
                    tr('从用户地图库删除「{0}」？', mapTitle(m)) +
                      '\n' +
                      (m.modifiedAt ? formatter.format(m.modifiedAt) : m.hash),
                  )
                )
                  return
                await api('delete', undefined, { id: m.hash, confirm: m.hash })
                catalog.maps = catalog.maps.filter((row) => row !== m)
                rows.splice(rows.indexOf(m), 1)
                if (userMap && studio.history.doc.source === m.hash) {
                  userMap = false
                  history.replaceState(null, '', editorURL())
                  header()
                }
                view.draw()
                say(tr('已删除地图 {0}', mapTitle(m)))
              },
              'danger',
            )
          : undefined,
    )
    container.replaceChildren(view.search, view.count, view.list)
    view.search.focus()
  }
  source.onchange = draw
  draw()
}
function openDialog() {
  if (map) {
    pickMap((m) => void load(m.hash, undefined, m.userMap).catch(fail))
    return
  }
  const view = searchable(
    catalog.mods,
    (m) => m.folder,
    (m) => m.id + '  ·  ' + m.version + (m.writable ? '  ·  ' + tr('可覆盖') : ''),
    (m) => {
      d.close()
      void load(m.id).catch(fail)
    },
  )
  const d = dialog(tr('打开已安装 MOD'), view.search, view.count, view.list, exportList())
  view.search.focus()
}
async function newProject() {
  if (!map) return load()
  const width = input(64, 'number', 4, 400),
    height = input(64, 'number', 4, 400)
  const climate = select(catalog.theaters.map((id) => [id, climateName(id)])),
    template = select([
      ['plain', tr('空白平地')],
      ['river', tr('双人河谷 · 对称矿区')],
    ])
  const d = dialog(
    tr('创建地图'),
    box('row', label(tr('宽度'), width), label(tr('高度'), height)),
    label(tr('气候'), climate),
    label(tr('模板'), template),
    action(
      tr('创建'),
      async () => {
        const doc = studio.map!.create(+width.value, +height.value, climate.value || 'temperate')
        if (template.value === 'river') studio.map!.generate(doc, studio.palette)
        d.close()
        await load(undefined, doc)
      },
      'primary',
    ),
  )
}
async function load(id?: string, created?: Project, fromUser = false) {
  if (busy) return
  if (studio && (apply || studio.history.dirty) && !confirm(tr('放弃当前未保存的改动？'))) return
  busy = true
  say(tr('正在打开…'))
  try {
    const params = new URLSearchParams(id ? { id } : {})
    if (fromUser) params.set('user', '1')
    const data = await api('open', params)
    const modulePath = '/modules/' + (map ? 'map-editor' : 'mod-maker') + '/index.js'
    const kit = await import(modulePath)
    if (created) data.doc = created
    else if (map && !id && data.palette.temperate) kit.generate(data.doc, data.palette)
    if (map && !id) data.doc.map.title = tr('新战场')
    userMap = map && !!data.userMap
    studio = {
      catalog,
      history: new History(data.doc),
      ref: data.ref,
      data: data.ref,
      palette: data.palette,
      tiles: data.tiles,
      ...(map ? { map: kit } : { mod: kit }),
      page: map ? 'terrain' : 'project',
      selection: {},
      point: data.doc.map?.field.starts[0] ?? { x: 0, y: 0 },
      change,
      pickMap,
      pending,
      flush,
      refresh,
      go(page) {
        if (flush()) {
          studio.selection.new = studio.selection.spawnTrigger || ''
          delete studio.selection.spawnTrigger
          if (!studio.selection.template || page !== 'rules') studio.selection.template = ''
          else studio.selection.new = 'yes'
          studio.page = page
          refresh()
        }
      },
      async storeResource(id, resource) {
        await api('resources', undefined, { id, resource })
      },
      async pickResource(use) {
        const rows: { name: string; id: string; hash: string; size: number }[] = await api('resources')
        const view = searchable(
          rows,
          (r) => r.id,
          (r) => r.name + ' · ' + Math.ceil(r.size / 1024) + ' KiB · ' + r.hash.slice(0, 8),
          (r) => {
            void api('resources', new URLSearchParams({ hash: r.hash }))
              .then((resource) => {
                d.close()
                use(r.id, resource)
              })
              .catch(fail)
          },
        )
        const d = dialog(
          tr('个人资源库'),
          hint(tr('地图和 MOD 可复用这里的文件。添加后会在项目中保留一份独立副本。')),
          view.search,
          view.count,
          view.list,
        )
      },
      mapAvailable,
      async openMod(id) {
        return (await api('open', new URLSearchParams({ id }))).doc
      },
      referenceIds: JSON.stringify(Object.keys(data.doc.pack.requires ?? {})),
    }
    say(
      id
        ? tr('已打开 {0}', projectTitle(studio.history.doc, catalog))
        : tr('新建项目 · Ctrl + S 保存或导出'),
    )
    history.replaceState(null, '', editorURL(id))
    refresh()
  } finally {
    busy = false
    if (studio) header()
  }
}
async function exportDialog() {
  if (busy || !flush()) return
  const doc = studio.history.doc
  const targets = catalog.mods.filter((m) => m.writable)
  if (!targets.length) return save('export')
  const target = select(
    [
      ['', tr('请选择目标 MOD')],
      ...targets.map((m) => [m.id, 'mods/' + m.folder + ' · ' + m.id] as [string, string]),
    ],
    targets.find((m) => m.id === doc.source || m.id === doc.pack.id)?.id ?? '',
  )
  const replace = action(
    tr('覆盖所选 MOD'),
    () => {
      d.close()
      return save('overwrite', false, target.value)
    },
    'danger',
  )
  replace.disabled = !target.value
  target.onchange = () => {
    replace.disabled = !target.value
  }
  const d = dialog(
    tr('导出 MOD'),
    hint(tr('导出到用户目录，或选择开发目录下的 MOD 进行覆盖。')),
    action(
      tr('导出 npm 包'),
      () => {
        d.close()
        return save('export')
      },
      'primary',
    ),
    el('hr'),
    label(tr('开发目录中的 MOD'), target),
    hint(tr('覆盖会替换目标的规则、资源定义和地图索引，保留目标 ID 与版本。')),
    replace,
    exportList(),
  )
}
async function save(actionName: string, asCopy = false, targetId?: string) {
  if (busy || !flush()) return
  const doc = studio.history.doc
  if (map && userMap && actionName === 'save' && !asCopy) {
    const original = catalog.maps.find((m) => m.userMap && m.hash === doc.source)
    const d = dialog(
      tr('保存地图'),
      hint(
        tr(
          '要覆盖用户地图库中的「{0}」，还是保留原图并另存为新地图？',
          original?.title ?? doc.map!.title,
        ),
      ),
      box(
        'row',
        action(
          tr('另存为新地图'),
          () => {
            d.close()
            return save('save', true)
          },
          'primary',
        ),
        action(
          tr('覆盖原地图'),
          () => {
            d.close()
            return save('overwrite')
          },
          'danger',
        ),
        action(tr('取消'), () => d.close()),
      ),
    )
    return
  }
  let payload = doc
  if (!map && actionName === 'overwrite') {
    const target = catalog.mods.find((m) => m.writable && m.id === (targetId ?? doc.source))
    if (
      !target ||
      !confirm(
        tr(
          '覆盖工作区中的 {0}？\n将更新此 MOD 的规则和地图库索引。请确认改动已备份。',
          'mods/' + target.folder + ' · ' + target.id,
        ),
      )
    )
      return
    if (target.id !== doc.source) {
      payload = structuredClone(doc)
      payload.source = payload.pack.id = target.id
      payload.pack.version = target.version
      payload.revision = target.revision!
    }
  }
  busy = true
  desk.inert = true
  header()
  say(tr('正在校验内容…'))
  try {
    const result = await api('save', undefined, {
      action: actionName,
      doc: payload,
      ...(actionName === 'overwrite' ? { confirm: payload.source } : {}),
    })
    const warnings = (result.warnings ?? []).map(editorMessage)
    if (actionName === 'validate') {
      say(tr('校验通过') + (warnings.length ? ' · ' + warnings.join(' · ') : ''))
      if (warnings.length) dialog(tr('校验提示'), el('pre', '', warnings.join('\n')))
      return
    }
    if (result.revision && payload === doc) doc.revision = result.revision
    if (result.hash) {
      doc.source = result.hash
      if (map) userMap = true
    }
    if (payload === doc) studio.history.markSaved()
    if (map) {
      history.replaceState(null, '', editorURL(result.hash))
      const link = el('a')
      link.href = '/battle?show=lobby&map=' + result.hash + '&lang=' + language
      link.target = '_blank'
      link.rel = 'noopener'
      link.textContent = tr('在遭遇战中打开')
      dialog(
        tr('已保存到用户地图库'),
        hint(result.title),
        el('pre', '', result.path),
        hint(warnings.join(' · ')),
        link,
      )
    } else if (actionName === 'export') {
      dialog(
        tr('npm 包已导出'),
        hint(tr('在目标项目中运行以下命令，安装后刷新游戏的 MOD 管理页面。')),
        el('pre', '', 'npm install "' + result.path + '"'),
      )
    } else dialog(tr('已覆盖 {0}', result.name), hint(tr('请刷新游戏页面以加载当前版本。')))
    say(tr('操作完成 · {0}', result.path ?? result.name))
    catalog = studio.catalog = await api('catalog')
  } catch (error) {
    fail(error)
    dialog(tr('操作未完成'), el('pre', '', editorMessage(error)))
  } finally {
    busy = false
    desk.inert = false
    header()
  }
}
let mapAvailable = false
function localizeToolbar() {
  const title = map ? tr('地图编辑器') : tr('MOD 编辑器')
  document.title = 'RTS Lab · ' + title
  get('brand').textContent = title
  languageSelect.value = language
  const prev = action('↶', undo, '', tr('撤销 Ctrl + Z')),
    next = action('↷', redo, '', tr('重做 Ctrl + Y'))
  prev.id = 'undo'
  next.id = 'redo'
  get('history').replaceChildren(prev, next)
  get('files').replaceChildren(action(tr('新建'), newProject), action(tr('打开'), openDialog))
  const overwrite = action(tr('覆盖源 MOD'), () => save('overwrite'), 'danger')
  overwrite.id = 'overwrite'
  overwrite.hidden = true
  const submit = action(
    map ? tr('保存到地图库') : catalog?.developer ? tr('导出 MOD') : tr('导出 npm 包'),
    () => (map ? save('save') : exportDialog()),
    'primary',
  )
  submit.id = 'submit'
  get('save').replaceChildren(
    action(tr('校验'), () => save('validate')),
    overwrite,
    submit,
  )
}
async function boot() {
  document.querySelector('header')!.inert = true
  languageSelect.disabled = true
  const status = await api('status')
  mapAvailable = status.map
  if (!status[tool]) throw Error(tr('未安装对应的编辑器包'))
  catalog = await api('catalog')
  localizeToolbar()
  await load(query.get('id') ?? undefined, undefined, map && query.get('user') === '1')
  document.querySelector('header')!.inert = false
  languageSelect.onchange = () => {
    const next = languageSelect.value
    if (!isLanguage(next) || busy || !flush()) {
      languageSelect.value = language
      return
    }
    setLanguage(next)
    translateMarkup()
    localizeToolbar()
    history.replaceState(null, '', editorURL(studio.history.doc.source))
    refresh()
    say(tr('界面语言已更改'))
  }
  window.addEventListener('beforeunload', (event) => {
    if (apply || studio.history.dirty) {
      event.preventDefault()
      event.returnValue = true
    }
  })
  document.addEventListener('keydown', (e) => {
    if ((!e.ctrlKey && !e.metaKey) || get<HTMLDialogElement>('dialog').open) return
    const key = e.key.toLowerCase()
    if (key === 's') {
      e.preventDefault()
      get('submit').click()
      return
    }
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
    if (key === 'z' || key === 'y') {
      e.preventDefault()
      if (key === 'y' || e.shiftKey) redo()
      else undo()
    }
  })
}
void boot().catch((error) => {
  fail(error)
  desk.replaceChildren(
    box(
      'card',
      el('h2', '', tr('无法打开项目')),
      hint(editorMessage(error)),
      action(tr('新建项目'), () => location.assign(editorURL())),
    ),
  )
})
