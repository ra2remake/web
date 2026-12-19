import type { Point } from '@ra2remake/engine/modules/tactics/api.js'
type Scar = Point & { at: number }

// Identity is per impact. Entries disappear with the bounded effect list,
// including on observer changes and seeks. Camera pans require no update.
const images = new WeakMap<Scar, HTMLCanvasElement>()
const radius = 28
const factor = 3
function create(spot: Scar) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 2 * factor * radius
  const c = canvas.getContext('2d')!
  c.scale(factor, factor)
  c.translate(radius, radius)
  c.globalAlpha = 0.74
  // Stable per impact. Vary the lip, ejecta and depth without consuming simulation RNG.
  let seed = (spot.x * 1171 + spot.y * 317 + spot.at * 173) >>> 0
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  c.rotate((random() - 0.5) * 0.4)
  c.scale(0.8 + random() * 0.48, 0.43 + random() * 0.19)
  const rim = Array.from({ length: 18 }, (_, i) => {
    const a = (i * Math.PI) / 9,
      r = 8 + random() * 3.6
    return [Math.cos(a) * r, Math.sin(a) * r] as const
  })
  c.fillStyle = '#35261bc0'
  for (let i = 0; i < 18; i++) {
    const a = random() * Math.PI * 2,
      r = 11 + random() * 7
    c.fillRect(r * Math.cos(a), r * Math.sin(a), 0.8 + random() * 1.8, 1 + random() * 2)
  }
  const gradient = c.createRadialGradient(-2, -3, 1, 0, 0, 11)
  gradient.addColorStop(0, '#120d0a')
  gradient.addColorStop(0.57, '#372619')
  gradient.addColorStop(0.83, '#75583a')
  gradient.addColorStop(1, '#46312190')
  c.fillStyle = gradient
  c.beginPath()
  for (const [x, y] of rim) c.lineTo(x, y)
  c.closePath()
  c.fill()
  c.strokeStyle = '#d1ae7999'
  c.lineWidth = 1.5
  c.beginPath()
  for (const [x, y] of rim.slice(1, 9)) c.lineTo(x, y)
  c.stroke()

  images.set(spot, canvas)
  return canvas
}
export function paintCrater(c: CanvasRenderingContext2D, spot: Scar) {
  c.globalAlpha = Math.min(1, c.globalAlpha / 0.74)
  c.drawImage(images.get(spot) ?? create(spot), -radius, -radius, radius * 2, radius * 2)
}
