import type { Animation } from '@ra2remake/view/apps/bridge.js'
import type { Bank } from './bank.js'
import type { Section } from './weapons.js'
import { int, lower, names, num, yes } from './weapons.js'

export const range = (count: number, start = 0) =>
  Array.from({ length: Math.min(4096, Math.max(0, count)) }, (_, i) => start + i)

// AnimTypeClass::LoadFromINI (0x427F68) stores an integer countdown.
// AnimClass applies Normalized only after this conversion (0x4221FA).
// Use the same GameSpeed=2 reference as the infantry action timers.
export function animationDelay(rate: number, normalized = false) {
  const delay = rate === -1 ? 1 : rate > 0 ? Math.floor(900 / rate) : 0
  if (!normalized || !delay) return delay
  return delay < 5 ? [0, 1, 3, 4, 5][delay]! : Math.floor((delay * 8) / 3)
}

// Art.ini End is inclusive but LoopEnd is the first frame outside the loop.
// The metadata stored in the atlas is relative to this strip, never to the
// original sheet (which can contain several states and a shadow strip).
export function strip(config: Section, count: number, building = false) {
  const start = Math.max(0, int(config.start))
  const loop = Math.max(start, int(config.loopstart, start))
  // For a single pass, 0x4246EF compares the local stage with End.
  // The drawable range is still bounded by the actual sheet.
  const last = int(config.end, count - 1)
  const end = Math.min(count, Math.max(start + 1, last + 1 + (building ? start : 0)))
  const loopEnd = int(config.loopend, end)
  const stop = Math.min(end, Math.max(loop + 1, loopEnd + (loopEnd <= start ? start : 0)))
  const length = (building && config.loopend !== undefined ? stop : end) - start
  const random = names(config.randomrate).map(Number)
  const delays = names(config.randomloopdelay).map(Number)
  const fps =
    random.length === 2 && random.every(Number.isFinite)
      ? (random[0]! + random[1]!) / 2
      : num(config.rate, 900)
  const delay = animationDelay(fps, yes(config.normalized))
  const timing: Animation = {
    rate: delay ? 1 / delay : 0,
    loop: Math.min(Math.max(0, length - 1), loop - start),
    end: Math.min(length, stop - start),
    repeats: int(config.loopcount, 1),
  }
  if (
    building &&
    config.end !== undefined &&
    config.loopend === undefined &&
    delay &&
    timing.repeats === 1 &&
    last >= 0
  )
    timing.lastTick = Math.min(last, Math.max(0, count - start)) * delay + 1
  if (yes(config.reverse)) timing.reverse = true
  if (delays.length === 2 && delays.every(Number.isFinite))
    timing.delay = Math.max(0, Math.round((delays[0]! + delays[1]!) / 2))
  if (config.report || config.startsound) timing.report = lower(config.report || config.startsound)
  return { frames: range(length, start), timing }
}

export function animate(
  bank: Bank,
  key: string,
  file: string | undefined,
  frames: number[],
  palette: string,
  style: Animation,
  shadowOffset = 0,
) {
  if (!frames.length || !file) return
  bank.sequence(key, file, frames, palette, 0, 0, true)
  if (!bank.index.sequences[key]) return
  bank.index.animations![key] = style
  if (shadowOffset)
    bank.sequence(
      key + ':shadow',
      file,
      frames.map((i) => i + shadowOffset),
      'shadow',
      0,
      0,
      true,
    )
}

export function timed(rate: number, end: number, repeats = -1): Animation {
  return { rate, end, loop: 0, repeats }
}
