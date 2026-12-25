import { mapTitle } from './captions.js'
import { tr, language, resolveText, localTable } from '@ra2remake/view/mods/language.js'
import { check } from '@ra2remake/engine/packages/contracts/data.js'
import type { Archive, Launch } from '@ra2remake/engine/apps/local-match.js'
import { MAX_FILE_BYTES, readRecord } from '@ra2remake/engine/apps/local-match.js'
import { button, element, input, clock, say, countryName } from './client.js'
import type { Client } from './client.js'
import type { Land } from './land.js'
import { listFiles, readFile, storeFile, removeFile } from './archive-db.js'
import type { EntryInfo, Kind } from './archive-db.js'

type Current = { game: Client; launch: Launch; land: Land }
const names: Record<Kind, string> = localTable(() => ({ save: tr('存档'), replay: tr('录像') }))
const reasons: Record<string, string> = localTable(() => ({
  INVALID_HEADER: tr('无法识别文件头'),
  FILE_VERSION_UNSUPPORTED: tr('文件版本不受支持，请使用匹配的游戏版本'),
  FILE_CHECKSUM_MISMATCH: tr('文件校验失败，内容可能已损坏'),
  FILE_LENGTH_MISMATCH: tr('文件长度不符，可能未下载完整'),
  FILE_TOO_LARGE: tr('文件超过 64 MiB 限制'),
  MAP_DIGEST_MISMATCH: tr('地图内容已变更，请恢复匹配的地图'),
  MAP_MISSING: tr('未安装这张地图，请安装并更新地图索引'),
  MOD_MISSING: tr('缺少依赖，请安装对应的 MOD'),
  MOD_DIGEST_MISMATCH: tr('MOD 内容不匹配，请安装记录中的版本'),
  SIMULATION_INCOMPATIBLE: tr('模拟规则或引擎版本不匹配'),
  INVALID_OBSERVATION_NOTES: tr('视野记录与玩家席位不匹配'),
  REPLAY_EARLY_END: tr('对局提前结束，已停止播放，帧号为'),
  INVALID_CHECKPOINT: tr('录像检查点无效'),
  TRUNCATED_INPUT: tr('录像指令记录不完整'),
  SEQUENCE_GAP: tr('输入序号不连续'),
  COMPILER_INCOMPATIBLE: tr('规则编译版本不匹配'),
  SNAPSHOT_MISMATCH: tr('对局状态校验失败'),
  MOD_ORDER: tr('MOD 加载顺序不一致'),
  BOT_VERSION_INCOMPATIBLE: tr('电脑策略版本不兼容'),
  INVALID_FILE_BODY: tr('文件正文无效'),
  REPLAY_DIVERGENCE: tr('录像与记录不一致，已停止播放。校验区间与摘要'),
  MISSING_LOCAL_FILE: tr('记录已被删除，请重新打开列表'),
}))
export function archiveError(error: unknown) {
  if (error instanceof SyntaxError) return tr('文件格式无效或内容不完整')
  if (error instanceof DOMException) return tr('浏览器本地存储不可用或空间不足，可从文件打开。')
  const message = error instanceof Error ? error.message : String(error)
  return message
    .split('\n')
    .map((line) => {
      const code = line.split(' ')[0]!
      return Object.hasOwn(reasons, code) ? reasons[code] + line.slice(code.length) : line
    })
    .join('\n')
}
export function download(kind: Kind, name: string, text: string) {
  const link = document.createElement('a')
  const url = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' }))
  link.href = url
  link.download = name.replace(/[^\p{L}\p{N}_. -]/gu, '_') + (kind === 'save' ? '.rtssave' : '.rtsreplay')
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
function fileMap(file: EntryInfo) {
  return file.titles ? resolveText(file.titles, file.map) : file.map
}
function fileCountries(file: EntryInfo) {
  return file.countryIds?.map(countryName).join(' / ') ?? file.countries
}
function fileName(file: EntryInfo) {
  if (!file.generated) return file.label
  return (
    (file.generated === 'auto'
      ? tr('最近战斗 · ')
      : file.generated === 'quick'
        ? tr('快速存档 · ')
        : '') +
    fileMap(file) +
    ' ' +
    clock(file.end, file.tickRate)
  )
}
function notice(text: string, error = false) {
  const out = element('archiveNotice')
  out.textContent = text
  out.toggleAttribute('data-error', error)
}
export class LibraryPanel {
  private dialog = element<HTMLDialogElement>('libraryBox')
  private tab: Kind = 'save'
  private selected: EntryInfo | undefined
  private busy = false
  private revision = 0
  private saving = false
  constructor(
    private current: () => Current | undefined,
    private load: (file: Archive) => Promise<void>,
  ) {
    element('archiveHost').textContent = location.host
    button('library').onclick = button('files').onclick = () => this.open()
    button('resultFilm').onclick = () => {
      element<HTMLDialogElement>('over').close()
      this.open('replay')
    }
    button('showSaves').onclick = () => void this.refresh('save')
    button('showFilms').onclick = () => void this.refresh('replay')
    button('makeSave').onclick = () => void this.write('save')
    button('makeFilm').onclick = () => void this.write('replay')
    const picker = input('filePicker')
    button('openFile').onclick = () => picker.click()
    picker.onchange = () => {
      const file = picker.files?.[0]
      picker.value = ''
      if (file)
        void this.read(async () => {
          check(file.size <= MAX_FILE_BYTES, 'FILE_TOO_LARGE')
          return file.text()
        })
    }
    button('loadFile').onclick = () => {
      const id = this.selected?.id
      if (id) void this.read(() => readFile(id))
    }
    button('exportFile').onclick = () => void this.export()
    button('removeFile').onclick = () => void this.remove()
    this.dialog.oncancel = (e) => {
      if (this.busy) e.preventDefault()
    }
    document.addEventListener(
      'keydown',
      (e) => {
        if (e.altKey || e.metaKey || document.querySelector('dialog[open]') || !element('loading').hidden)
          return
        if (
          (e.key === 'F8' && document.body.dataset.page !== 'battle') ||
          (e.ctrlKey && e.key.toLowerCase() === 's' && document.body.dataset.page === 'battle')
        ) {
          e.preventDefault()
          e.stopImmediatePropagation()
          if (e.repeat) return
          if (this.current()?.game.online) button('serverSave').click()
          else if (e.key === 'F8') this.open()
          else if (this.current()?.game.match.replay || this.current()?.game.match.ended)
            this.open('replay')
          else void this.write('save', 'quick')
        }
      },
      true,
    )
  }
  open(
    tab: Kind = this.current()?.game.match.ended || this.current()?.game.match.replay ? 'replay' : 'save',
  ) {
    const live = this.current()?.game
    element('archiveCurrent').hidden = !live || !!live.match.replay
    input('archiveName').value = ''
    button('makeSave').disabled = !!live?.match.ended
    input('archiveName').placeholder = live
      ? mapTitle(live.entry) + ' · ' + clock(live.time, live.rules.tickRate)
      : tr('记录名称')
    if (!this.dialog.open) this.dialog.showModal()
    void this.refresh(tab)
  }
  private select(file?: EntryInfo) {
    this.selected = file
    for (const id of ['loadFile', 'removeFile', 'exportFile']) button(id).disabled = !file
    for (const row of element('archiveList').querySelectorAll('button'))
      row.setAttribute('aria-pressed', String(row.dataset.id === file?.id))
    const del = button('removeFile')
    delete del.dataset.confirm
    del.textContent = tr('删除')
    notice(
      file
        ? tr(
            '{0}  ·  {1} KiB  ·  第 {2}{3} 帧',
            fileCountries(file),
            Math.ceil(file.bytes / 1024),
            file.kind === 'replay' ? tr('{0} 至 ', file.first) : '',
            file.end,
          )
        : '',
    )
  }
  private async refresh(kind: Kind, id?: string) {
    const revision = ++this.revision
    this.tab = kind
    const list = element('archiveList')
    list.replaceChildren()
    this.select()
    button('showSaves').setAttribute('aria-pressed', String(kind === 'save'))
    button('showFilms').setAttribute('aria-pressed', String(kind === 'replay'))
    button('loadFile').textContent = kind === 'save' ? tr('读取存档') : tr('播放录像')
    try {
      const files = await listFiles()
      if (revision !== this.revision) return
      const shown = files.filter((f) => f.kind === kind)
      for (const file of shown) {
        const row = document.createElement('button')
        row.className = 'record'
        row.dataset.id = file.id
        const date = new Date(file.date).toLocaleString(language, { hour12: false })
        const time = clock(file.end, file.tickRate)
        for (const [tag, text] of [
          ['b', fileName(file)],
          ['time', time],
          ['small', fileMap(file) + ' · ' + fileCountries(file)],
          ['span', date],
        ] as const) {
          const field = document.createElement(tag)
          field.textContent = text
          row.append(field)
        }
        row.onclick = () => this.select(file)
        row.ondblclick = () => button('loadFile').click()
        list.append(row)
      }
      this.select(shown.find((f) => f.id === id) ?? shown[0])
      if (!shown.length) {
        const empty = document.createElement('p')
        empty.textContent =
          kind === 'save'
            ? tr('还没有存档\n对局中按 Ctrl+S 快速保存，或从文件打开。')
            : tr('还没有录像\n对局中可随时保存录像，结算时自动保留最近一局。')
        list.append(empty)
      }
    } catch (error) {
      notice(archiveError(error), true)
    }
  }
  private async read(get: () => Promise<string>) {
    if (this.busy) return
    this.busy = true
    this.dialog.inert = true
    notice(tr('正在校验文件和对局依赖…'))
    try {
      const file = readRecord(await get())
      await this.load(file)
      this.dialog.close()
    } catch (error) {
      notice(tr('未载入，原对局已保留。{0}', archiveError(error)), true)
    } finally {
      this.busy = false
      this.dialog.inert = false
    }
  }
  private async export() {
    const file = this.selected
    if (!file) return
    try {
      download(file.kind, fileName(file), await readFile(file.id))
    } catch (error) {
      notice(archiveError(error), true)
    }
  }
  private async remove() {
    const file = this.selected
    if (!file) return
    const del = button('removeFile')
    if (del.dataset.confirm !== file.id) {
      del.dataset.confirm = file.id
      del.textContent = tr('确认删除')
      notice(tr('再次点击将删除「{0}」。选择其他记录可取消。', fileName(file)))
      return
    }
    try {
      await removeFile(file.id)
      await this.refresh(this.tab)
    } catch (error) {
      notice(archiveError(error), true)
    }
  }
  async write(kind: Kind, mode: 'quick' | 'auto' | 'manual' = 'manual') {
    const live = this.current()
    if (
      !live ||
      live.game.online ||
      live.game.match.replay ||
      this.busy ||
      (this.saving && mode !== 'auto')
    )
      return
    const { game, launch, land } = live
    const customName = mode === 'manual' && input('archiveName').value.trim()
    const label =
      customName ||
      (mode === 'auto' ? tr('最近战斗 · ') : mode === 'quick' ? tr('快速存档 · ') : '') +
        mapTitle(game.entry) +
        ' ' +
        clock(game.time, game.rules.tickRate)
    const info = (s: string, err = false) => {
      if (mode === 'manual') notice(s, err)
      else if (mode === 'auto') element('autoResult').textContent = s
      else say(s, err)
    }
    try {
      if (mode !== 'auto') this.saving = true
      info(tr('正在保存{0}…', names[kind]))
      const text =
        kind === 'save'
          ? game.match.saveGame(launch, game.saveNotes(land.center, land.zoom))
          : game.match.recording(launch)
      const summary = readRecord(text)
      // HTTP test hosts support getRandomValues but may lack randomUUID.
      const id =
        mode === 'auto'
          ? 'latest'
          : (crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-'))
      const meta: EntryInfo = {
        id,
        label,
        kind,
        map: game.entry.title,
        titles: game.entry.names,
        ...(!customName ? { generated: mode } : {}),
        countryIds: game.rules.map.players.map((p) => game.rules.map.match!.countries[p]!),
        first: summary.first,
        end: summary.end,
        tickRate: summary.tickRate,
        countries: game.rules.map.players
          .map((p) => countryName(game.rules.map.match!.countries[p]!))
          .join(' / '),
        date: Date.now(),
        bytes: new Blob([text]).size,
      }
      try {
        await storeFile(meta, text)
      } catch {
        if (mode !== 'auto') download(kind, label, text)
        info(
          mode === 'auto' ? tr('浏览器空间不足，未保存自动录像。') : tr('本地写入失败，已改用文件下载。'),
          true,
        )
        return
      }
      if (this.dialog.open) await this.refresh(kind, id)
      info(mode === 'auto' ? tr('已自动保存最近一局录像。') : tr('已保存{0} · {1}', names[kind], label))
    } catch (error) {
      info(tr('保存失败 · {0}', archiveError(error)), true)
    } finally {
      if (mode !== 'auto') this.saving = false
    }
  }
}
