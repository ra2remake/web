import { exportList } from './editor-exports.js'
import { knownMods } from '@ra2remake/view/mods/catalog.js'
import { dependencyIssues } from '@ra2remake/engine/apps/mods.js'
import { warningText } from './captions.js'
import { tr, isLanguage, setLanguage, localTable } from '@ra2remake/view/mods/language.js'
import { menuModes } from '@ra2remake/mechanics/apps/rules/modes.js'
import type { BattleCatalog } from '@ra2remake/view/apps/bridge.js'
import type { Plan } from '@ra2remake/game/apps/mods.js'
import { toggleMod, moveMod, readAddons, defaultPlan } from '@ra2remake/game/apps/mods.js'
import { titles } from '@ra2remake/view/mods/labels.js'
import { roster } from '@ra2remake/game/mods/editions.js'
import { element, button, input, select } from './client.js'
import { defaults, available, saveProfile } from './profile.js'
import type { Profile } from './profile.js'
import { Media } from './media.js'
import { play } from './audio.js'
import type { Soundtrack } from './audio.js'

const shortcuts = localTable(
  () =>
    [
      [tr('左键 / 拖框'), tr('选择、下令或框选')],
      [tr('右键 / Esc'), tr('取消工具或选择')],
      ['Q / W / E / R', tr('切换生产页，预览待放建筑')],
      ['T / Y', tr('海军 / 武器')],
      [tr('左 Shift / 左 Ctrl'), tr('生产图标左键追加、右键取消 5 / 100 个')],
      [tr('按住 Z'), tr('规划指令，松开后按单位依次执行')],
      ['X', tr('分散选中部队')],
      ['D', tr('部署、收起、卸载或设为主要')],
      [tr('Shift + 左键'), tr('增减选择')],
      [tr('Ctrl + Shift + 左键'), tr('移动攻击（同 A）')],
      [tr('Ctrl + 左键'), tr('强攻目标或地面')],
      [tr('Alt + 左键'), tr('强行移动、碾压或护卫')],
      [tr('Ctrl + 数字 / 数字'), tr('编队 / 选队')],
      [tr('V / 连按 V'), tr('选择屏内 / 全图同类')],
      ['A / G / S', tr('攻击移动、警戒、停止')],
      ['I / P', tr('设置集结点、暂停或继续')],
      ['N / U', tr('采矿、回仓')],
      ['K / L', tr('维修、出售')],
      [tr('方向键 / 中键拖动'), tr('移动视野')],
      [tr('滚轮'), tr('缩放战场')],
      ['Ctrl + S', tr('快速存档')],
      [', / .', tr('录像后退 / 前进一帧')],
      [tr('H / 空格'), tr('定位基地、最近关键事件')],
      ['F / M', tr('跟随首个选中单位、切换声音')],
      ['B', tr('放置信标或删除已选信标')],
      ['C / Shift+C', tr('欢呼、切换屏蔽欢呼与嘲讽')],
      ['F5 – F12', tr('播放嘲讽语音')],
      ['O / F1', tr('科技树、指令与本局信息')],
    ] as const,
)
const toggles = ['healthBars', 'classicCursor', 'edgeScroll', 'shroud'] as const
const sliders = ['scrollSpeed', 'messageSize', 'timerSize', 'volume', 'music'] as const
export const title = (id: string) => titles[id] ?? id
const problems: Record<string, string> = localTable(() => ({
  DEPENDENCY_ORDER: tr('顺序已拒绝。前置 MOD 必须排在依赖它的 MOD 之前'),
  DEPENDENCY_MISSING: tr('找不到前置 MOD'),
  VERSION_CONFLICT: tr('前置版本不兼容'),
  CONFLICT: tr('MOD 互斥，请先禁用冲突项'),
  CYCLE: tr('检测到循环依赖'),
  DUPLICATE_ID: tr('MOD 标识重复'),
  RESERVED_ID: tr('该名称为系统保留名称'),
  SIM_DEPENDS_ON_VIEW: tr('数据 MOD 不能依赖纯表现 MOD'),
  VIEW_PACKAGE_HAS_RULES: tr('纯表现 MOD 不应包含规则'),
  MISSING_EDITION: tr('请先启用原版国家与单位 MOD'),
  INVALID_MOD_ORDER: tr('载入顺序无效'),
}))
export function modError(error: unknown) {
  const msg = error instanceof Error ? error.message : String(error)
  const [code, ...rest] = msg.split(' ')
  const extra = rest.map((k) => (k === '->' ? tr('依赖') : title(k))).join(' ')
  return problems[code!] ? [problems[code!], extra].filter(Boolean).join(' · ') : warningText(msg)
}
export function differences(before: Plan, after: Plan) {
  const added = after.enabled.filter((id) => !before.enabled.includes(id))
  const removed = before.enabled.filter((id) => !after.enabled.includes(id))
  return [
    added.length ? tr('已启用 {0}', added.map(title).join(tr('、'))) : '',
    removed.length
      ? (removed.length > 1 ? tr('已联动禁用 ') : tr('已禁用 ')) + removed.map(title).join(tr('、'))
      : '',
  ]
    .filter(Boolean)
    .join(tr('。'))
}

