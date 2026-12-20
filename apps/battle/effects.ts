import type { Land } from './land.js'
import type { Point, Signal } from '@ra2remake/engine/modules/tactics/api.js'
import { gunfire } from './gunfire.js'
import { casualty } from './casualties.js'
import { contact, fx, glow, isWater } from './particles.js'
import type { EffectView } from './particles.js'
import { interpolate, subcell } from './motion.js'

type Context = CanvasRenderingContext2D
type Notice = Extract<Signal, { type: 'battle:notice' }>
type Camera = Pick<Land, 'iso' | 'inView'>

function offsetPosition(land: Camera, p: Point, offset?: { to: Point; travel: number }) {
  if (!offset) return p
  const to = land.iso(offset.to),
    t = offset.travel / 1000
  return { x: p.x + (to.x - p.x) * t, y: p.y + (to.y - p.y) * t }
}

function notice(c: Context, g: EffectView, f: Notice, p: Point, n: number, tick: number) {
  const b = g.sprites
  const show = (name: string, age = n, x = 0, y = -5) =>
    fx(c, g, { x: p.x + x, y: p.y + y }, name, age, f.owner)
  if (f.kind === 'water:trail' && f.trail && n <= f.amount) {
    const dx = f.trail.x - f.x,
      dy = f.trail.y - f.y,
      t = 1 - n / f.amount
    c.save()
    c.beginPath()
    c.moveTo(p.x + 30 * (dx - dy) * t, p.y + 15 * (dx + dy) * t)
    c.lineTo(p.x + 30 * (dx - dy) * Math.min(1, t + 0.08), p.y + 15 * (dx + dy) * Math.min(1, t + 0.08))
    c.strokeStyle = '#c3f5ff'
    c.lineWidth = 2
    c.stroke()
    c.restore()
    return
  }
  if (f.kind === 'ability:takeoff') {
    const age = n - 10
    if (age >= 0 && age < 54) {
      const lift = age * age * 0.62
      c.save()
      c.beginPath()
      c.rect(p.x - 55, p.y - 2200, 110, 2185)
      c.clip()
      b.draw(c, 'shot:nkmslup', p.x, p.y + 124 - lift)
      if (lift >= 140) show('v3trail', age % 9, 0, 145 - lift)
      c.restore()
    }
    return
  }
  if (f.kind === 'ability:origin') {
    show('chronoOut')
    return
  }
  if (f.kind === 'ability:launched' && f.unit === 'mutate' && n <= f.amount) {
    const radius = (210 * (n + 1)) / (1 + f.amount)
    c.save()
    c.strokeStyle = '#b8ff80'
    c.globalAlpha = 0.72
    c.lineWidth = 3
    c.beginPath()
    c.ellipse(p.x, p.y, radius, radius * 0.5, 0, 0, Math.PI * 2)
    c.stroke()
    c.restore()
    glow(c, p, radius * 0.6, '#83ff5f', 0.38)
  }
  if (f.kind === 'ability:mutation') {
    const pos = subcell(p, f.amount)
    const frames = b.size('fx:mutate')
    const age = n - ((f.x + f.y + f.amount) % 4) * 0.45
    if (age >= 0 && age < 26 && frames) b.draw(c, 'fx:mutate', pos.x, pos.y, f.owner, (age * frames) / 26)
    return
  }
  if (f.kind === 'unit:packing') {
    const key = 'actor:' + f.unit + ':make'
    if (n < f.amount) {
      const frame = Math.max(0, b.size(key) - 1 - Math.floor((n * b.size(key)) / f.amount))
      b.draw(c, key + ':shadow', p.x, p.y, 0, frame)
      b.draw(c, key, p.x, p.y, f.owner, frame)
    }
    return
  }
  if (f.kind === 'building:sold') {
    const key = 'actor:' + f.unit + ':make'
    if (n < b.duration(key)) {
      const frame = b.size(key) - 1 - b.sample(key, n)
      b.draw(c, key + ':shadow', p.x, p.y, 0, frame)
      b.draw(c, key, p.x, p.y, f.owner, frame)
    }
    return
  }
  if (f.kind === 'unit:teleport') show('warpIn', n * 3)
  if (f.kind === 'unit:warpout') show('warpOut', n * 6)
  if (f.kind === 'crate:collected')
    show(b.size('fx:crate-' + f.unit) ? 'crate-' + f.unit : 'spark', n * 0.65, 0, -n * 0.65)
  if (f.kind === 'bridge:collapsed') {
    const side = (f.x + f.y) % 2 ? 1 : -1
    show(side === 1 ? 'twlt050' : 'twlt070', n)
    show('twlt036', n - 5, side * 14, -12)
    show('smokey', n * 0.65 - 5, -side * 8, -n * 0.56)
    show('h2o_exp1', n - 12, side * 6, 15)
    if (n < 27) {
      c.save()
      for (let i = 0; i < 6; i++) {
        const t = n - i * 0.9
        if (t < 0 || t > 21) continue
        c.fillStyle = i % 2 ? '#62594a' : '#373632'
        c.save()
        c.translate(p.x + Math.sin(i * 3.8 + f.y) * t * 1.45, p.y - 4 - t * (2 + i * 0.4) + t * t * 0.24)
        c.rotate(t * (i % 2 ? -0.35 : 0.28))
        c.fillRect(-4, -2, 8, 4)
        c.restore()
      }
      c.restore()
    }
    return
  }
  if (f.kind === 'bridge:repaired') show('spark', n * 0.5)
  const variant =
    (Math.imul(f.x, 1061) + Math.imul(f.y, 79) + (f.kind === 'ability:cloud' ? f.amount : 0) + tick) % 3
  const choose = (key: string) => (variant > 0 && b.size('fx:' + key + variant) ? key + variant : key)
  if (f.kind === 'ability:cloud') {
    const cloud = choose('stormCloud')
    // The midpoint of each cloud coincides with the actual strike.
    const ratio = n / Math.max(1, 2 * f.amount)
    if (ratio < 1) b.draw(c, 'fx:' + cloud, p.x, p.y - 173, 0, ratio * b.size('fx:' + cloud))
  } else if (f.kind === 'ability:impact') {
    switch (f.unit) {
      case 'strike':
        show('nukeanim')
        if (n < 12) glow(c, p, 210, '#ffbe61', 1 - n / 12)
        break
      case 'storm':
        if (f.amount) {
          show(choose('stormBolt'))
          show('storm')
          if (n < 4) glow(c, p, 96, '#98bbff', 1 - n / 4)
          break
        }
        show('stormCloud', n + 22, 0, -173)
        for (const [offset, x, y] of [
          [0, 0, 0],
          [5, -44, 20],
          [10, 36, 13],
          [17, -16, -20],
          [24, 33, -17],
        ] as const) {
          show('stormBolt', n - offset, x, y)
          show('storm', n - offset, x, y)
          if (n >= offset && n < offset + 4)
            glow(c, { x: p.x + x, y: p.y + y }, 80, '#98bbff', 1 - (n - offset) / 4)
        }
        break
      case 'control':
        show('controlCloud', n + 22, 0, -65)
        show('control')
        break
      case 'shield':
        show('shield', n * 0.65)
        if (n < 14) show('ironfx', n)
        break
      case 'force':
      case 'teleport':
        show(f.unit)
        if (n < 15 && f.unit !== 'force') glow(c, p, 78, '#69ebff', 0.65 * (1 - n / 15))
        break
      case 'mutate':
        if (n < 12) glow(c, p, 110, '#a4ff74', 0.65 * (1 - n / 12))
        break
      case 'scan':
        show('sparkle')
        break
    }
  } else if (f.kind === 'ability:launched') {
    switch (f.unit) {
      case 'storm':
        if (f.amount <= 45 && n >= 23 && n < 45) show('stormCloud', n - 23, 0, -173)
        break
      case 'control':
        if (n >= 23 && n < 45) show('controlCloud', n - 23, 0, -65)
        break
      case 'strike':
        if (n >= f.amount - 48 && n < f.amount) {
          const y = p.y - (f.amount - n) * 33
          b.draw(c, 'shot:nkmsldn', p.x, y)
          show('v3trail', n % 9, 0, y - p.y - 155)
        }
        break
      case 'airdrop':
        if (n < f.amount) show('target', n % 10)
        if (n < f.amount * 2) {
          const h = f.heading ?? 1,
            angle = ((h - 2) * Math.PI) / 4,
            dx = Math.round(Math.cos(angle)),
            dy = Math.round(Math.sin(angle))
          const vx = 30 * (dx - dy),
            vy = 15 * (dx + dy),
            t =
              ((n - f.amount) * 2.25 * (g.rules.strategy?.airdropSpeedPercent ?? 100)) /
              (100 * Math.hypot(vx, vy))
          b.draw(c, 'shot:pdplane:dir' + 4 * h, p.x + t * vx, p.y - 125 + t * vy, f.owner, n)
        }
        break
    }
  }
}

