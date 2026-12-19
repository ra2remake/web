import { transfer, type ImportKind, type ImportResult } from '@ra2remake/view/apps/import/transfer.js'
import { tr } from '@ra2remake/view/mods/language.js'
import { button, element, input } from './client.js'

export function bindImports() {
  const status = element('importStatus'),
    progress = element<HTMLProgressElement>('importProgress')
  const reload = button('importReload'),
    resources = button('importResources'),
    maps = button('importMaps')
  reload.onclick = () => location.reload()
  function choose(kind: ImportKind, control: HTMLButtonElement, picker: HTMLInputElement) {
    control.onclick = () => picker.click()
    picker.onchange = async () => {
      const files = Array.from(picker.files ?? [])
      picker.value = ''
      if (!files.length) return
      resources.disabled = maps.disabled = reload.disabled = true
      progress.hidden = false
      progress.value = 0
      status.textContent = tr('正在读取文件…')
      try {
        const { prefix, header, items } = transfer(
          kind,
          files.map((file) => ({
            file,
            name: file.name,
            size: file.size,
            relative: file.webkitRelativePath,
          })),
        )
        const payload = new Blob([prefix, header, ...items.map((f) => f.file)], {
          type: 'application/octet-stream',
        })
        const result = await new Promise<ImportResult>((ok, fail) => {
          const req = new XMLHttpRequest()
          req.open('POST', '/import/' + kind)
          req.responseType = 'json'
          req.setRequestHeader('X-RTS-Import', '1')
          req.upload.onprogress = (e) => {
            if (e.lengthComputable) progress.value = (e.loaded * 100) / e.total
          }
          req.upload.onload = () => {
            progress.removeAttribute('value')
            status.textContent = tr('正在解包并验证，请稍候…')
          }
          req.onload = () =>
            req.status === 200 ? ok(req.response) : fail(Error(req.response?.error ?? 'IMPORT_FAILED'))
          req.onerror = req.onabort = () => fail(Error('IMPORT_IO'))
          req.send(payload)
        })
        const summary = tr(
          '新增 {0}，已存在 {1}，仅归档 {2}，失败 {3}。',
          result.imported,
          result.duplicates,
          result.archived,
          result.failed,
        )
        status.textContent = [
          summary,
          ...(result.music === 0 ? [tr('没有找到配套音乐，可从完整安装目录补充。')] : []),
          ...result.details.slice(0, 10),
        ].join('\n')
        reload.hidden = false
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        status.textContent = tr(
          '导入未完成。{0}',
          reason === 'ENOENT'
            ? tr('请先导入游戏资源。')
            : reason === 'MAP_BATCH_LIMIT'
              ? tr('一次最多选择 512 张地图。')
              : reason,
        )
      } finally {
        resources.disabled = maps.disabled = reload.disabled = false
        progress.hidden = true
      }
    }
  }
  choose('resources', resources, input('resourceDirectory'))
  choose('maps', maps, input('mapFiles'))
}
