import { lightLabel } from './environment.js'
import { mapTitle } from './captions.js'
import { tr } from '@ra2remake/view/mods/language.js'
import type { Preview } from '@ra2remake/view/apps/bridge.js'
import { element } from './client.js'
import type { Entry } from './client.js'
import { decodePreview, drawPreview } from './minimap.js'
import { canvasPoint } from './display.js'

export class MapPreview {
  private readonly canvas = element<HTMLCanvasElement>('preview')
  private readonly base = document.createElement('canvas')
  private entry = ''
  private data?: Preview
  private request?: AbortController
  private circles: { x: number; y: number; index: number }[] = []
  private slots() {
    return [...document.querySelectorAll<HTMLSelectElement>('#playersList .slot')]
  }
  constructor() {
    this.canvas.onclick = (event) => {
      const point = canvasPoint(this.canvas, event)
      const x = (point.x * this.canvas.width) / this.canvas.clientWidth,
        y = (point.y * this.canvas.height) / this.canvas.clientHeight
      const hit = this.circles.find((p) => Math.hypot(p.x - x, p.y - y) < 25)
      const slots = this.slots(),
        one = slots.find(
          (s) => s.parentElement?.querySelector<HTMLSelectElement>('.controller')?.value === 'human',
        )
      if (!hit || !one || one.disabled || document.querySelector('#roomMap #preview')) return
      one.value = String(hit.index)
      one.dispatchEvent(new Event('change', { bubbles: true }))
    }
  }
  async show(entry: Entry | undefined, params: string) {
    const key = entry ? entry.hash + ':' + params : ''
    element('previewTitle').textContent = entry ? mapTitle(entry) : ''
    element('previewLight').textContent = ''
    if (this.entry === key && this.data) {
      this.refresh()
      return
    }
    this.request?.abort()
    this.entry = key
    delete this.data
    this.circles.length = 0
    const c = this.canvas.getContext('2d')!
    c.clearRect(0, 0, this.canvas.width, this.canvas.height)
    const note = element('previewNote')
    note.textContent = ''
    if (!entry) return
    const request = (this.request = new AbortController())
    try {
      const response = await fetch('/battle/preview?map=' + entry.hash + '&' + params, {
        signal: request.signal,
      })
      if (!response.ok) throw Error('PREVIEW_FAILED')
      const result: Preview = await response.json()
      if (request.signal.aborted) return
      decodePreview(this.base, result)
      this.data = result
      this.refresh()
    } catch {
      if (!request.signal.aborted) note.textContent = tr('无法读入预览，请检查地图文件')
    }
  }
  refresh() {
    const data = this.data,
      canvas = this.canvas
    if (!data) return
    element('previewLight').textContent = lightLabel(data.lighting)
    const slots = this.slots()
    const tones = [...document.querySelectorAll<HTMLSelectElement>('#playersList .color')]
    this.circles = drawPreview(canvas, this.base, data, slots, tones)
    const note = element('previewNote')
    const extra = data.expansionContent
    const warning = extra?.terrain || extra?.actors
    note.classList.toggle('editionNotice', !!warning)
    note.textContent = warning
      ? tr(
          '本图使用尤里版{0}，关闭资料片将跳过其专属对象。',
          [extra.terrain ? tr('地形') : '', extra.actors ? tr('单位或建筑') : '']
            .filter(Boolean)
            .join(tr('和')),
        )
      : slots.length && slots.every((s) => s.disabled)
        ? tr('出生位置由地图固定')
        : tr('{0}点击编号更换玩家 1 的位置', data.width ? '' : tr('无预览图 · '))
  }
}
