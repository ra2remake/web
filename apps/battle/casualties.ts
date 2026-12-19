import type { Point, Signal, WitnessedUnit } from '@ra2remake/engine/modules/tactics/api.js'
import { building } from '@ra2remake/engine/modules/tactics/api.js'
import { isWater } from './particles.js'
import { fx, contact, glow, sparks } from './particles.js'
import type { EffectView } from './particles.js'
import { direction } from './motion.js'

type Context = CanvasRenderingContext2D
type Hit = Extract<Signal, { subject?: WitnessedUnit }>

export function deathEffect(g: Pick<EffectView, 'sprites'>, u: WitnessedUnit, weapon?: string) {
  if (!weapon || g.sprites.actor(u.unit)?.nonHuman) return 1
  if (weapon === 'crush') return 0
  return g.sprites.trace(weapon)?.infDeath ?? 1
}

export function crashDelay(g: Pick<EffectView, 'sprites' | 'rules'>, u: WitnessedUnit) {
  if (!u.airborne) return 0
  if (u.crash) return u.crash.duration
  if (g.rules.strategy?.products[u.unit]?.group !== 'infantry') return 13
  const key = 'actor:' + u.unit + ':tumble:' + (u.facing % 8)
  return Math.max(8, Math.min(25, Math.round(g.sprites.duration(key)) || 13))
}

function infantry(
  c: Context,
  g: EffectView,
  p: Point,
  u: WitnessedUnit,
  n: number,
  wet: boolean,
  weapon?: string,
) {
  const b = g.sprites,
    dir = u.facing % 8
  const how = deathEffect(g, u, weapon)
  const variant = !wet && b.actor(u.unit)?.deathByDeployment ? (u.deployed ? 2 : 1) : how === 2 ? 2 : 1
  const key = 'actor:' + u.unit + ':'
  const wetPose = key + 'wetdie' + variant + ':' + dir
  if (u.airborne) {
    const pose = key + 'tumble:' + dir
    const length = crashDelay(g, u),
      lift = b.actor(u.unit)?.lift ?? 55
    if (n < length) {
      const at = { x: p.x, y: p.y + lift * (n / length) ** 2 }
      const body = b.size(pose) ? pose : key + 'hover:' + dir
      b.draw(c, body, at.x, at.y, u.owner, b.sample(body, n, 'once'))
      fx(c, g, at, 'smokey', n)
      return
    }
    p.y += lift
    n -= length
    if (!wet) fx(c, g, p, 's_bang48', n)
  }
  if (wet) {
    if (n < b.duration(wetPose)) b.draw(c, wetPose, p.x, p.y, u.owner, b.sample(wetPose, n))
    fx(c, g, p, 'h2o_exp3', n)
    return
  }
  if (how >= 3 && b.size('fx:die' + how)) {
    if (how === 4) {
      // FLAMEGUY starts with 32 runs of six directional frames.
      const age = n * 0.75
      const i = age < 24 ? ((7 - dir + 8) % 8) * 24 + (Math.floor(age) % 6) : 192 + Math.floor(age - 24)
      const a = ((dir - 1) * Math.PI) / 4
      if (i < b.size('fx:die4'))
        b.draw(
          c,
          'fx:die4',
          p.x + Math.cos(a) * Math.min(24, age),
          p.y + (Math.sin(a) * Math.min(24, age)) / 2,
          u.owner,
          i,
        )
    } else fx(c, g, p, 'die' + how, n, u.owner)
    return
  }
  if (weapon === 'crush') {
    if (n < 25) b.draw(c, 'fx:corpse' + (u.id % 6), p.x, p.y, u.owner, 0)
    return
  }
  const id = key + 'die' + variant + ':' + dir
  if (!b.size(id)) {
    fx(c, g, p, 'piff', n)
    return
  }
  if (n >= 70) return
  c.save()
  if (n > 50) c.globalAlpha *= (70 - n) / 20
  const frame = b.sample(id, n, 'once')
  b.draw(c, id + ':shadow', p.x, p.y, 0, frame)
  b.draw(c, id, p.x, p.y, u.owner, frame)
  c.restore()
}