export class Settings {
  readonly dialog = element<HTMLDialogElement>('settings')
  private draft!: Profile
  private revision = 0
  constructor(
    private readonly data: BattleCatalog,
    private readonly soundtrack: Soundtrack,
    private readonly applied: (profile: Profile, warning: string) => void,
  ) {
    select('gameSpeed').replaceChildren(
      ...[...select('speed').options].map((o) => new Option(o.text, o.value)),
    )
    for (const tab of document.querySelectorAll<HTMLButtonElement>('#settingTabs button'))
      tab.onclick = () => this.page(tab.dataset.view!)
    for (const id of sliders) input(id).oninput = () => this.outputs()
    button('resourceInfo').onclick = () => this.media().details()
    button('sample').onclick = () => void play(this.media(), input('volume').valueAsNumber, 'select')
    button('listen').onclick = () => {
      this.read()
      button('listen').textContent = tr('停止试听')
      void soundtrack.preview(this.media(), this.draft.options, () => this.stop())
    }
    button('resetPrefs').onclick = () => {
      this.draft.options = { ...defaults }
      this.draft.plan = defaultPlan(available(this.data, this.draft))
      this.render()
      this.report(tr('已恢复默认设置和加载顺序。导入的 MOD 仍保留在列表中。'))
      element('saveState').textContent = tr('已恢复默认，点击应用保存')
    }
    // A queued close event can arrive after the next open. The new
    // dialog owns the draft and any in-flight file selection.
    this.dialog.addEventListener('close', () => {
      if (!this.dialog.open) this.stop()
    })
    const upload = input('mods')
    upload.onchange = async () => {
      const files = Array.from(upload.files ?? []),
        rev = this.revision
      if (!files.length || !this.dialog.open || upload.disabled) return
      upload.value = ''
      this.loading(true)
      this.report(tr('正在读取 MOD…'))
      try {
        const packs = readAddons(await Promise.all(files.map((f) => f.text())))
        if (!this.dialog.open || this.revision !== rev) return
        const next = { ...this.draft, imports: [...this.draft.imports, ...packs] }
        next.plan = defaultPlan(available(data, next), next.plan)
        this.draft = next
        this.renderMods()
        this.report(tr('已导入 {0}。请检查依赖并勾选启用。', packs.map((p) => p.id).join(tr('、'))))
        element('modList').scrollTop = element('modList').scrollHeight
      } catch (error) {
        if (this.dialog.open && this.revision === rev) this.report(modError(error), true)
      } finally {
        if (this.revision === rev) this.loading(false)
      }
    }
    upload.parentElement!.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        upload.click()
      }
    }
    element('optionsForm').onsubmit = (e) => {
      e.preventDefault()
      if (button('apply').disabled) return
      this.read()
      try {
        menuModes(data.modeLayers ?? [], available(data, this.draft), this.draft.plan)
      } catch (error) {
        this.report(modError(error), true)
        return
      }
      this.dialog.close()
      setLanguage(this.draft.options.language)
      this.applied(this.draft, saveProfile(this.draft))
    }
  }
  open(profile: Profile, view = 'basic') {
    this.draft = structuredClone(profile)
    this.revision++
    this.stop()
    this.loading(false)
    this.render()
    this.report(tr('点击应用后生效。进行中的对局保留开局时的 MOD。'))
    element('saveState').textContent = ''
    this.page(view)
    this.dialog.showModal()
  }
  private loading(busy: boolean) {
    input('mods').disabled = busy
    button('apply').disabled = busy
    button('resetPrefs').disabled = busy
    element('manage').setAttribute('aria-busy', String(busy))
  }
  private page(id: string) {
    if (id === 'manage') {
      const wrap = element('modList')
      wrap.querySelector('.exportList')?.remove()
      wrap.prepend(exportList())
    }
    for (const tab of document.querySelectorAll<HTMLButtonElement>('#settingTabs button')) {
      const selected = tab.dataset.view === id
      tab.classList.toggle('active', selected)
      tab.setAttribute('aria-pressed', String(selected))
      element(tab.dataset.view!).hidden = !selected
    }
  }
  private media() {
    return new Media(this.data, this.draft.plan)
  }
  private stop() {
    this.soundtrack.stopSample()
    button('listen').textContent = tr('试听音乐')
  }
  private read() {
    const o = this.draft.options
    for (const id of toggles) o[id] = input(id).checked
    for (const id of sliders) o[id] = input(id).valueAsNumber
    const value = select('language').value
    if (isLanguage(value)) o.language = value
    o.gameSpeed = Number(select('gameSpeed').value)
    o.track = select('track').value
  }
  private outputs() {
    for (const name of sliders) {
      const value = input(name).value
      input(name).nextElementSibling!.textContent = value + '%'
    }
  }
  private render() {
    const o = this.draft.options
    for (const id of toggles) input(id).checked = o[id]
    for (const id of sliders) input(id).value = String(o[id])
    select('language').value = o.language
    element('shortcuts').replaceChildren(
      ...shortcuts.map(([key, text]) => {
        const row = document.createElement('div'),
          kbd = document.createElement('kbd')
        kbd.textContent = key
        row.append(kbd, text)
        return row
      }),
    )
    select('gameSpeed').value = String(o.gameSpeed)
    this.outputs()
    this.renderMods()
    select('track').value = this.media().tracks.includes(o.track) ? o.track : 'auto'
  }
  private report(message: string, alarm = false) {
    const box = element('modReport')
    box.textContent = message
    box.classList.toggle('alarm', alarm)
  }
  private renderMods() {
    const wrap = element('modList'),
      list = available(this.data, this.draft),
      plan = this.draft.plan
    const track = select('track'),
      media = this.media(),
      song = track.value
    track.replaceChildren(
      new Option(tr('自动播放'), 'auto'),
      ...media.tracks.map((k) => new Option(k.slice(0, -4), k)),
    )
    track.value = media.tracks.includes(song) ? song : 'auto'
    button('listen').disabled = !media.tracks.length
    button('sample').disabled = !plan.enabled.includes(roster.id)
    button('resourceInfo').textContent = media.warnings.length
      ? tr('检查缺少的资源 · {0} 项', media.warnings.length)
      : tr('查看本地资源')
    const issues = dependencyIssues(list)
    const top = wrap.scrollTop
    const exports = wrap.querySelector('.exportList')
    wrap.replaceChildren()
    if (exports) wrap.append(exports)
    for (const [i, id] of plan.order.entries()) {
      const item = list.get(id)!,
        row = document.createElement('div'),
        n = document.createElement('span')
      row.className = 'modRow'
      row.dataset.id = id
      n.className = 'index'
      n.textContent = String(i + 1).padStart(2, '0')
      const label = document.createElement('label'),
        check = document.createElement('input')
      check.type = 'checkbox'
      const blocked = issues.get(id)
      check.disabled = !!blocked
      check.checked = plan.enabled.includes(id)
      row.classList.toggle('enabled', check.checked)
      check.setAttribute('aria-label', tr('启用 {0}', title(id)))
      const info = document.createElement('span'),
        name = document.createElement('strong'),
        detail = document.createElement('small')
      name.textContent = title(id) + (item.viewOnly ? tr(' · 仅表现') : '')
      const deps = Object.keys(item.requires ?? {}).map(title)
      const after = item.loadAfter ?? []
      detail.textContent =
        (titles[id] ? id + '  ·  ' : '') +
        'v' +
        item.version +
        (deps.length ? tr('  ·  依赖 {0}', deps.join(tr('、'))) : '') +
        (after.length ? tr(' · 排在 {0} 之后', after.map(title).join(tr('、'))) : '')
      if (this.data.missingMods?.includes(id)) {
        row.classList.add('unavailable')
        detail.textContent = tr('未安装 · {0}', knownMods[id] ?? id)
      } else if (blocked) {
        row.classList.add('unavailable')
        detail.textContent = tr('不可用 · 缺少依赖或版本不符 · {0}', blocked.join(', '))
      }
      info.append(name, detail)
      label.append(check, info)
      const actions = document.createElement('div')
      actions.className = 'move'
      const change = (fn: () => Plan) => {
        try {
          const next = fn()
          this.draft.plan = next
          const missing = this.media().warnings.length > 0
          this.report(
            (differences(plan, next) || tr('顺序已更新')) +
              (missing ? tr('。部分资源缺失，请在基本设置检查。') : ''),
            !next.enabled.includes(id) && plan.enabled.includes(id),
          )
          this.renderMods()
        } catch (error) {
          check.checked = plan.enabled.includes(id)
          this.report(modError(error), true)
        }
      }
      check.onchange = () => change(() => toggleMod(list, plan, id, check.checked))
      for (const step of [-1, 1] as const) {
        const b = document.createElement('button')
        b.type = 'button'
        b.dataset.step = String(step)
        b.disabled = i + step < 0 || i + step >= plan.order.length
        b.setAttribute('aria-label', (step === 1 ? tr('下移 ') : tr('上移 ')) + title(id))
        b.textContent = step === 1 ? '↓' : '↑'
        b.onclick = () => change(() => moveMod(list, plan, id, step))
        actions.append(b)
      }
      if (this.draft.imports.some((p) => p.id === id)) {
        const remove = document.createElement('button')
        remove.type = 'button'
        remove.textContent = tr('移除')
        remove.onclick = () => {
          const off = toggleMod(list, plan, id, false)
          this.draft.imports = this.draft.imports.filter((p) => p.id !== id)
          this.draft.plan = defaultPlan(available(this.data, this.draft), off)
          this.renderMods()
          this.report(tr('已移除 {0}。{1}', id, differences(plan, off)))
        }
        actions.append(remove)
      }
      row.append(n, label, actions)
      wrap.append(row)
    }
    for (const [id, pkg] of Object.entries(knownMods)) {
      if (list.has(id)) continue
      const row = document.createElement('div')
      row.className = 'modRow unavailable'
      row.dataset.id = id
      const info = document.createElement('label'),
        check = document.createElement('input')
      check.type = 'checkbox'
      check.disabled = true
      const names = document.createElement('span'),
        name = document.createElement('strong'),
        detail = document.createElement('small')
      name.textContent = title(id)
      detail.textContent = tr('未安装 · {0}', pkg)
      names.append(name, detail)
      info.append(check, names)
      row.append(document.createElement('span'), info)
      wrap.append(row)
    }
    wrap.scrollTop = top
  }
}
