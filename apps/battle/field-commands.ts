import type { Beacon } from '@ra2remake/engine/apps/network.js'
import { building, type Point, type Row } from '@ra2remake/engine/modules/tactics/api.js'
import { knownPassable } from '@ra2remake/engine/apps/briefing.js'
import type { Client } from './client.js'
import type { Land } from './land.js'

export class FieldSignals {
  points: Beacon[] = []
  selected = 0
  muted = false
  private next = 0
  constructor(private g: Client) {
    const seat = g.online
    if (seat) {
      this.points = seat.start.beacons ?? []
      seat.onSignal = (m) => {
        if (m.type === 'taunt') this.play(m.player, m.clip)
        else {
          const fresh = m.points.some((b) => !this.points.some((old) => old.id === b.id))
          this.points = m.points
          if (!this.points.some((b) => b.id === this.selected)) this.selected = 0
          if (fresh) this.cue()
        }
      }
    }
  }
  private cue() {
    this.g.sound(this.g.sprites.sounds?.globals.placebeacon ?? 'beaconplaced', { bus: 'ui' })
  }
  place(p: Point, text: string) {
    const g = this.g
    if (
      g.auto ||
      g.match.ended ||
      p.x < 0 ||
      p.y < 0 ||
      p.x >= g.rules.map.width ||
      p.y >= g.rules.map.height
    )
      return
    text = text.trim().slice(0, 80)
    if (g.online) g.online.signal({ type: 'beacon', x: p.x, y: p.y, text })
    else {
      if (this.points.length >= 5) this.points.shift()
      this.points.push({ owner: g.player, id: ++this.next, x: p.x, y: p.y, text })
      this.cue()
    }
    this.selected = 0
  }
  remove() {
    const g = this.g,
      id = this.selected
    if (!id || g.auto || !this.points.some((b) => b.id === id && b.owner === g.player)) return false
    if (g.online) g.online.signal({ type: 'removeBeacon', id })
    else this.points = this.points.filter((b) => b.id !== id)
    this.selected = 0
    return true
  }
  voice(clip: number) {
    const g = this.g
    if (g.match.ended || g.auto) return
    if (g.online) g.online.signal({ type: 'taunt', clip })
    else this.play(g.player, clip)
  }
  private play(player: number, clip: number) {
    if (this.muted) return
    const g = this.g,
      country = g.rules.map.match!.countries[player]
    const key = 'taunt:' + country + ':' + clip
    g.sound(
      !clip
        ? (g.sprites.sounds?.globals.cheer ?? 'cheer')
        : g.sprites.sounds?.groups[key]
          ? key
          : 'taunt:' + clip,
      { bus: 'broadcast', cooldown: 200 },
    )
  }
  hit(land: Land, p: Point) {
    for (let i = this.points.length - 1; i >= 0; i--) {
      const b = this.points[i]!,
        q = land.screen(land.iso(b))
      const x = Math.abs(p.x - q.x),
        y = p.y - q.y
      if (
        (x <= 20 && y >= -42 && y <= 10) ||
        (b.text && y >= -64 && y < -41 && x <= Math.min(145, 7 + 7 * b.text.length))
      )
        return b
    }
    return undefined
  }
  draw(c: CanvasRenderingContext2D, land: Land) {
    if (!this.points.length) return
    for (const b of this.points) {
      const p = land.iso(b)
      c.save()
      c.translate(p.x, p.y)
      c.scale(1 / land.zoom, 1 / land.zoom)
      c.fillStyle = this.g.colors[b.owner] ?? '#ffd571'
      c.strokeStyle = b.id === this.selected ? 'white' : '#0d121b'
      c.lineWidth = 2
      c.beginPath()
      c.moveTo(0, 0)
      c.lineTo(-6, -16)
      c.lineTo(-6, -38)
      c.lineTo(19, -32)
      c.lineTo(-2, -23)
      c.lineTo(1, 0)
      c.closePath()
      c.stroke()
      c.fill()
      c.beginPath()
      c.ellipse(0, 0, 14, 7, 0, 0, Math.PI * 2)
      c.strokeStyle = b.id === this.selected ? 'white' : c.fillStyle
      c.stroke()
      if (b.text) {
        c.font = 'bold 14px "Microsoft YaHei",sans-serif'
        const width = Math.min(275, c.measureText(b.text).width) + 14
        c.fillStyle = '#050b14df'
        c.fillRect(-width / 2, -64, width, 23)
        c.textAlign = 'center'
        c.fillStyle = 'white'
        c.fillText(b.text, 0, -48, 275)
      }
      c.restore()
    }
  }
}

export function scatterOrders(g: Client) {
  const units = g.owned.filter(
    (u) => !building(g.catalog[u.type]!) && !u.combat?.phasing && g.rules.units[u.type]!.speed > 0,
  )
  const moves = new Map<Row, Point>()
  if (!units.length) return moves
  const { width, height } = g.rules.map
  const departing = new Set(units.map((u) => u.id)),
    origins = new Set(units.map((u) => u.y * width + u.x))
  const occupied = new Set<number>(),
    space = new Set<number>()
  for (const r of g.view.rows) {
    if (departing.has(r.id)) continue
    const d = g.catalog[r.type]!
    for (let i = 0; i < d.height; i++)
      for (let j = 0; j < d.width; j++) occupied.add((r.y + i) * width + r.x + j)
  }
  const cx = units.reduce((a, r) => a + r.x, 0) / units.length,
    cy = units.reduce((a, r) => a + r.y, 0) / units.length
  // Plan from the outside in, reserving one tile of clearance where possible.
  const radius = (r: Row) => (r.x - cx) ** 2 + (r.y - cy) ** 2
  units.sort((a, b) => radius(b) - radius(a) || a.id - b.id)
  for (const u of units) {
    const movement = g.rules.units[u.type]!.movement
    const queue: Point[] = [u],
      seen = new Set([u.y * width + u.x])
    let best: Point | undefined,
      high = -Infinity
    const legal = (x: number, y: number) =>
      x >= 0 && y >= 0 && x < width && y < height && knownPassable(g.rules, movement, { x, y }, g.broken)
    for (let i = 0; i < queue.length; i++) {
      const p = queue[i]!
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++) {
          const x = p.x + dx,
            y = p.y + dy,
            k = y * width + x
          const dist = Math.max(Math.abs(x - u.x), Math.abs(y - u.y))
          if (!dist || dist > 6 || seen.has(k) || !legal(x, y)) continue
          if (dx && dy && (!legal(x, p.y) || !legal(p.x, y))) continue
          seen.add(k)
          if (occupied.has(k)) continue
          queue.push({ x, y })
          if (origins.has(k)) continue
          const outward = (x - u.x) * Math.sign(u.x - cx) + (y - u.y) * Math.sign(u.y - cy)
          const score = (space.has(k) ? 0 : 1000) - Math.abs(dist - 2) * 10 + outward
          if (score > high) {
            high = score
            best = { x, y }
          }
        }
    }
    if (!best) continue
    moves.set(u, best)
    origins.add(best.y * width + best.x)
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) space.add((best.y + dy) * width + best.x + dx)
  }
  return moves
}