function debris(c: Context, g: EffectView, p: Point, n: number, seed: number, count: number) {
  for (let i = 0; i < count; i++) {
    const age = n - (i % 4),
      t = age / (13 + ((seed + i * 11) % 15))
    if (t < 0 || t >= 1) continue
    const angle = i * 2.4 + seed
    const distance = (32 + ((seed + i * 31) % 96)) * t
    const x = p.x + Math.cos(angle) * distance
    const y = p.y + (Math.sin(angle) * distance) / 2
    const dy = 4 * t * (1 - t) * (20 + ((i * 29 + seed) % 55))
    c.fillStyle = '#110d1644'
    c.beginPath()
    c.ellipse(x, y, 4, 2, 0, 0, 2 * Math.PI)
    c.fill()
    g.sprites.draw(c, 'fx:scrap' + ((seed + 7 * i) % 20), x, y - dy, 0, age + i)
    if (i % 3 === 0) fx(c, g, { x, y: y - dy }, 'smokey', age)
  }
}

// Clip in water coordinates before rolling the ship. The deck, turrets and
// bow then disappear at different times as the hull lists and goes under.
function sinking(c: Context, g: EffectView, p: Point, u: WitnessedUnit, n: number) {
  const b = g.sprites,
    key = 'actor:' + u.unit,
    dir = ':dir' + direction(u.facing)
  const large = g.rules.units[u.unit]!.hp >= 600
  const span = large ? 49 : 34
  const age = Math.min(1, n / (large ? 67 : 48))
  const angle = ((u.facing - 1) * Math.PI) / 4
  const sign = u.id % 2 ? 1 : -1
  const at = (offset: number) => ({
    x: p.x + Math.cos(angle) * offset,
    y: p.y + (Math.sin(angle) * offset) / 2,
  })
  if (age < 1) {
    c.save()
    c.translate(p.x, p.y)
    c.beginPath()
    c.rect(-128, -150, 256, 150 + span * 0.32 * (1 - age) + Math.sin(n * 0.24) * 1.5)
    c.clip()
    c.translate(0, age * age * (large ? 96 : 75))
    c.rotate(sign * (age * age * 0.78 + Math.sin(n * 0.22) * 0.04))
    if (!b.size(key + dir)) {
      const pose = key + ':walk:' + (u.facing % 8)
      if (b.size(pose)) b.draw(c, pose, 0, 0, u.owner, b.sample(pose, n))
    }
    for (const part of ['', ':turret', ':barrel']) {
      const sprite = key + part + dir
      if (b.size(sprite)) b.draw(c, sprite, 0, 0, u.owner, b.sample(sprite, n * 0.6))
    }
    c.restore()
  }
  for (let i = 0; i < (large ? 5 : 3); i++) {
    const t = n - i * 9 - 4
    if (t < 0 || t >= 32) continue
    const q = at((i % 2 ? 1 : -1) * span * (0.85 - i * 0.13))
    fx(c, g, q, i === 1 ? 'twlt036' : 'h2o_exp3', t)
    if (i < 2) fx(c, g, { x: q.x, y: q.y - 9 - t * 0.6 }, 'smokey', t)
  }
  c.save()
  for (let i = 0; i < 8; i++) {
    const t = (n - 6 * i - 5) / 30
    if (t <= 0 || t >= 1) continue
    const q = at(Math.sin(i * 2.4) * span * 0.7)
    c.strokeStyle = 'rgba(206,246,255,' + 0.62 * (1 - t) + ')'
    c.lineWidth = 1.6 - t
    c.beginPath()
    c.ellipse(q.x, q.y, 5 + span * t, 2.5 + (span * t) / 2, 0, i, i + 5.2)
    c.stroke()
  }
  c.restore()
}

