import { tr } from '@ra2remake/view/mods/language.js'

type ExportedMod = { name: string; id: string; version: string; revision: string }

// Shared by Settings and the MOD editor. Installed packages stay in their
// own list, with separate enable/disable controls.
export function exportList() {
  const host = document.createElement('section')
  host.className = 'exportList'
  const title = document.createElement('strong')
  title.textContent = tr('已导出的 MOD')
  const note = document.createElement('small')
  host.append(title, note)
  async function load() {
    const response = await fetch('/editor/exports?tool=mod')
    if (response.status === 404) {
      host.hidden = true
      return
    }
    if (!response.ok) throw Error()
    const entries: ExportedMod[] = await response.json()
    if (!entries.length) note.textContent = tr('暂无导出包')
    for (const entry of entries) {
      const row = document.createElement('div'),
        label = document.createElement('span'),
        remove = document.createElement('button')
      label.textContent = entry.name + ' · ' + entry.id + ' · v' + entry.version
      remove.type = 'button'
      remove.className = 'danger'
      remove.textContent = tr('删除')
      remove.onclick = async () => {
        if (!confirm(tr('删除导出目录 mods/{0}？不会卸载已安装的 MOD。', entry.name))) return
        remove.disabled = true
        try {
          const r = await fetch('/editor/delete?tool=mod', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-RTS-Editor': '1' },
            body: JSON.stringify({ id: entry.name, confirm: entry.name, revision: entry.revision }),
          })
          if (!r.ok) throw Error()
          row.remove()
          note.textContent = tr('已删除导出包 {0}', entry.name)
        } catch {
          note.textContent = tr('删除失败，请重新打开列表后重试。')
          remove.disabled = false
        }
      }
      row.append(label, remove)
      host.append(row)
    }
  }
  void load().catch(() => {
    note.textContent = tr('无法读取导出列表')
  })
  return host
}
