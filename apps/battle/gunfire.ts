import type { Signal, Point } from '@ra2remake/engine/modules/tactics/api.js'
import {
  building,
  CELL,
  flightFraction,
  rocketPath,
  rocketStep,
} from '@ra2remake/engine/modules/tactics/api.js'
import { bankOffset } from '@ra2remake/engine/modules/tactics/api.js'
import { laserShape, laserStrokes } from '@ra2remake/view/apps/render/laser.js'
import { boltLines } from '@ra2remake/view/apps/render/electricity.js'
import { magneticOverlap, magneticPixels, magneticSpan } from '@ra2remake/view/apps/render/animation.js'
import type { TraceStyle } from '@ra2remake/view/apps/bridge.js'
import { guidedTrace, tracePoint } from './projectile.js'
import { mount, rocketPose } from './actors.js'
import { heading, direction, heightPixels } from './motion.js'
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

// Pixel lines stay legible against grass, water and snow. The coloured
// forks and white core change every logic tick without an additive fade.
function bolt(c: Context, a: Point, b: Point, style: TraceStyle, id: number, age: number) {
  if (age >= (style.duration ?? 17)) return
  c.save()
  const lines = boltLines(a, b, id, age)
  for (const [j, path] of lines.entries()) {
    c.fillStyle = j === 2 ? '#ffffff' : (style.color ?? '#5050ff')
    c.beginPath()
    for (let i = 1; i < path.length; i++) {
      const p = path[i - 1]!,
        q = path[i]!,
        dx = q.x - p.x,
        dy = q.y - p.y
      const n = Math.max(1, Math.min(256, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)))))
      for (let k = 0; k < n; k++)
        c.rect(Math.round(p.x + (dx * k) / n), Math.round(p.y + (dy * k) / n), 1, 1)
    }
    c.rect(Math.round(b.x), Math.round(b.y), 1, 1)
    c.fill()
  }
  c.restore()
}

// Cosmetic motion only. Keep it a function of event age and endpoints so
// pausing the game or drawing the same frame again never moves a bolt.
function laser(
  c: Context,
  a: Point,
  b: Point,
  color: string,
  width: number,
  n: number,
  duration: number,
) {
  if (n < 0 || n >= duration) return
  c.save()
  c.globalCompositeOperation = 'lighter'
  const alpha = c.globalAlpha
  c.beginPath()
  c.moveTo(a.x, a.y)
  c.lineTo(b.x, b.y)
  for (const [size, stroke, intensity] of laserStrokes(color, width, n, duration)) {
    c.lineWidth = size
    c.strokeStyle = stroke
    c.globalAlpha = alpha * Math.min(1, intensity)
    c.stroke()
    if (intensity > 1) {
      c.globalAlpha = alpha * (intensity - 1)
      c.stroke()
    }
  }
  c.restore()
}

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
      s.beam === 'wave'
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

export function temporalBeam(c: Context, a: Point, b: Point, age: number) {
  beam(c, a, b, { beam: 'wave', duration: 32, color: '#72ecff' }, (age * 0.5) % 4)
}
// Unwrap only the eight-pixel band, with three spare source pixels for
// refraction. Reuse the small readback surface across frames and beams.
let strip: Context | undefined
function magneticStrip(c: Context, start: number, length: number, age: number, color: string) {
  // An offscreen beam must not force a synchronous GPU readback. Check
  // both ends and the skew of the full eight-pixel band in device pixels.
  const transform = c.getTransform()
  const x = transform.e + transform.a * start,
    y = transform.f + transform.b * start
  const endX = x + transform.a * length,
    endY = y + transform.b * length
  const padX = Math.abs(transform.c) * 4 + 1,
    padY = Math.abs(transform.d) * 4 + 1
  if (
    Math.max(x, endX) < -padX ||
    Math.min(x, endX) > c.canvas.width + padX ||
    Math.max(y, endY) < -padY ||
    Math.min(y, endY) > c.canvas.height + padY
  )
    return
  const width = Math.ceil(length)
  if (!strip) strip = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
  const scratch = strip.canvas
  if (scratch.width < width + 3 || scratch.height !== 8) {
    scratch.width = Math.ceil((width + 3) / 256) * 256
    scratch.height = 8
  }
  const inverse = transform.inverse()
  if (!Number.isFinite(inverse.a)) return
  strip.setTransform(1, 0, 0, 1, 3 - start, 4)
  strip.transform(inverse.a, inverse.b, inverse.c, inverse.d, inverse.e, inverse.f)
  strip.globalCompositeOperation = 'copy'
  strip.imageSmoothingEnabled = false
  strip.drawImage(c.canvas, 0, 0)
  const input = strip.getImageData(0, 0, width + 3, 8)
  const out = strip.createImageData(width, 8)
  magneticPixels(input.data, out.data, width, start, age, color)
  strip.putImageData(out, 0, 0)
  c.drawImage(scratch, 0, 0, length, 8, start, -4, length, 8)
}

