import type { Client } from './client.js'
import type { Point, WitnessedUnit } from '@ra2remake/engine/modules/tactics/api.js'
import { heightPixels, subcell } from './motion.js'

export type EffectView = Pick<Client, 'sprites' | 'rules' | 'time' | 'notices'> &
  Partial<Pick<Client, 'row' | 'broken' | 'view'>>
export function offsetPixels(p: Point, offset?: Point) {
  return offset
    ? { x: p.x + (30 * (offset.x - offset.y)) / 256, y: p.y + (15 * (offset.x + offset.y)) / 256 }
    : p
}

export function airLift(g: EffectView, u: WitnessedUnit, z = u.altitude ?? u.crash?.height) {
  const cfg = g.rules.strategy,
    d = cfg?.products[u.unit]
  const height =
    z ?? (cfg?.timing && d?.fixedWing ? (d.flightLevel ?? cfg.timing.flightLevel) : undefined)
  return height !== undefined ? heightPixels(height) : (g.sprites.actor(u.unit)?.lift ?? 55)
}
export function contact(g: EffectView, p: Point, u?: WitnessedUnit, tracked = false, height?: number) {
  if (!u) return p
  // A homing trace already follows the current interpolated XY. Other
  // effects must keep the position observed at the time of the event.
  if (!tracked) p = offsetPixels(p, u.displacement)
  if (u.airborne) return { x: p.x, y: p.y - airLift(g, u, height) }
  return !u.displacement && g.rules.strategy?.products[u.unit]?.group === 'infantry'
    ? subcell(p, u.subcell)
    : p
}
export function fx(
  c: CanvasRenderingContext2D,
  g: EffectView,
  p: Point,
  name: string,
  age: number,
  owner = 0,
) {
  const key = 'fx:' + name,
    b = g.sprites
  if (age < 0 || age >= 180) return false
  const timing = b.animation(key)
  const length =
    timing && timing.repeats > 1
      ? (b.size(key) + (timing.end - timing.loop) * (timing.repeats - 1)) / Math.max(0.01, timing.rate)
      : b.duration(key)
  if (age >= length) return false
  const i = b.sample(key, age)
  if (b.size(key + ':shadow')) b.draw(c, key + ':shadow', p.x, p.y, 0, i)
  return b.draw(c, key, p.x, p.y, owner, i)
}

export function glow(c: CanvasRenderingContext2D, p: Point, r: number, rgb: string, opacity: number) {
  if (r <= 0 || opacity <= 0) return
  c.save()
  c.globalCompositeOperation = 'lighter'
  c.globalAlpha *= Math.min(1, opacity)
  const light = c.createRadialGradient(p.x, p.y, 0, p.x, p.y, r)
  light.addColorStop(0, '#fffbd9')
  light.addColorStop(0.26, rgb + 'aa')
  light.addColorStop(1, rgb + '00')
  c.fillStyle = light
  c.fillRect(p.x - r, p.y - r, r * 2, r * 2)
  c.restore()
}
export function sparks(c: CanvasRenderingContext2D, p: Point, t: number, seed: number, quantity = 5) {
  if (t < 0 || t > 6) return
  c.save()
  c.globalCompositeOperation = 'lighter'
  c.globalAlpha *= 1 - t / 6
  c.lineWidth = 1.4
  c.strokeStyle = '#ffcc65'
  c.beginPath()
  for (let i = 0; i < quantity; i++) {
    const u = seed * 13 + i * 2.4
    const x = Math.cos(u) * (3 + (i % 3))
    const y = Math.sin(u) * 2 - 3
    c.moveTo(p.x + x * t, p.y + y * t + t * t * 0.64)
    c.lineTo(p.x + x * (t + 1), p.y + y * (t + 1) + t * t * 0.64)
  }
  c.stroke()
  c.restore()
}
export { isWater } from '@ra2remake/view/apps/render/poses.js'
