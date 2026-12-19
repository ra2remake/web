import { lightLabel } from './environment.js'
import { mapTitle } from './captions.js'
import { tr } from '@ra2remake/view/mods/language.js'
import type { Preview } from '@ra2remake/view/apps/bridge.js'
import { element } from './client.js'
import type { Entry } from './client.js'
import { colors } from './textures.js'

export class MapPreview {
  private readonly canvas = element<HTMLCanvasElement>('preview')
  private readonly base = document.createElement('canvas')
  private entry = ''
  private data?: Preview
  private request?: AbortController
  private readonly circles: { x: number; y: number; index: number }[] = []
  private slots() {
    return [...document.querySelectorAll<HTMLSelectElement>('#playersList .slot')]
  }
  constructor() {
    this.canvas.onclick = (event) => {
      const rect = this.canvas.getBoundingClientRect()
      const x = ((event.clientX - rect.left) * this.canvas.width) / rect.width,
        y = ((event.clientY - rect.top) * this.canvas.height) / rect.height
      const hit = this.circles.find((p) => Math.hypot(p.x - x, p.y - y) < 25)
      const slots = this.slots(),
        one = slots[0]
      if (!hit || !one) return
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
      if (result.width && result.height) {
        this.base.width = result.width
        this.base.height = result.height
        const ctx = this.base.getContext('2d')!,
          buffer = ctx.createImageData(result.width, result.height)
        const binary = atob(result.rgb)
        for (let j = 0, i = 0; j < binary.length; j += 3, i += 4) {
          buffer.data[i] = binary.charCodeAt(j)
          buffer.data[i + 1] = binary.charCodeAt(j + 1)
          buffer.data[i + 2] = binary.charCodeAt(j + 2)
          buffer.data[i + 3] = 255
        }
        ctx.putImageData(buffer, 0, 0)
      }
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
    const width = Math.min(canvas.width - 36, (canvas.height - 36) * data.aspect),
      height = width / data.aspect
    const left = (canvas.width - width) / 2,
      top = (canvas.height - height) / 2
    const c = canvas.getContext('2d')!
    c.clearRect(0, 0, canvas.width, canvas.height)
    if (data.width) c.drawImage(this.base, left, top, width, height)
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.font = 'bold 23px Segoe UI'
    this.circles.length = 0
    for (const [index, p] of data.markers.entries()) {
      const player = slots.findIndex((s) => s.value === String(index)) + 1
      const x = Math.min(canvas.width - 22, Math.max(22, left + width * p.x))
      let y = Math.min(canvas.height - 22, Math.max(22, top + height * p.y))
      // Closely grouped land-rush markers still need separate hit areas.
      const original = y,
        sign = y > canvas.height / 2 ? -1 : 1
      for (let k = 1; k <= 8 && this.circles.some((q) => Math.hypot(q.x - x, q.y - y) < 43); k++) {
        y = original + sign * (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 43
        if (y < 22 || y > canvas.height - 22) y = original + sign * k * 43
      }
      if (y !== original) {
        c.strokeStyle = '#eee'
        c.lineWidth = 2
        c.beginPath()
        c.moveTo(x, original)
        c.lineTo(x, y)
        c.stroke()
      }
      this.circles.push({ x, y, index })
      c.beginPath()
      c.arc(x, y, 18, 0, Math.PI * 2)
      c.fillStyle = player ? (colors[Number(tones[player - 1]?.value ?? player)] ?? '#ccc') : '#242d37'
      c.fill()
      c.lineWidth = 5
      c.strokeStyle = '#060b12'
      c.stroke()
      c.lineWidth = player === 1 ? 4 : 2
      c.strokeStyle = player === 1 ? '#ffe06b' : '#f8fafc'
      c.stroke()
      const tone = Number.parseInt(String(c.fillStyle).slice(1), 16)
      c.fillStyle =
        (tone >> 16) * 0.299 + ((tone >> 8) & 255) * 0.587 + (tone & 255) * 0.114 >= 138
          ? '#0b131d'
          : 'white'
      c.fillText(String(index + 1), x, y)
    }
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
      : tr('{0}点击编号更换玩家 1 的位置', data.width ? '' : tr('无预览图 · '))
  }
}
