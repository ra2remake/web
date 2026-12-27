import type { Preview } from '@ra2remake/view/apps/bridge.js'
import { colors } from './textures.js'

export function decodePreview(base: HTMLCanvasElement, result: Preview) {
  if (result.width && result.height) {
    base.width = result.width
    base.height = result.height
    const ctx = base.getContext('2d')!,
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
}
export function drawPreview(
  canvas: HTMLCanvasElement,
  base: HTMLCanvasElement,
  data: Preview,
  slots: HTMLSelectElement[] = [],
  tones: HTMLSelectElement[] = [],
) {
  const circles: { x: number; y: number; index: number }[] = []
  const width = Math.min(canvas.width - 36, (canvas.height - 36) * data.aspect),
    height = width / data.aspect
  const left = (canvas.width - width) / 2,
    top = (canvas.height - height) / 2
  const c = canvas.getContext('2d')!
  c.clearRect(0, 0, canvas.width, canvas.height)
  if (data.width) c.drawImage(base, left, top, width, height)
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.font = 'bold 23px Segoe UI'

  const fixed = slots.length > 0 && slots.every((s) => s.disabled)
  for (const [index, p] of data.markers.entries()) {
    const player = slots.findIndex((s) => s.value === String(index)) + 1
    if (fixed && !player) continue
    const x = Math.min(canvas.width - 22, Math.max(22, left + width * p.x))
    let y = Math.min(canvas.height - 22, Math.max(22, top + height * p.y))
    // Closely grouped land-rush markers still need separate hit areas.
    const original = y,
      sign = y > canvas.height / 2 ? -1 : 1
    for (let k = 0; k <= 2 * Math.ceil(canvas.height / 43); k++) {
      const candidate = original + sign * (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 43
      if (candidate < 22 || candidate > canvas.height - 22) continue
      if (!circles.some((q) => Math.hypot(q.x - x, q.y - candidate) < 43)) {
        y = candidate
        break
      }
    }
    if (y !== original) {
      c.strokeStyle = '#eee'
      c.lineWidth = 2
      c.beginPath()
      c.moveTo(x, original)
      c.lineTo(x, y)
      c.stroke()
    }
    circles.push({ x, y, index })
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

  return circles
}
