import { Coverage } from '@ra2remake/view/apps/render/coverage.js'
import type { Client } from './client.js'
import type { Point, Row } from '@ra2remake/engine/modules/tactics/api.js'
import type { Viewport } from '@ra2remake/view/apps/render/isometric.js'

type RadarView = Pick<
  Client,
  'rules' | 'catalog' | 'budget' | 'sight' | 'shroud' | 'colors' | 'view' | 'signals' | 'alerts' | 'time'
>

type Alarm = Point & { tick: number; radius: number; priority: number; retired?: boolean }
// The 200-frame visibility countdown starts when the box has settled.
// More distant hits have a longer approach, even for the same unit type.
const holdTicks = 200,
  suppressionTicks = 400,
  maxAlerts = 6
const approach = (radius: number) => Math.ceil((radius - 8) / 0.7)

export class RadarAlerts {
  offset = (_: Point) => 0
  private entries: Alarm[] = []
  revision = 0
  clear() {
    this.entries.length = 0
    this.revision++
  }
  hit({ x, y }: Point, tick: number, important: boolean) {
    const priority = important ? 1 : 0
    this.entries = this.entries.filter((a) => tick - a.tick < suppressionTicks)
    const near = (a: Alarm) => (x - a.x) ** 2 + (y - a.y) ** 2 <= 8 ** 2
    if (this.entries.some((a) => a.priority >= priority && near(a))) return
    if (important) this.entries = this.entries.filter((a) => !near(a))
    const active = this.active(tick)
    if (active.length >= maxAlerts) {
      // Keep retired locations on cooldown. Otherwise a seventh battle
      // can make the first six restart their animation with every shot.
      const replace = active.find((a) => !a.priority) ?? (important && active[0])
      if (!replace) return
      replace.retired = true
    }
    const radius = (important ? 56 : 30) + Math.min(74, this.offset({ x, y }))
    this.entries.push({ x, y, tick, priority, radius })
    this.revision++
  }
  active(tick: number) {
    return this.entries.filter(
      (a) => !a.retired && tick >= a.tick && tick - a.tick < approach(a.radius) + holdTicks,
    )
  }
}

// Work in radar pixels, after the isometric stretch, so a rotating square
// stays square and the stroke stays legible on maps of different sizes.
export function drawAlarm(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  age: number,
  important = true,
  start = important ? 56 : 30,
) {
  const travel = approach(start)
  if (age < 0 || age >= travel + holdTicks) return
  const progress = Math.min(1, age / travel)
  // Fit a whole number of quarter turns at roughly 0.05 radians/tick.
  // Ease into the final upright square, then pulse only its colour.
  const quarter = Math.PI / 2
  const angle = Math.round((travel * 0.05) / quarter) * quarter
  const radius = (8 + (start - 8) * (1 - progress) ** 2) / Math.SQRT2
  c.save()
  c.translate(x, y)
  c.scale(c.canvas.height / 112, c.canvas.height / 112)
  c.rotate(progress < 1 ? angle * progress : 0)
  c.lineWidth = 2.4
  c.strokeStyle = '#310405bb'
  c.strokeRect(-radius, -radius, radius * 2, radius * 2)
  c.lineWidth = 1.25
  c.strokeStyle = Math.cos(age * 0.2) > 0 ? '#ff3434' : '#ff7560'
  c.strokeRect(-radius, -radius, radius * 2, radius * 2)
  c.restore()
}

