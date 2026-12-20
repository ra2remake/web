import type { Signal, Point } from '@ra2remake/engine/modules/tactics/api.js'
import { building, CELL, flightFraction } from '@ra2remake/engine/modules/tactics/api.js'
import type { TraceStyle } from '@ra2remake/view/apps/bridge.js'
import { mount, rocketPose } from './actors.js'
import { heading, direction } from './motion.js'
import type { EffectView } from './particles.js'
import { fx, glow } from './particles.js'

type Trace = Extract<Signal, { type: 'battle:trace' }>
type Context = CanvasRenderingContext2D

function line(ctx: Context, a: Point, b: Point, width: number, color: string) {
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.beginPath()
  ctx.moveTo(a.x, a.y)
  ctx.lineTo(b.x, b.y)
  ctx.stroke()
}

// Cosmetic motion only. Keep it a function of event age and endpoints so
// pausing the game or drawing the same frame again never moves a bolt.
function beam(c: Context, a: Point, b: Point, s: TraceStyle, n: number) {
  const lifetime = s.duration ?? 6
  if (n >= lifetime) return
  const dx = b.x - a.x,
    dy = b.y - a.y,
    distance = Math.max(1, Math.hypot(dx, dy))
  const steps = Math.max(4, Math.min(54, Math.ceil(distance / 6)))
  const color = s.color ?? '#f64141'
  c.save()
  c.globalCompositeOperation = 'lighter'
  c.globalAlpha *= 1 - n / lifetime
  c.lineJoin = 'round'
  c.beginPath()
  c.moveTo(a.x, a.y)
  for (let i = 1; i < steps; i++) {
    const t = i / steps
    const offset =
      s.beam === 'bolt'
        ? 7 * Math.sin(27 * i + n * 3 + a.y) * Math.cos(13 * i + a.x)
        : s.beam === 'wave'
          ? 5 * Math.sin(i * 1.25 - n) * Math.sin(Math.PI * t)
          : s.beam === 'psi'
            ? -16 * Math.sin(Math.PI * t)
            : 0
    c.lineTo(a.x + dx * t - (dy * offset) / distance, a.y + dy * t + (dx * offset) / distance)
  }
  c.lineTo(b.x, b.y)
  for (const [width, stroke] of [
    [10, color + '44'],
    [5, color + '99'],
    [1.4, '#ffffff'],
  ] as const) {
    c.lineWidth = width
    c.strokeStyle = stroke
    c.stroke()
  }
  c.restore()
}

// Continuous compression rings for both magnetic weapons. Damage and
// lifting are resolved by the simulation, independently of the animation.
export function magneticBeam(c: Context, a: Point, b: Point, age: number) {
  const dx = b.x - a.x,
    dy = b.y - a.y
  const angle = Math.atan2(dy, dx)
  const count = Math.max(4, Math.min(32, Math.ceil(Math.hypot(dx, dy) / 14)))
  const phase = (age * 0.38) % 1
  c.save()
  c.globalCompositeOperation = 'lighter'
  line(c, a, b, 5, '#7916b466')
  line(c, a, b, 1.5, '#d577f799')
  for (let i = 0; i < count; i++) {
    const f = (i + 1 - phase) / count
    const radius = 3 + 9 * f + 1.4 * Math.sin(f * 15 - age * 0.9)
    c.beginPath()
    c.ellipse(a.x + dx * f, a.y + dy * f, radius * 0.42, radius, angle, 0, Math.PI * 2)
    c.lineWidth = 3.4
    c.strokeStyle = '#6b20bc68'
    c.stroke()
    c.lineWidth = 1.35
    c.strokeStyle = i % 3 === 0 ? '#ffd8ff' : '#d956e4bb'
    c.stroke()
  }
  c.restore()
}

function sonic(c: Context, a: Point, b: Point, n: number, t: number) {
  c.save()
  c.globalCompositeOperation = 'lighter'
  c.strokeStyle = '#93eaff'
  c.lineWidth = 2
  const angle = Math.atan2(b.y - a.y, b.x - a.x)
  for (let i = 0; i < 7; i++) {
    const f = t - i * 0.075
    if (f < 0 || f > 1) continue
    c.globalAlpha = 0.8 - i * 0.095
    c.beginPath()
    c.ellipse(
      a.x + (b.x - a.x) * f,
      a.y + (b.y - a.y) * f,
      4 + f * 5,
      6 + f * 14 + Math.sin(n),
      angle,
      0,
      2 * Math.PI,
    )
    c.stroke()
  }
  c.restore()
}

