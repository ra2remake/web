import { warningText } from './captions.js'
import { tr, localTable } from '@ra2remake/view/mods/language.js'
import type { BattleCatalog, MediaKind } from '@ra2remake/view/apps/bridge.js'
import type { Plan } from '@ra2remake/game/apps/mods.js'
import { titles } from '@ra2remake/view/mods/labels.js'
import { expansion, roster } from '@ra2remake/game/mods/editions.js'
import { button, element } from './client.js'

const names: Record<MediaKind, string> = localTable(() => ({
  art: tr('美术'),
  sound: tr('音效'),
  music: tr('音乐'),
}))
export class Media {
  readonly params: string
  readonly tracks: string[]
  readonly warnings
  readonly panels: Set<string>
  readonly yr: boolean
  readonly ids: string[]
  constructor(
    readonly catalog: BattleCatalog,
    plan: Plan,
  ) {
    this.ids = plan.enabled.filter((id) => Object.hasOwn(catalog.panels, id))
    this.yr = this.ids.includes(expansion.id)
    this.params = new URLSearchParams({ yr: this.yr ? '1' : '0', mods: this.ids.join(',') }).toString()
    this.tracks = [...new Set(this.ids.flatMap((id) => catalog.tracks[id] ?? []))]
    this.panels = new Set(this.ids.flatMap((id) => catalog.panels[id] ?? []))
    this.warnings = catalog.media.filter((w) => this.ids.includes(w.mod))
  }
  url(path: 'panel' | 'music' | 'audio', key: string) {
    return (
      '/battle/' +
      path +
      '?' +
      this.params +
      '&' +
      (path === 'audio' ? 'clip' : 'name') +
      '=' +
      encodeURIComponent(key)
    )
  }
  panel(key: string) {
    return this.panels.has(key) ? 'url("' + this.url('panel', key) + '")' : ''
  }
  skin() {
    const style = document.documentElement.style
    const set = (name: string, key: string) => style.setProperty('--' + name, this.panel(key))
    set('button-rest', 'off')
    set('button-hot', 'on')
    set('button-down', 'press')
    set('lobby-art', this.yr ? 'lobby' : 'title')
    set('settings-art', this.yr ? 'settings' : 'backdrop')
    const key = this.yr && this.panels.has('intro') ? 'intro' : 'title'
    const cover = element<HTMLImageElement>('cover')
    cover.onerror = () => {
      cover.hidden = true
      element('fallbackTitle').hidden = false
    }
    cover.hidden = !this.panels.has(key)
    element('fallbackTitle').hidden = !cover.hidden
    if (!cover.hidden) cover.src = this.url('panel', key)
    element('series').textContent = this.yr ? tr('红色警戒 2') : tr('命令与征服')
    element('editionName').textContent = this.yr ? tr('尤里的复仇') : tr('红色警戒 2')
    const ready = this.catalog.available && this.ids.includes(roster.id)
    button('skirmish').disabled = !ready
    button('preferences').disabled = false
  }
  notice(id: string, extra: string[] = []) {
    const ctl = button(id)
    const offline = !this.catalog.available
    const issues = this.warnings.length + this.catalog.warnings.length + extra.length
    ctl.hidden = !issues && !offline
    ctl.textContent = offline
      ? tr('缺少游戏数据 · 查看导入方法')
      : tr('资源警告 {0} 项 · 查看补放目录', issues)
    ctl.onclick = () => this.details(extra)
  }
  details(extra: string[] = []) {
    const target = element('fileReport')
    target.replaceChildren()
    function line(text: string, tag = 'p') {
      const p = document.createElement(tag)
      p.textContent = text
      target.append(p)
    }
    if (!this.catalog.available) {
      line(tr('无法载入本地对局数据'), 'h2')
      line(tr('请在工作区的 mods 目录补齐规则和地图数据，在 assets 目录补齐各 MOD 的私有资源。'))
      line(tr('请参阅 docs/HANDOFF.md，按目录恢复本地数据后重新运行 npm start。'))
      line(tr('游戏文件示例'), 'h2')
      line('game/YR/ra2.mix · game/YR/ra2md.mix', 'code')
      line(tr('单独补放美术、音效和音乐可使用以下目录'), 'h2')
      for (const folder of ['ra2', 'yr']) line('.local/game/' + folder + '/{art,sound,music}/', 'code')
    } else {
      line(tr('资源读取顺序'), 'h2')
      line(
        tr(
          '先读取已启用 MOD 的 assets 目录。缺失的文件可从你持有的游戏中复制到下方游戏目录，保留文件名，然后重新启动本地服务。',
        ),
      )
      line(tr('assets/<MOD 目录>/assets/{art,sound,music}/'), 'code')
      if (!this.warnings.length && !extra.length) line(tr('当前启用的 MOD 没有缺失的已声明文件。'))
      for (const issue of this.warnings) {
        line((titles[issue.mod] ?? issue.mod) + ' · ' + names[issue.category], 'h2')
        line(
          (issue.count ? tr('MOD 中缺少 {0} 个文件', issue.count) : tr('MOD 资源目录为空')) +
            (issue.fallback ? tr('，已从游戏目录补入 {0} 个。', issue.fallback) : tr('。')),
        )
        if (issue.files.length)
          line(issue.files.join(tr('、')) + (issue.count > issue.files.length ? tr(' 等') : ''))
        line(issue.destination, 'code')
      }
      if (this.warnings.length) line(tr('已分装的资源可以按 MOD 目录直接复制，补齐后请重启服务。'))
      if (extra.length) {
        line(tr('战场资源'), 'h2')
        line(tr('可在 .local/game/{0}/art/ 中补放对应美术文件。', this.yr ? 'yr' : 'ra2'))
        for (const item of extra.slice(0, 30)) line(warningText(item))
      }
    }
    for (const note of this.catalog.warnings) line(warningText(note))
    const dialog = element<HTMLDialogElement>('resources')
    if (!dialog.open) dialog.showModal()
  }
}
