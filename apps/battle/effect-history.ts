import { specialLightTicks } from '@ra2remake/engine/modules/tactics/api.js'
import type { Signal, Row, Point } from '@ra2remake/engine/modules/tactics/api.js'

import type { Textures } from './textures.js'

export interface Plume extends Point {
  dx: number
  dy: number
  lift: number
  tick: number
  until: number
  name: string
  layers: number
}

// Active smoke is independent of the source actor. An intercept does
// not erase old puffs and gaining sight cannot reveal a hidden path.
export class Exhaust {
  readonly items: Plume[] = []
  private tick = -1

  clear() {
    this.items.length = 0
    this.tick = -1
  }

  advance(now: number) {
    if (now === this.tick) return false
    if (now < this.tick) this.clear()
    this.tick = now
    let count = 0
    for (const plume of this.items) if (plume.until > now) this.items[count++] = plume
    this.items.length = count
    return true
  }

  emit(r: Row, b: Pick<Textures, 'trace' | 'duration'>) {
    const m = r.combat?.missile
    if (!m || (!m.ignition && !m.trail)) return
    const smoke = b.trace(m.weapon)?.smoke
    if (!smoke) return
    const add = (name: string, layers: number) => {
      const age = Math.min(180, b.duration('fx:' + name))
      if (age <= 0) return
      this.items.push({
        name,
        layers,
        x: r.x,
        y: r.y,
        dx: m.dx,
        dy: m.dy,
        lift: m.visualLift ?? m.lift ?? 0,
        tick: this.tick,
        until: this.tick + age,
      })
    }
    if (m.ignition) add('v3takoff', m.ignition)
    if (m.trail) add(smoke, 1)
    if (this.items.length > 2048) this.items.splice(0, 256)
  }
}

export type Effect = { tick: number; signal: Extract<Signal, { x: number }> }
// The original map lights up before damage. The local mushroom cloud
// continues playing independently after the global flash has gone.
export const nuclearLight = { lead: 20, tail: 16, ramp: 6 } as const
export const nuclearCloudTicks = 120
const capacity = 512,
  lifetime = 80

// A long flight can outlive newer effects. Expire each entry independently
// while preserving the draw order and the array shared by the view.
export function trimEffects(events: Effect[], now: number) {
  if (!events.length || (events.length <= capacity && events[0]!.tick + lifetime >= now)) return
  let count = 0
  for (const event of events) {
    const { tick, signal } = event
    let until = tick + lifetime
    if (signal.type === 'unit:destroyed' && signal.subject?.debrisSeed !== undefined)
      until = Math.max(until, tick + 150)
    if (signal.type === 'unit:destroyed' && signal.subject?.sinkTicks)
      until = Math.max(until, tick + signal.subject.sinkTicks)
    if (signal.type === 'battle:notice' && signal.kind === 'ability:launched')
      until = Math.max(
        until,
        tick +
          (signal.unit === 'control'
            ? Math.max(180, specialLightTicks(signal.amount))
            : signal.amount * (signal.unit === 'airdrop' ? 2 : 1)),
      )
    else if (
      signal.type === 'battle:notice' &&
      signal.kind === 'ability:impact' &&
      signal.unit === 'strike'
    )
      until = tick + nuclearCloudTicks
    else if (signal.type === 'battle:notice' && signal.kind === 'production:placed') until = tick + 240
    else if (signal.type === 'battle:notice' && signal.kind === 'ability:cloud')
      until = Math.max(until, tick + signal.amount * 2)
    else if (signal.type === 'battle:trace')
      until = Math.max(until, signal.due + 1 + (signal.planes ?? 0) * 20 + 24)
    if (until >= now) events[count++] = event
  }
  events.length = count

  // Under load, discard older short effects before an in-flight rocket.
  let excess = count - capacity
  if (excess <= 0) return
  count = 0
  for (const event of events) {
    const { tick, signal } = event
    const lighting =
      signal.type === 'battle:notice' &&
      ((signal.kind === 'ability:impact' && signal.unit === 'strike' && tick + nuclearLight.tail > now) ||
        (signal.kind === 'ability:launched' &&
          signal.unit === 'control' &&
          tick + specialLightTicks(signal.amount) > now))
    const flying =
      (signal.type === 'battle:notice' &&
        signal.kind === 'ability:launched' &&
        tick + signal.amount * (signal.unit === 'airdrop' ? 2 : 1) > now) ||
      (signal.type === 'battle:trace' && signal.due + 1 > now && signal.due + 1 - tick > lifetime)
    if (excess && !flying && !lighting) excess--
    else events[count++] = event
  }
  events.length = count
  if (excess) events.splice(0, excess)
}
