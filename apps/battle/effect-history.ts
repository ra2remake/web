import type { Signal } from '@ra2remake/engine/modules/tactics/api.js'

export type Effect = { tick: number; signal: Extract<Signal, { x: number }> }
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
    if (signal.type === 'battle:notice' && signal.kind === 'ability:launched')
      until = Math.max(until, tick + signal.amount * (signal.unit === 'airdrop' ? 2 : 1))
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
    const flying =
      (signal.type === 'battle:notice' &&
        signal.kind === 'ability:launched' &&
        tick + signal.amount * (signal.unit === 'airdrop' ? 2 : 1) > now) ||
      (signal.type === 'battle:trace' && signal.due + 1 > now && signal.due + 1 - tick > lifetime)
    if (excess && !flying) excess--
    else events[count++] = event
  }
  events.length = count
  if (excess) events.splice(0, excess)
}
