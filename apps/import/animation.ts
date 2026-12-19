import type { Animation } from '@ra2remake/view/apps/bridge.js'
import type { Bank } from './bank.js'
import type { Section } from './weapons.js'
import { int, lower, names, num, yes } from './weapons.js'

export const range = (count: number, start = 0) =>
  Array.from({ length: Math.min(4096, Math.max(0, count)) }, (_, i) => start + i)

// Art.ini End is inclusive but LoopEnd is the first frame outside the loop.
// The metadata stored in the atlas is relative to this strip, never to the
// original sheet (which can contain several states and a shadow strip).
export function strip(config: Section, count: number, building = false) {
  const start = Math.max(0, int(config.start))
  const loop = Math.max(start, int(config.loopstart, start))
  const end = Math.min(count, Math.max(start + 1, int(config.end, count - 1) + 1))
  const stop = Math.min(end, Math.max(loop + 1, int(config.loopend, end)))
  const length = (building && config.loopend !== undefined ? stop : end) - start
  const random = names(config.randomrate).map(Number)
  const delays = names(config.randomloopdelay).map(Number)
  const fps =
    random.length === 2 && random.every(Number.isFinite)
      ? (random[0]! + random[1]!) / 2
      : num(config.rate, 900)
  const timing: Animation = {
    rate: Math.max(0, Math.min(8, fps / 900)),
    loop: Math.min(Math.max(0, length - 1), loop - start),
    end: Math.min(length, stop - start),
    repeats: int(config.loopcount, 1),
  }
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