function aircraft(
  c: Context,
  g: EffectView,
  a: Point,
  b: Point,
  n: number,
  length: number,
  id: string,
  owner: number,
  angle: number,
) {
  const t = n / length,
    returnFlight = t >= 1
  const p = Math.min(1, returnFlight ? 2 - t : t)
  const x = a.x + (b.x - a.x) * p + (returnFlight ? 32 * Math.sin(p * Math.PI) : 0)
  const y = a.y + (b.y - a.y) * p - 65 * Math.min(1, p * 3)
  g.sprites.draw(c, id + ':dir' + direction(angle + (returnFlight ? 4 : 0)), x, y, owner, n * 1.5)
  if (!returnFlight && t > 0.7) {
    const x0 = a.x + (b.x - a.x) * 0.7,
      y0 = a.y + (b.y - a.y) * 0.7 - 65
    const fall = (t - 0.7) / 0.3
    c.fillStyle = '#1d2021'
    c.fillRect(x0 + (b.x - x0) * fall, y0 + (b.y - y0) * fall ** 2, 3, 5)
  }
}

function flyby(
  c: Context,
  g: EffectView,
  a: Point,
  b: Point,
  shot: Trace,
  n: number,
  arrival: number,
  owner: number,
) {
  const team = shot.origin && g.rules.strategy?.products[shot.origin.unit]?.strikeTeam
  if (!team) return
  const pod = g.rules.strategy!.weapons[team.weapon]!
  const rocket = g.sprites.trace(team.weapon)?.projectile
  const count = shot.planes ?? team.planes
  const color = g.sprites.teams[owner] ?? '#ff5555'
  if (n < arrival) {
    line(c, a, b, 1, color + 'bb')
    glow(c, b, 10 + Math.cos(n) * 3, color, 0.65)
    c.strokeStyle = color
    c.beginPath()
    c.ellipse(b.x, b.y, 11 + Math.sin(n * 0.35) * 2, 6, 0, 0, Math.PI * 2)
    c.stroke()
  }
  if (g.row && team.aircraft) return
  for (let i = 0; i < count; i++) {
    const age = n - arrival - i * team.spacing
    if (age < -27 || age > 24) continue
    const altitude = 98 + (i % 2 ? 23 : -10)
    const point = { x: b.x + age * 18, y: b.y - altitude }
    g.sprites.draw(c, 'shot:bpln:dir4', point.x, point.y, owner, n)
    for (let j = 0; j < pod.burst; j++) {
      const progress = 1 + (age - j * pod.delay) / 6
      if (progress < 0 || progress > 1) continue
      const dx = 18 * (6 - j * pod.delay)
      const x = b.x - dx * (1 - progress),
        y = b.y - altitude * (1 - progress)
      line(c, { x: x - dx * 0.18, y: y - altitude * 0.18 }, { x, y }, 1.6, '#eee5cc82')
      if (rocket)
        g.sprites.draw(
          c,
          rocket,
          x,
          y,
          owner,
          (Math.round((Math.atan2(-dx, -altitude) * 16) / Math.PI) + 32) % 32,
        )
    }
  }
}

// The horizontal Hermite curve matches the launcher pitch on departure
// and steepens the descent. Aim the model along the 3D tangent, keeping
// the nozzle attached to the initial mount and the nose at the impact.
function rocketPoint(
  a: Point,
  b: Point,
  bearing: number,
  distance: number,
  height: number,
  tilt: NonNullable<TraceStyle['tilt']>,
  t: number,
) {
  const h = height / CELL,
    d = Math.max(1, distance)
  const rise = Math.min(2.75, (4 * h) / (d * Math.max(0.01, Math.tan((tilt.final * Math.PI) / 2))))
  const dive = Math.min(0.5, (2 * h) / d)
  const u = t * t * (3 - 2 * t) + t * (1 - t) * (rise * (1 - t) - dive * t)
  const slope = 6 * t * (1 - t) + rise * (1 - t) * (1 - 3 * t) + dive * t * (3 * t - 2)
  const pitch = Math.atan2(4 * h * (1 - 2 * t), d * slope)
  const length = tilt.body * t * t * t
  const tip = mount(bearing, length * Math.cos(pitch), 0, length * Math.sin(pitch))
  return {
    x: a.x + (b.x - a.x) * u - tip.x,
    y: a.y + (b.y - a.y) * u - 4 * 36.74 * h * t * (1 - t) - tip.y,
    pitch: (pitch * 2) / Math.PI,
  }
}

