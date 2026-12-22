import {
  guidedFlight,
  guidedLaunch,
  type Point,
  type Signal,
} from '@ra2remake/engine/modules/tactics/api.js'
import { heightPixels } from './motion.js'
import type { EffectView } from './particles.js'

type Trace = Extract<Signal, { type: 'battle:trace' }>
type Sample = Point & { z: number }
const cache = new WeakMap<Trace, Sample[]>()

// The gallery has no running match. Reuse the trajectory it calculated
// when building the shot timeline, including the selected launch tube.
export function bindTrajectory(signal: Trace, samples: Sample[]) {
  cache.set(signal, samples)
}

// Re-run only the deterministic part of the seeker for a visible shot.
// Actual pursuits of moving aircraft use the seat's live missile positions.
export function guidedTrace(g: Pick<EffectView, 'rules'>, signal: Trace, angle: number) {
  const { origin, weapon, aimX, aimY } = signal
  if (!origin || signal.tracking) return
  const cfg = g.rules.strategy
  const gun = cfg?.weapons[weapon],
    guide = gun?.guidance
  if (!cfg || !guide || guide.level) return
  const known = cache.get(signal)
  if (known) return known
  if (guide.courseLock) return
  const d = cfg.products[origin.unit]
  if (!d) return
  const bearing = origin.hull ?? Math.round(angle * 32) & 255
  const src = {
    x: signal.x + (origin.displacement?.x ?? 0) / 256,
    y: signal.y + (origin.displacement?.y ?? 0) / 256,
  }
  const start = guidedLaunch(
    src,
    bearing,
    d.secondary === weapon ? undefined : d.muzzle,
    !!signal.secondBarrel,
    origin.bank,
  )
  if (origin.airborne) start.z += origin.altitude ?? d.flightLevel ?? cfg.timing?.flightLevel ?? 0
  const end = { x: aimX, y: aimY }
  const target = signal.destination,
    altitude = target?.altitude ?? 0
  const samples = [start]
  guidedFlight(start, end, bearing, altitude, g.rules.weapons[weapon]!.speed, guide, undefined, {
    start: 0,
    id: 0,
    variation: 0,
    aircraft: !!target && cfg.products[target.unit]?.group === 'aircraft',
    samples,
  })
  cache.set(signal, samples)
  return samples
}

// Fit the sampled curve to screen endpoints (which include camera,
// muzzle and terrain offsets). Use horizontal travel for progress so a
// missile descending almost vertically stays over the target.
export function tracePoint(samples: readonly Sample[], a: Point, b: Point, t: number) {
  const head = samples[0]!,
    tail = samples.at(-1)!
  const f = Math.max(0, Math.min(1, t)) * (samples.length - 1)
  const p = samples[Math.floor(f)]!,
    q = samples[Math.ceil(f)]!,
    mix = f % 1
  const x = p.x + mix * (q.x - p.x) - head.x,
    y = p.y + mix * (q.y - p.y) - head.y
  const z = p.z + mix * (q.z - p.z)
  const dx = tail.x - head.x,
    dy = tail.y - head.y
  const u = dx || dy ? (dx * x + dy * y) / (dx * dx + dy * dy) : Math.max(0, Math.min(1, t))
  const rx = x - dx * u,
    ry = y - dy * u
  return {
    x: a.x + (b.x - a.x) * u + ((rx - ry) * 30) / 256,
    y:
      a.y +
      (b.y - a.y) * u +
      ((rx + ry) * 15) / 256 +
      heightPixels(head.z) * (1 - u) +
      heightPixels(tail.z) * u -
      heightPixels(z),
    pitch: undefined,
  }
}
