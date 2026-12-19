import type { Ambience, MapCue } from '@ra2remake/view/apps/bridge.js'
import type { Point } from '@ra2remake/engine/modules/tactics/api.js'
import type { Client } from './client.js'
import type { Land } from './land.js'
import type { Sprite } from './motion.js'

// The local view owns these timers. Pausing freezes their position. Neither
// listening to a sample nor hiding the camera advances gameplay randomness.
function interval(lo: number, hi: number, seed: number) {
  let n = Math.imul(seed ^ 0x731bf1a3, 0x45d9f3b)
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b)
  return lo + (((n ^ (n >>> 16)) >>> 0) % (1 + Math.max(0, hi - lo)))
}
export class EnvironmentAudio {
  private readonly scheduled: { event: MapCue; next: number }[] = []
  private readonly next = new Map<string, number>()
  private cheer = -1000
  private readonly loops = new Map<string, Point>()
  private checkAt = 0
  private seat = 0
  constructor(events: MapCue[] = []) {
    for (const [index, event] of events.entries())
      this.scheduled.push({ event, next: interval(event.min, event.max, index) })
  }
  advance(g: Client, sprites: Sprite[], now: number) {
    if (!g.paused && !g.match.ended)
      for (const item of this.scheduled) {
        if (g.time < item.next) continue
        const { event, next } = item
        item.next = event.repeat ? g.time + Math.max(1, interval(event.min, event.max, next)) : Infinity
        if (event.kind === 'cheer') {
          this.cheer = g.time
          const crowd = sprites.find((s) => !s.row.owner && g.catalog[s.row.type]?.group === 'infantry')
          if (crowd && !g.quiet) g.sound(g.sprites.sounds?.globals.cheer || event.clip, { at: crowd.row })
        } else if (!g.quiet) g.sound(event.clip)
      }
    if (now - this.cheer < 60)
      for (const s of sprites) {
        if (!s.row.owner && g.catalog[s.row.type]?.group === 'infantry') s.cheer = now - this.cheer
      }
  }
  mix(g: Client, land: Land, sources: Map<string, Point>) {
    if (g.paused || g.match.ended) return
    if (g.player !== this.seat) {
      this.seat = g.player
      this.loops.clear()
      this.next.clear()
      this.checkAt = 0
    }
    if (g.time >= this.checkAt) {
      this.checkAt = g.time + 4
      this.loops.clear()
      const nearest = new Map<string, { cue: Ambience; distance: number }>()
      for (const cue of g.data.landscape.ambience) {
        const group = g.sprites.sounds?.groups[cue.clip]
        if (!group) continue
        const p = land.iso(cue)
        const distance = (p.x - land.center.x) ** 2 + 4 * (p.y - land.center.y) ** 2
        if (distance > ((group.range ?? 10) * 42.43) ** 2) continue
        if (distance < (nearest.get(cue.clip)?.distance ?? Infinity))
          nearest.set(cue.clip, { cue, distance })
      }
      let played = false
      for (const { cue } of [...nearest.values()].sort((a, b) => a.distance - b.distance)) {
        const id = cue.clip,
          group = g.sprites.sounds!.groups[id]!
        if (group.loop && !group.delayMs) {
          if (this.loops.size < 2) this.loops.set(id, cue)
          continue
        }
        if (played || g.time < (this.next.get(id) ?? 0)) continue
        const [lo, hi] = group.delayMs ?? [5000, 9000]
        const wait = Math.max(
          1,
          Math.round((interval(lo, hi, g.time + cue.x + cue.y * 37) * g.rules.tickRate) / 1000),
        )
        this.next.set(id, g.time + wait)
        g.sound(id, { at: cue, bus: 'ambient', cooldown: 900 })
        played = true
      }
    }
    for (const [id, p] of this.loops) sources.set(id, p)
  }
}