// Project both edges of the strip in world space. At a diagonal
// bearing the cross section is skewed, not perpendicular on screen.
export function magneticRay(
  a: Point,
  b: Point,
  bearing: number,
  hull: number,
  slot: readonly number[] | undefined,
  turret: number,
  kind: 'tractor' | 'shake',
) {
  const pivot = mount(hull, turret)
  const nozzle = mount(
    bearing,
    slot?.[0] ?? 0,
    slot?.[1] ?? 0,
    (slot?.[2] ?? 0) + (kind === 'tractor' ? 52 : 0),
  )
  return {
    start: { x: a.x + pivot.x + nozzle.x, y: a.y + pivot.y + nozzle.y - 1 },
    end: { x: b.x, y: b.y - (kind === 'shake' ? 8 : 1) },
    cross: mount(bearing, 0, 50),
  }
}

// 0x138 in WaveClass advances 0.05 each tick for both attacks. The
// vehicle end leads the tractor wave. Structural shots start at the muzzle.
export function magneticBeam(
  c: Context,
  a: Point,
  b: Point,
  age: number,
  kind: 'tractor' | 'shake' = 'tractor',
  color = '#ffc8ff',
  elapsed = 20,
  cross?: Point,
  altitude = Infinity,
) {
  const dx = b.x - a.x,
    dy = b.y - a.y
  const distance = Math.hypot(dx, dy)
  const span = magneticSpan(kind, elapsed)
  const split = distance - magneticOverlap(kind, altitude, distance)
  const start = span.start * distance,
    end = span.end * distance
  const paint = (from: number, to: number) => {
    if (to - from < 0.5) return
    c.save()
    c.translate(a.x, a.y)
    if (cross && Math.abs(cross.x * dy - cross.y * dx) > distance)
      c.transform(dx / distance, dy / distance, cross.x / 4, cross.y / 4, 0, 0)
    else c.rotate(Math.atan2(dy, dx))
    c.imageSmoothingEnabled = false
    magneticStrip(c, from, to - from, age, color)
    c.restore()
  }
  paint(start, Math.min(split, end))
  // The caller sorts the foreground segment just above the moving victim.
  return end > split ? () => paint(Math.max(split, start), end) : undefined
}