export function casualty(c: Context, g: EffectView, f: Hit, pos: Point, n: number, endpoint?: Point) {
  const u = f.subject
  const death = f.type === 'unit:destroyed'
  if (!u) {
    if (death) fx(c, g, pos, 'twlt050', n)
    return
  }
  const d = g.rules.strategy?.products[u.unit]
  if (!d) return
  const p = { ...contact(g, pos, u) },
    b = g.sprites
  const style = b.actor(u.unit)
  if (!death) {
    if (n < 6 && d.group !== 'infantry') sparks(c, { x: p.x, y: p.y - 9 }, n, u.id)
    return
  }
  if (f.weapon && g.rules.strategy?.weapons[f.weapon]?.effect === 'erase') {
    fx(c, g, p, 'warpAway', n, u.owner)
    return
  }
  const wet = isWater(g, u.crash ?? f)
  if (d.group === 'infantry') return infantry(c, g, p, u, n, wet, f.weapon)
  const structure = building(d)
  if (structure) {
    p.x += 15 * (d.width - d.height)
    p.y += 7.5 * (d.width + d.height - 2)
  }
  if (u.airborne) {
    // Keep rendering the last observed model, never access a removed actor.
    const duration = crashDelay(g, u)
    const phase = Math.min(1, n / duration),
      a = ((u.facing - 1) * Math.PI) / 4
    const vx = endpoint ? endpoint.x - pos.x : Math.cos(a) * 36
    const vy = endpoint ? endpoint.y - pos.y : Math.sin(a) * 18
    const lift = style?.lift ?? 55
    const fall = (t: number) => ({ x: pos.x + vx * t, y: pos.y + vy * t - lift * (1 - t * t) })
    if (u.crash)
      for (let i = 0; i < duration; i += 3) {
        const age = n - i
        if (age >= 0 && age < 18) {
          const smoke = fall(i / duration)
          smoke.y -= age * 0.8
          fx(c, g, smoke, 'smokey', age)
        }
      }
    Object.assign(p, fall(phase))
    if (phase < 1) {
      c.save()
      c.translate(p.x, p.y)
      c.rotate((u.id % 2 ? 1 : -1) * phase * 1.4)
      b.draw(c, 'actor:' + u.unit + ':dir' + direction(u.facing + 2 * phase), 0, 0, u.owner, n)
      c.restore()
      fx(c, g, p, 'fire01', n)
      fx(c, g, { x: p.x - 4, y: p.y - 12 }, 'smokey', n)
      return
    }
    n -= duration
  }
  const variants = style?.explosions ?? []
  const count = structure ? Math.min(6, Math.max(1, d.width * d.height)) : 1
  if (wet && !structure) {
    if (!u.airborne && d.group === 'naval') sinking(c, g, p, u, n)
    fx(c, g, p, 'h2o_exp1', n)
    if (n < 18 && !u.airborne && d.group !== 'naval') {
      c.save()
      c.globalAlpha *= 1 - n / 18
      b.draw(c, 'actor:' + u.unit + ':dir' + direction(u.facing), p.x, p.y + n * 0.65, u.owner)
      c.restore()
    }
  }
  if (n < 5) glow(c, p, structure ? 90 : 52, '#ff7e2f', 0.68 - n * 0.14)
  for (let i = 0; i < count; i++) {
    const t = n - i * 2
    if (t < 0) break
    const name = variants[(u.id + i) % variants.length] ?? (structure ? 'twlt070' : 'twlt050')
    const point =
      i === 0
        ? p
        : {
            x: p.x + Math.sin(i * 4.1 + u.id) * 15 * d.width,
            y: p.y + Math.cos(i * 2.2) * 7 * d.height - 11,
          }
    fx(c, g, point, name, t)
    if (i % 2 === 0) fx(c, g, { x: point.x, y: point.y - 10 - t * 0.5 }, 'smokey', t * 0.6 - 4)
  }
  if (!wet && n < 32) debris(c, g, p, n, u.id, structure ? count + 4 : 4)
}