export function paintEffects(c: Context, g: EffectView, land: Camera, now = g.time) {
  const b = g.sprites
  for (const { tick, signal: f } of g.notices) {
    const n = now - tick
    if (n < 0 || f.x < 0 || f.y < 0) continue
    if (
      n >= 80 &&
      !(f.type === 'battle:notice' && (f.kind === 'ability:cloud' || f.kind === 'ability:launched')) &&
      f.type !== 'battle:trace'
    )
      continue
    const p = land.iso(f)
    if (f.type === 'battle:trace') {
      const length = Math.max(1, f.due + 1 - tick)
      if (n > Math.max(23, length * 2) && !f.planes && !b.trace(f.weapon)?.targetFlash) continue
      const target = f.target && b.trace(f.weapon)?.homing && g.row?.(f.target)
      const aim = target
        ? interpolate(land, target, undefined, false, 1)
        : land.iso({ x: f.aimX, y: f.aimY })
      if (!land.inView(p, 320) && !land.inView(aim, 320)) continue
      const start = offsetPosition(land, p, f.origin?.offset)
      const end = target ? aim : offsetPosition(land, aim, f.destination?.offset)
      gunfire(c, g, contact(g, start, f.origin), contact(g, end, f.destination), f, n, length, tick)
      continue
    }
    if (!land.inView(p, 320) && !(f.type === 'battle:notice' && f.unit === 'airdrop')) continue
    if (f.type === 'unit:destroyed' || f.type === 'unit:damaged')
      casualty(c, g, f, p, n, f.subject?.crash ? land.iso(f.subject.crash) : undefined)
    else if (f.type === 'weapon:impact') {
      const style = f.weapon ? b.trace(f.weapon) : undefined
      if (style?.magnetic) continue
      const water = !f.air && isWater(g, f)
      const id =
        water && style?.splash ? style.splash : (style?.impact ?? (water ? 'h2o_exp3' : 'twlt026'))
      const hit = contact(g, offsetPosition(land, p, f.subject?.offset), f.subject)
      hit.y -= f.air && !f.subject ? 60 : 5
      fx(c, g, hit, id, n)
      if (n < 4 && style?.bright) glow(c, hit, 32, '#ff9742', 1 - n / 4)
    } else if (f.type === 'control:acquired') fx(c, g, { x: p.x, y: p.y - 42 }, 'acquired', n)
    else if (f.type === 'battle:notice') notice(c, g, f, p, n, tick)
  }
}