// Cached data never includes unfiltered contacts or another seat's memory.
export class Radar {
  private readonly terrain = document.createElement('canvas')
  private readonly minerals = document.createElement('canvas')
  private readonly contacts = document.createElement('canvas')
  private sight: Client['sight'] | undefined
  private rows: readonly Row[] = []
  private coverage: Coverage | undefined
  private chart = -1
  private scanned = 0
  private cursor: IterableIterator<number> | undefined
  private ore = -1
  private masked = false
  private camera = ''
  constructor(
    private readonly game: RadarView,
    private readonly target: HTMLCanvasElement,
    private readonly minimap: HTMLCanvasElement,
    private readonly transform: { scale: number; dx: number; dy: number },
    private readonly iso: (p: Point) => Point,
  ) {
    game.alerts.offset = (at) => {
      const p = iso(at)
      return (
        Math.max(
          Math.abs(transform.dx + p.x * transform.scale - target.width / 2),
          Math.abs(transform.dy + p.y * transform.scale * 2 - target.height / 2),
        ) *
        (112 / target.height)
      )
    }
    this.minerals.width = this.terrain.width = this.contacts.width = target.width
    this.minerals.height = this.terrain.height = this.contacts.height = target.height
  }
  private paintTerrain(reset: boolean) {
    const {
      game,
      terrain,
      transform: { scale, dx, dy },
    } = this
    const c = terrain.getContext('2d')!
    const charted = game.budget.satellite || (game.rules.map.match?.explored && !game.budget.shroudedAt)
    if (game.shroud && (!charted || game.budget.blind.length)) {
      if (reset) {
        c.fillStyle = '#020507'
        c.fillRect(0, 0, terrain.width, terrain.height)
        this.cursor = game.sight.explored.values()
        this.scanned = 0
      }
      c.save()
      c.beginPath()
      const w = game.rules.map.width,
        side = Math.ceil(60 * scale)
      const mask =
        charted || game.sight.explored.size - this.scanned >= 512
          ? (this.coverage ??= new Coverage(terrain.width, terrain.height))
          : undefined
      mask?.clear()
      const clip = (k: number) => {
        if (!game.sight.remembers(k) && !game.sight.sees(k)) return
        const p = this.iso({ x: k % w, y: Math.floor(k / w) })
        // Align the mask to physical radar pixels. Revealing adjacent
        // cells on different frames then gives the same result as one pass.
        const x = Math.round(dx + (p.x - 29) * scale),
          y = Math.round(dy + (p.y - 15) * scale * 2)
        if (mask) mask.add(x, y, side, side)
        else c.rect(x, y, side, side)
      }
      if (charted) {
        for (let k = 0; k < w * game.rules.map.height; k++) clip(k)
      } else {
        // Do not ask for a terminal iterator result. A live Set iterator
        // can then continue at the first cell added during the next tick.
        while (this.scanned < game.sight.explored.size) {
          clip(this.cursor!.next().value!)
          this.scanned++
        }
      }
      mask?.spans((x, y, width) => c.rect(x, y, width, 1))
      c.clip()
      c.drawImage(this.minimap, 0, 0)
      c.restore()
    } else c.drawImage(this.minimap, 0, 0)
    this.scanned = game.sight.explored.size
  }
  private sameContacts(rows: readonly Row[]) {
    if (rows === this.rows) return true
    if (rows.length !== this.rows.length) return false
    for (let i = 0; i < rows.length; i++) {
      const a = rows[i]!,
        b = this.rows[i]!
      if (
        a !== b &&
        (a.x !== b.x ||
          a.y !== b.y ||
          a.under !== b.under ||
          a.type !== b.type ||
          a.owner !== b.owner ||
          a.neutral !== b.neutral)
      )
        return false
    }
    return true
  }
  private paintMinerals() {
    const {
      game,
      transform: { scale, dx, dy },
    } = this
    const c = this.minerals.getContext('2d')!
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.drawImage(this.terrain, 0, 0)
    c.setTransform(scale, 0, 0, scale * 2, dx, dy)
    for (const [key, f] of game.sight.ore) {
      if (game.shroud && !game.sight.remembers(key) && !game.sight.sees(key)) continue
      const p = this.iso(f)
      c.fillStyle = f.kind === 'gem' ? '#cba2ff' : '#dfc456'
      c.fillRect(p.x - 13, p.y - 8, 26, 16)
    }
  }
  // Match the painted footprint, including buildings larger than one cell.
  // Use the last drawn marker when several contacts overlap.
  contact(at: Point) {
    const rows = this.game.view.rows
    for (let i = rows.length - 1; i >= 0; i--) {
      const r = rows[i]!,
        p = this.iso(r),
        d = this.game.catalog[r.type]!
      const x = at.x - p.x + 15,
        y = at.y - p.y + 8
      if (x >= 0 && x < Math.max(25, d.width * 25) && y >= 0 && y < Math.max(14, d.height * 14)) return r
    }
    return undefined
  }
  private paintContacts() {
    const {
      game,
      transform: { scale, dx, dy },
    } = this
    const c = this.contacts.getContext('2d')!
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.drawImage(this.minerals, 0, 0)
    c.setTransform(scale, 0, 0, scale * 2, dx, dy)
    let last = ''
    const catalog = game.catalog,
      teams = game.colors
    for (const r of game.view.rows) {
      const p = this.iso(r),
        d = catalog[r.type]!
      const color =
        !r.owner && r.neutral === 'neutral'
          ? '#fff'
          : !r.owner && r.neutral === 'special'
            ? '#222'
            : teams[r.owner]!
      if (color !== last) c.fillStyle = last = color
      c.fillRect(p.x - 15, p.y - 8, Math.max(25, d.width * 25), Math.max(14, d.height * 14))
    }
  }
  draw(view: Viewport) {
    const {
      game,
      target,
      transform: { scale, dx, dy },
    } = this
    const online = game.budget.radar && game.budget.storm !== 'active'
    if (target.hidden === online) target.hidden = !online
    if (!online) {
      if (this.camera) target.getContext('2d')!.reset()
      this.camera = ''
      return
    }
    const sight = game.sight
    const reset =
      sight !== this.sight || this.masked !== game.shroud || this.chart !== sight.chartRevision
    const charted = game.budget.satellite || (game.rules.map.match?.explored && !game.budget.shroudedAt)
    const terrain = reset || (!charted && game.shroud && game.sight.explored.size !== this.scanned)
    if (terrain) {
      this.paintTerrain(reset)
      this.chart = sight.chartRevision
      this.sight = sight
      this.masked = game.shroud
    }
    const resources = terrain || this.ore !== sight.oreRevision
    if (resources) {
      this.paintMinerals()
      this.ore = sight.oreRevision
    }
    if (resources || !this.sameContacts(game.view.rows)) {
      this.paintContacts()
      this.camera = ''
    }
    this.rows = game.view.rows
    const { zoom, center, width, height } = view
    const alerts = game.alerts.active(game.time)
    const key = [
      zoom,
      center.x,
      center.y,
      width,
      height,
      alerts.length ? game.time : -1,
      game.alerts.revision,
      ...game.signals.points.map((b) => b.id),
    ].join(':')
    if (this.camera === key) return
    this.camera = key
    const c = target.getContext('2d')!
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.drawImage(this.contacts, 0, 0)
    c.setTransform(scale, 0, 0, scale * 2, dx, dy)
    for (const b of game.signals.points) {
      const pos = this.iso(b)
      c.fillStyle = game.colors[b.owner] ?? '#ffd571'
      c.fillRect(pos.x - 5 / scale, pos.y - 2.5 / scale, 10 / scale, 5 / scale)
    }
    c.lineWidth = 2 / scale
    c.strokeStyle = '#fff'
    c.strokeRect(
      center.x - width / (2 * zoom),
      center.y - height / (2 * zoom),
      width / zoom,
      height / zoom,
    )
    if (alerts.length) {
      c.setTransform(1, 0, 0, 1, 0, 0)
      for (const a of alerts) {
        const p = this.iso(a)
        drawAlarm(c, dx + p.x * scale, dy + p.y * scale * 2, game.time - a.tick, !!a.priority, a.radius)
      }
    }
  }
}