// WaveClass lights a short strip of the actual water. The front moves
// 1/20 of the original firing line per tick, the tail follows two ticks
// behind. Project the cross section perpendicular to the line in world XY.
function sonic(c: Context, a: Point, b: Point, n: number) {
  const head = Math.min(1, (n + 1) / 20)
  const tail = Math.max(0, (n - 1) / 20)
  const dx = b.x - a.x,
    dy = b.y - a.y
  const distance = Math.hypot(dx, 2 * dy)
  if (head <= tail || !distance) return
  const x = (-2 * dy * 17) / distance,
    y = (dx * 8.5) / distance
  c.save()
  c.globalCompositeOperation = 'lighter'
  c.fillStyle = '#002429'
  c.beginPath()
  c.moveTo(a.x + dx * tail + x, a.y + dy * tail + y)
  c.lineTo(a.x + dx * head + x, a.y + dy * head + y)
  c.lineTo(a.x + dx * head - x, a.y + dy * head - y)
  c.lineTo(a.x + dx * tail - x, a.y + dy * tail - y)
  c.fill()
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

export function designationBeam(c: Context, a: Point, b: Point, n: number, color: string) {
  c.save()
  const scale = Math.hypot(c.getTransform().a, c.getTransform().b)
  const width = Math.max(1, 1.25 / Math.max(0.2, scale))
  line(c, a, b, width * 2.75, color + '55')
  line(c, a, b, width, color)
  glow(c, b, 12 + Math.cos(n) * 3, color, 0.9)
  glow(c, b, 4, '#fffefa', 1)
  c.strokeStyle = color
  c.beginPath()
  c.ellipse(b.x, b.y, 11 + Math.sin(n * 0.35) * 2, 6, 0, 0, Math.PI * 2)
  c.stroke()
  c.restore()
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
  if (team.aircraft && g.row) return
  if (n < arrival) designationBeam(c, a, b, n, color)
  if (team.aircraft) return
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
  const action = g.rules.strategy?.weapons[signal.weapon]?.effect
  if (action === 'disguise' || action === 'disarm') return
  const style = g.sprites.trace(signal.weapon)
  if (style?.path === 'sonic') return sonic(c, a, b, n)
  if (
    style?.path === 'grapple' &&
    signal.target &&
    g.row?.(signal.target)?.combat?.attached === 'grapple'
  )
    return
  const launch = a
  const origin = signal.origin,
    owner = origin?.owner ?? signal.fragmentOwner ?? 0
  const actor = origin && g.sprites.actor(signal.bunkerVehicle ?? origin.unit)
  const angle =
    signal.turretFacing !== undefined && signal.port === undefined
      ? signal.turretFacing / 32
      : origin?.hull === undefined
        ? heading(signal, { x: signal.aimX, y: signal.aimY })
        : origin.hull / 32
  if (style?.path === 'jump' && style.projectile && g.sprites.size(style.projectile)) {
    // The projectile is the actual attacker for this animation. A parasite
    // that left the world on impact will not jump back out of its victim.
    // Dogs land at the target. A second, reversed arc would duplicate the
    // leap and then snap the dog across the screen when the sprite returns.
    const bite = action === 'bite'
    const returning = n >= length
    if (bite && returning) return
    if (n >= length * 2 || (returning && signal.actor && g.row && !g.row(signal.actor))) return
    const t = n / length
    const fraction = bite ? t * t : returning ? 2 - t : t
    const x = a.x + (b.x - a.x) * fraction,
      y = a.y + (b.y - a.y) * fraction
    const arc = bite ? t : fraction
    const height = 4 * (style.arc ?? 26) * arc * (1 - arc)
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
  const gate = signal.port !== undefined && actor?.mounts['alternate' + signal.port]
  const slot =
    actor?.mounts[signal.weapon] ??
    actor?.mounts[secondary ? 'secondary' : 'primary'] ??
    actor?.mounts.primary ??
    actor?.mounts.weapon1
  const windows = actor?.windows
  const base = origin && g.rules.strategy?.products[origin.unit]
  // Seats rotate on weapon release. A one-man garrison always fires
  // from MuzzleFlash0. RA2 uses the weapon's Anim at the same port.
  const port =
    windows?.length && (signal.window !== undefined || style?.occupiedFlash)
      ? windows[(signal.window ?? 0) % windows.length]
      : undefined
  const left =
    signal.secondBarrel === false ||
    (signal.secondBarrel === undefined && g.rules.strategy?.weapons[signal.weapon]?.guidance)
  const barrel = slot && bankOffset(slot[1] * (left ? -1 : 1), slot[2], origin?.bank ?? 0)
  const pivot =
    signal.fragmentOwner !== undefined
      ? { x: 0, y: 0 }
      : gate && origin
        ? mount(signal.portFacing ?? origin.facing, gate[0], gate[1], gate[2])
        : port && base
          ? {
              x: port.x - (Math.floor(base.width / 2) - Math.floor(base.height / 2)) * 30,
              y: port.y - (Math.floor(base.width / 2) + Math.floor(base.height / 2)) * 15,
            }
          : slot && barrel
            ? mount(angle, slot[0], barrel.side, barrel.height)
            : { x: 0, y: -14 }
  // Delayed tower FLHs use the foundation anchor. The displayed cell
  // centre is half a tile lower in the isometric projection.
  const pedestal = actor?.delayedFire && base && building(base)
  if (signal.bunkerVehicle) a = { x: a.x, y: a.y - 15 }
  a = {
    x: a.x + pivot.x + (pedestal ? (actor?.muzzleShift?.x ?? 0) : 0),
    y: a.y + pivot.y + (pedestal ? (actor?.muzzleShift?.y ?? 0) - 15 : 0),
  }
  const destination = signal.destination
  const target = destination && g.rules.strategy?.products[destination.unit]
  if (style?.beam === 'bolt') {
    const charged = g.rules.strategy?.weapons[signal.weapon]?.electricAssault
    const socket = charged && destination && g.sprites.actor(destination.unit)?.mounts.primary
    if (socket) b = { x: b.x, y: b.y - 15 - heightPixels(socket[2]) }
    else if (target && building(target)) b = { x: b.x, y: b.y - 8 }
    bolt(c, a, b, style, ((signal.actor ?? 0) * 193) ^ tick, n)
    return
  }
  if (style?.beam === 'light' && style.path !== 'disc') {
    const team = style.houseColor ? g.sprites.laserColor(owner) : undefined
    const color = team ?? style.color ?? '#ff3636'
    const { duration, width } = laserShape(
      style,
      !!base && building(base),
      g.rules.strategy?.prismDuration,
      signal,
    )
    // The helpee stores the first muzzle's coordinates, not the base
    // centre. Both towers share the same type and the same FLH.
    if (signal.supportBeam) b = { x: b.x + (a.x - launch.x), y: b.y + (a.y - launch.y) }
    laser(c, a, b, color, width, n, duration)
    return
  }
  if (signal.dropHeight === undefined)
    b = { x: b.x, y: b.y - (target?.group === 'infantry' ? 11 : target && building(target) ? 18 : 6) }
  if (style?.magnetic) {
    // Scene draws the active pair (or its visible segment) during a
    // match. A standalone animation preview has no live pair.
    if (!signal.actor || !g.row) magneticBeam(c, a, b, n, style.magnetic, style.color, n + 1)
    return
  }
  if (g.rules.strategy?.weapons[signal.weapon]?.effect === 'erase' && signal.actor && g.row) return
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
  if (!port && n < 2 && (style?.bright || (flash?.length && !style?.beam && !style?.targetFlash)))
    glow(c, a, 14, '#ffaa4f', 0.64 - n * 0.32)
  // A destructible rocket is drawn from the live actor until interception.
  if (
    g.row &&
    (signal.tracking ||
      g.rules.strategy?.weapons[signal.weapon]?.missile ||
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
  if (style?.path === 'gas') {
    fx(c, g, b, 'cdgas', n)
    return
  }
  if ((style?.invisible && !style.projectile) || (length <= 1 && !style?.projectile)) {
    if (!style?.invisible || (!g.rules.strategy?.timing && style.impact?.startsWith('piff'))) {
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
  const arc = signal.arcHeight === undefined ? (style?.arc ?? 10) : (signal.arcHeight * 36.74) / 256
  const flight = g.rules.strategy?.weapons[signal.weapon]?.flight
  const distance = flight ? Math.hypot(signal.aimX - signal.x, signal.aimY - signal.y) : 0
  const path =
    flight?.course && !g.row
      ? rocketPath(
          flight,
          g.rules.weapons[signal.weapon]!.speed,
          signal.aimX - signal.x,
          signal.aimY - signal.y,
          Math.round(angle * 32),
          !!signal.secondBarrel,
        )
      : undefined
  const preparation =
    path && flight?.course?.initialPitch !== undefined
      ? (g.rules.strategy!.weapons[signal.weapon]!.windup ?? 0)
      : 0
  const guided = guidedTrace(g, signal, angle)
  const at = (time: number) => {
    if (guided) return tracePoint(guided, a, b, time)
    if (path?.length) {
      const step = rocketStep(path, flight!.course!, preparation, time * length)
      return {
        x: launch.x + ((step.x - step.y) * 30) / 256,
        y: launch.y + ((step.x + step.y) * 15) / 256 - heightPixels(step.z),
        pitch: step.pitch,
      }
    }
    if (signal.dropHeight !== undefined)
      return {
        x: b.x,
        y: b.y - heightPixels(Math.max(0, signal.dropHeight) * (1 - time * time)),
        pitch: undefined,
      }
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
  if (style?.torpedo) {
    const guide = g.rules.strategy?.weapons[signal.weapon]?.guidance
    const interval = guide?.trailerInterval ?? 3,
      life = guide?.trailerFrames ?? 30
    for (let born = Math.floor(n / interval) * interval; born >= 0 && n - born < life; born -= interval) {
      const v = at(born / length)
      fx(c, g, v, style.smoke ?? 'bbblelrg', n - born)
    }
  } else if (style?.smoke) {
    for (let i = 0; i < 8; i++) {
      const born = Math.floor(n) - i
      if (born < preparation) break
      const v = at(born / length)
      const age = n - born
      v.y -= age * 0.8
      fx(c, g, v, style.smoke ?? 'wake', age * 1.5)
    }
  }
  if (style?.projectile) {
    const name = style.projectile,
      count = g.sprites.size(name)
    if (count) {
      const step = 1 / Math.max(2, length)
      const rear = at(Math.max(0, t - step)),
        front = at(Math.min(1, t + step))
      const rad =
        guided || path
          ? Math.atan2(rear.x - front.x, rear.y - front.y)
          : Math.atan2(-dx, -dy + 4 * arc * (1 - 2 * t))
      const frame = (Math.round((rad * count) / (2 * Math.PI)) + count) % count
      if (g.sprites.draw(c, name, p.x, p.y, owner, frame)) return
    } else {
      if (style.path === 'rocket') {
        if (
          p.pitch !== undefined &&
          style.tilt &&
          g.sprites.draw(
            c,
            rocketPose(
              style,
              path?.length ? rocketStep(path, flight!.course!, preparation, n).heading / 32 : angle,
              p.pitch,
            ),
            p.x,
            p.y,
            owner,
          )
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