export function gunfire(
  c: Context,
  g: EffectView,
  a: Point,
  b: Point,
  signal: Trace,
  n: number,
  length: number,
  tick: number,
) {
  const style = g.sprites.trace(signal.weapon)
  if (
    style?.path === 'grapple' &&
    signal.target &&
    g.row?.(signal.target)?.combat?.attached === 'grapple'
  )
    return
  const origin = signal.origin,
    owner = origin?.owner ?? signal.fragmentOwner ?? 0
  const actor = origin && g.sprites.actor(origin.unit)
  const angle = heading(signal, { x: signal.aimX, y: signal.aimY })
  if (style?.path === 'jump' && style.projectile && g.sprites.size(style.projectile)) {
    // The projectile is the actual attacker for this animation. A parasite
    // that left the world on impact will not jump back out of its victim.
    const returning = n >= length
    if (n >= length * 2 || (returning && signal.actor && g.row && !g.row(signal.actor))) return
    const fraction = returning ? 2 - n / length : n / length
    const x = a.x + (b.x - a.x) * fraction,
      y = a.y + (b.y - a.y) * fraction
    const height = 4 * (style.arc ?? 26) * fraction * (1 - fraction)
    c.fillStyle = '#040d1666'
    c.beginPath()
    c.ellipse(x, y, 6, 3, 0, 0, Math.PI * 2)
    c.fill()
    const frame = (direction(7 - angle) + (returning ? 16 : 0)) % 32
    g.sprites.draw(c, style.projectile, x, y - height, owner, frame)
    return
  }
  const dir = (Math.round(angle) + 1) % 8
  const secondary = actor?.secondary.includes(signal.weapon)
  const slot = actor?.mounts[signal.weapon] ?? actor?.mounts[secondary ? 'secondary' : 'primary']
  const windows = actor?.windows
  const base = origin && g.rules.strategy?.products[origin.unit]
  const port = style?.occupiedFlash && windows?.length ? windows[tick % windows.length] : undefined
  const pivot =
    signal.fragmentOwner !== undefined
      ? { x: 0, y: -6 }
      : port && base
        ? {
            x: port.x - (Math.floor(base.width / 2) - Math.floor(base.height / 2)) * 30,
            y: port.y - (Math.floor(base.width / 2) + Math.floor(base.height / 2)) * 15,
          }
        : slot
          ? mount(angle, slot[0], slot[1] * (tick % 2 ? -1 : 1), slot[2])
          : { x: 0, y: -14 }
  a = { x: a.x + pivot.x, y: a.y + pivot.y }
  const destination = signal.destination
  const target = destination && g.rules.strategy?.products[destination.unit]
  b = { x: b.x, y: b.y - (target?.group === 'infantry' ? 11 : target && building(target) ? 18 : 6) }
  if (style?.magnetic) {
    // Scene draws the active pair (or its visible segment) during a
    // match. A standalone animation preview has no live pair.
    if (!signal.actor || !g.row) magneticBeam(c, a, b, n)
    return
  }
  if (g.rules.strategy?.weapons[signal.weapon]?.effect === 'drone-repair') {
    if (n >= 10) return
    // Short welding arcs, with no muzzle flash or impact explosion.
    const work = { x: b.x + (a.x - b.x) * 0.2, y: b.y + (a.y - b.y) * 0.2 }
    glow(c, work, 8 + (Math.floor(n * 3) % 3) * 2, '#81ddff', 0.8 - n * 0.075)
    for (let i = 0; i < 6; i++) {
      const age = (n + i * 1.9) % 5,
        angle = tick + i * 2.4
      const at = (t: number) => ({
        x: work.x + Math.cos(angle) * 2.2 * t,
        y: work.y - Math.abs(Math.sin(angle)) * 3 * t + 0.55 * t * t,
      })
      line(c, at(Math.max(0, age - 1)), at(age), 1.4, i % 2 ? '#dcf9ff' : '#ffda74')
    }
    return
  }
  const flash = port && style?.occupiedFlash ? [style.occupiedFlash] : style?.flash
  if (flash?.length && style?.beam !== 'psi') {
    const name = flash.length === 8 ? flash[dir]! : flash[tick % flash.length]!
    const p = style?.targetFlash ? b : a
    fx(c, g, p, name, n, owner)
  }
  if (n < 2 && (style?.bright || (flash?.length && !style?.beam && !style?.targetFlash)))
    glow(c, a, 14, '#ffaa4f', 0.64 - n * 0.32)
  // A destructible rocket is drawn from the live actor until interception.
  if (
    g.row &&
    (g.rules.strategy?.weapons[signal.weapon]?.missile ||
      (base?.airWing && (!base.airWing.weapon || base.airWing.weapon === signal.weapon)))
  )
    return
  if (style?.path === 'pulse' || style?.path === 'radiation') {
    const life = style.path === 'pulse' ? 10 : 18
    if (n < life) {
      const d = g.rules.weapons[signal.weapon]
      const radius = Math.min(440, (42.43 * (d?.radius ?? 0)) / CELL)
      c.save()
      c.globalCompositeOperation = 'lighter'
      c.lineWidth = 2.5
      c.strokeStyle = style.path === 'pulse' ? '#e089ff' : '#95ff54'
      for (let i = 0; i < 3; i++) {
        const progress = n / life - i * 0.12
        if (progress <= 0) continue
        c.globalAlpha = (1 - progress) * 0.68
        c.beginPath()
        c.ellipse(b.x, b.y, progress * radius, progress * radius * 0.5, 0, 0, Math.PI * 2)
        c.stroke()
      }
      c.restore()
    }
    return
  }
  if (style?.beam) {
    const color = style.houseColor ? g.sprites.teams[owner] : undefined
    if (style.path === 'disc') {
      a.x += Math.cos(tick) * 15
      a.y += Math.sin(tick) * 6
    }
    beam(c, a, b, color ? { ...style, color } : style, n)
    if (n < 5) glow(c, b, 17, color ?? style.color ?? '#efe8ff', 0.5 - n * 0.1)
    return
  }
  if (style?.path === 'strike') return flyby(c, g, a, b, signal, n, length, owner)
  if (style?.path === 'hornet' || style?.path === 'osprey') {
    if (n < length * 2 && style.projectile)
      aircraft(c, g, a, b, n, length, style.projectile, owner, angle)
    return
  }
  if (n > length) return
  const dx = b.x - a.x,
    dy = b.y - a.y,
    t = n / length
  if (style?.path === 'sonic') return sonic(c, a, b, n, t)
  if (style?.path === 'gas') {
    fx(c, g, b, 'cdgas', n)
    return
  }
  if ((style?.invisible && !style.projectile) || (length <= 1 && !style?.projectile)) {
    if (!style?.invisible || style.impact?.startsWith('piff')) {
      const t1 = Math.max(0, t - 0.42),
        t2 = Math.min(1, t + 0.25)
      line(
        c,
        { x: a.x + dx * t1, y: a.y + dy * t1 },
        { x: a.x + dx * t2, y: a.y + dy * t2 },
        1,
        '#fff6bdae',
      )
    }
    return
  }
  const arc = style?.arc ?? 10
  const flight = g.rules.strategy?.weapons[signal.weapon]?.flight
  const distance = flight ? Math.hypot(signal.aimX - signal.x, signal.aimY - signal.y) : 0
  const at = (time: number) => {
    const t = flight
      ? flightFraction(time * length, length, g.rules.weapons[signal.weapon]!.speed, flight)
      : time
    if (flight && style?.tilt) return rocketPoint(a, b, angle, distance, flight.altitude, style.tilt, t)
    const u = style?.path === 'rocket' ? t * t * (3 - 2 * t) : t
    return { x: a.x + dx * u, y: a.y + dy * u - 4 * arc * t * (1 - t), pitch: undefined }
  }
  const p = at(t)
  if (style?.trail) {
    for (let i = 0; i < 5; i++) {
      const from = Math.max(0, t - i * 0.1),
        to = Math.max(0, from - 0.1)
      if (from === to) break
      line(c, at(from), at(to), 1.6, style.trail + ['db', 'a0', '6f', '46', '26'][i])
    }
  }
  if (style?.smoke || style?.torpedo) {
    for (let i = 0; i < 8; i++) {
      const born = Math.floor(n) - i
      if (born < 0) break
      const v = at(born / length)
      const age = n - born
      if (!style.torpedo) v.y -= age * 0.8
      fx(c, g, v, style.smoke ?? 'wake', age * 1.5)
    }
  }
  if (style?.projectile) {
    const name = style.projectile,
      count = g.sprites.size(name)
    if (count) {
      const rad = Math.atan2(-dx, -dy + 4 * arc * (1 - 2 * t))
      const frame = (Math.round((rad * count) / (2 * Math.PI)) + count) % count
      if (g.sprites.draw(c, name, p.x, p.y, owner, frame)) return
    } else {
      if (style.path === 'rocket') {
        if (
          p.pitch !== undefined &&
          style.tilt &&
          g.sprites.draw(c, rocketPose(style, angle, p.pitch), p.x, p.y, owner)
        )
          return
        c.save()
        c.translate(p.x, p.y)
        const v = at(t + 0.01)
        c.rotate(Math.atan2(v.y - p.y, v.x - p.x))
        const drawn = g.sprites.draw(c, name + ':dir4', 0, 0, owner)
        c.restore()
        if (drawn) return
      } else if (g.sprites.draw(c, name + ':dir' + direction(angle), p.x, p.y, owner, n)) return
    }
  }
  c.fillStyle = '#ffdf85'
  c.beginPath()
  c.arc(p.x, p.y, 2.5, 0, Math.PI * 2)
  c.fill()
}
