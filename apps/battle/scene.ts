import { designationTint } from '@ra2remake/view/apps/render/laser.js'
import { damagedAt, postDamaged, heightPixels } from './motion.js'
import { SpriteLayer } from './sprite-layer.js'
import { paintCrater } from './scars.js'
import { Markers } from './markers.js'
import { coarseClip } from '@ra2remake/view/apps/render/viewport.js'
import { contains, viewBounds } from '@ra2remake/view/apps/render/isometric.js'
import { tr } from '@ra2remake/view/mods/language.js'
import { isWater, fx } from './particles.js'
import { drawPlans } from './plans.js'
import { isEngine } from './motion.js'
import { EnvironmentAudio } from './ambience.js'
import { castShadow, paintActor, tracks, factoryInterior } from './actors.js'
import type { Sprite } from './motion.js'
import { sprite } from './motion.js'
import {
  unitLane,
  siteOrigin,
  siteClear,
  withinBase,
  withinForceShield,
  building,
  CELL,
  wallLine,
  allied,
} from '@ra2remake/engine/modules/tactics/api.js'
import { designationBeam, magneticBeam, magneticRay, temporalBeam } from './gunfire.js'
import { mount } from './actors.js'
import { heading } from './motion.js'
import { paintEffects, paintSky } from './effects.js'
import type { Row, Point } from '@ra2remake/engine/modules/tactics/api.js'
import { canPlace, placementMask, type PlacementMask } from '@ra2remake/engine/apps/briefing.js'
import { Client, element } from './client.js'
import { Land, diamond, distance, boxDrag } from './land.js'

import { oreKey, wallMask } from '@ra2remake/view/apps/render/terrain.js'
import type { Cover } from '@ra2remake/view/apps/render/relief.js'
import { actorDepth, paintOwner } from '@ra2remake/view/apps/render/poses.js'
export { wallMask }
type Draw = {
  depth: number
  cover?: Cover | undefined
} & ({ sprite: Sprite } | { paint: () => void })
export class Scene {
  readonly land: Land
  readonly ctx: CanvasRenderingContext2D
  readonly canvas = element<HTMLCanvasElement>('field')
  pointer: Point | undefined
  drag: Point | undefined
  hover: Row | undefined
  private readonly roster: Sprite[] = []
  private readonly markers = new Markers()
  private readonly routes = new Map<string, Path2D>()
  get accelerated() {
    return this.layer.accelerated
  }
  close() {
    this.layer.close()
  }
  private readonly labels: { row: Row; x: number; y: number; width: number }[] = []
  private readonly walls = new Map<number, Row>()
  private readonly traffic = new Set<number>()
  private readonly links: Row[] = []
  private readonly painted = new Map<number, ReturnType<typeof designationTint>>()
  private trafficReady = false
  onLoops?: (sources: ReadonlyMap<string, Point>) => void
  private readonly ambience: EnvironmentAudio
  private openUntil = new Map<number, number>()
  private beacon: { at: Point; time: number; color: string } | undefined
  constructor(
    readonly game: Client,
    private readonly layer = new SpriteLayer(),
  ) {
    this.ambience = new EnvironmentAudio(game.data.landscape.cues)
    this.land = new Land(game, this.canvas, element<HTMLCanvasElement>('radar'))
    this.ctx = this.canvas.getContext('2d', { alpha: false })!
  }
  private alpha = 1
  private now = 0
  sprite(row: Row, fraction?: number): Sprite {
    return sprite(
      this.game,
      this.land,
      row,
      fraction ?? this.alpha,
      fraction === undefined ? this.now : this.game.time + fraction,
    )
  }
  private picked: { point: Point; row: Row | undefined } | undefined
  private readonly cutouts = new WeakMap<Cover, Path2D>()
  private clip(cover: Cover, layer: SpriteLayer | undefined) {
    // The accelerator composites into the same 2D context. Flush on
    // both sides so a clipped actor cannot crop a later batch.
    layer?.flush()
    let path = this.cutouts.get(cover)
    if (!path) {
      path = new Path2D()
      path.rect(cover.origin.x - 1024, cover.origin.y - 1024, 2048, 2048)
      for (const { left, right, y } of cover.runs) path.rect(left, y, right - left, 1)
      this.cutouts.set(cover, path)
    }
    this.ctx.save()
    this.ctx.clip(path, 'evenodd')
  }
  private unclip(layer: SpriteLayer | undefined) {
    layer?.flush()
    this.ctx.restore()
  }
  pick(point: Point) {
    const click = this.land.world(point)
    // The post-draw cursor usually asks for the hover just resolved.
    if (this.picked && click.x === this.picked.point.x && click.y === this.picked.point.y)
      return this.picked.row
    let best: Row | undefined,
      score = Infinity
    for (const { row, pos, air, lift, building: stationary } of this.roster) {
      const def = this.game.catalog[row.type]!
      if (stationary) {
        const x = click.x - pos.x,
          y = click.y - pos.y
        const u = x / 60 + y / 30 + 0.5,
          v = y / 30 - x / 60 + 0.5
        if (score > 1.5 && u >= 0 && v >= 0 && u < def.width && v < def.height) {
          if (this.land.cover(row, def.width, def.height, lift)?.hides(click)) continue
          best = row
          score = 1.5
        } else if (
          score > 2 &&
          Math.abs(x - 15 * (def.width - def.height)) < (def.width + def.height) * 10 &&
          y > -54 &&
          y < 10 &&
          !this.land.cover(row, def.width, def.height, lift)?.hides(click)
        ) {
          best = row
          score = 2
        }
      } else {
        const infantry = def.group === 'infantry'
        const at = { x: pos.x, y: pos.y - lift - (infantry ? 12 : 8) }
        const delta = distance(click, at) / (infantry ? 18 : air ? 34 : 29) ** 2
        if (
          delta <= 1 &&
          delta < score &&
          !this.land.cover(row, def.width, def.height, lift)?.hides(click)
        ) {
          best = row
          score = delta
        }
      }
    }
    this.picked = { point: click, row: best }
    return best
  }
  private tree(p: Point) {
    return (
      ((Math.imul(p.x, 31) ^ Math.imul(p.y, 17)) >>> 0) % Math.max(1, this.game.ground.size('mirage'))
    )
  }
  obstacle(point: Point, cell: Point): Point | undefined {
    const g = this.game,
      { width, match } = g.rules.map
    const known = (k: number) => !g.broken.has(k) && (g.sees(k) || g.remembers(k)) && match!.obstacles[k]
    // A tree crown can cover another tile. Pick the frontmost visible
    // opaque pixel, keeping transparent margins available for ground fire.
    const click = this.land.world(point)
    let selected: Point | undefined,
      depth = -Infinity
    for (const { sprite, pos } of this.land.visibleDecor) {
      if (Math.abs(pos.x - click.x) > 96 || Math.abs(pos.y - click.y) > 160) continue
      const id = known(sprite.y * width + sprite.x)
      if (!id || !g.tag(id, 'tree')) continue
      const order = pos.y + 15 * this.land.level(sprite)
      if (
        order < depth ||
        this.land.cover(sprite)?.hides(click) ||
        !g.ground.opaque(
          'decor:' + sprite.name + ':' + sprite.frame,
          click.x - Math.round(pos.x),
          click.y - Math.round(pos.y),
          this.now / 5,
        )
      )
        continue
      selected = { x: sprite.x, y: sprite.y }
      depth = order
    }
    for (const p of g.budget.scenery ?? []) {
      const pos = this.land.iso(p)
      const order = pos.y + 15 * this.land.level(p)
      if (
        order >= depth &&
        g.ground.opaque(
          'mirage',
          click.x - Math.round(pos.x),
          click.y - Math.round(pos.y),
          this.tree(p),
        ) &&
        !this.land.cover(p)?.hides(click)
      ) {
        selected = { ...p }
        depth = order
      }
    }
    return (
      selected ??
      (known(cell.y * width + cell.x) && !this.land.cover(cell)?.hides(click) ? cell : undefined)
    )
  }
  box(a: Point, b: Point) {
    return this.roster
      .filter((s) => {
        if (!s.row.own || s.building) return false
        const p = this.land.screen({ x: s.pos.x, y: s.pos.y - s.lift - 9 })
        return (
          p.x >= Math.min(a.x, b.x) &&
          p.y >= Math.min(a.y, b.y) &&
          p.x <= Math.max(a.x, b.x) &&
          p.y <= Math.max(a.y, b.y)
        )
      })
      .map((s) => s.row.id)
  }
  mark(at: Point, color: string) {
    this.beacon = { at, time: this.game.time, color }
  }
  private placement:
    | { rows: readonly Row[]; sight: Client['sight']; ore: number; blocked: PlacementMask }
    | undefined
  private occupation() {
    const g = this.game,
      rows = g.view.rows,
      sight = g.sight,
      ore = sight.oreRevision
    const last = this.placement
    if (last && last.rows === rows && last.sight === sight && last.ore === ore) return last.blocked
    const blocked = placementMask(g.publicMap, rows, g.knownOre.values(), g.broken, g.budget.rubble)
    this.placement = { rows, sight, ore, blocked }
    return blocked
  }
  site(at: Point) {
    const type = this.game.build,
      d = this.game.catalog[type]!
    const point = siteOrigin(at, d)
    const g = this.game
    const blocked = this.occupation()
    const valid = canPlace(g.publicMap, g.view.rows, g.player, type, point, blocked, {
      has: (k) => g.sees(k),
    })
    const extension =
      valid && d.wallRange
        ? wallLine(
            point,
            d.wallRange,
            (p) =>
              g.view.rows.some((row) => row.own && row.type === type && row.x === p.x && row.y === p.y),
            (p) =>
              siteClear(g.publicMap, d, g.rules.units[type]!.movement, p, blocked, {
                has: (k) => g.sees(k),
              }) && this.land.level(p) === this.land.level(point),
          )
        : []
    return { point, valid, d, extension, blocked }
  }
  private connected(row: Row) {
    const g = this.game,
      w = g.rules.map.width
    if (!this.walls.size)
      for (const r of g.view.rows) if (g.tag(r.type, 'wall')) this.walls.set(r.x + r.y * w, r)
    return wallMask(row, (p) => {
      if (p.x < 0 || p.x >= w) return false
      const adjacent = this.walls.get(p.x + p.y * w)
      return adjacent?.type === row.type && adjacent.owner === row.owner
    })
  }
  private occupiedGate(r: Row) {
    const d = this.game.catalog[r.type]!,
      w = this.game.rules.map.width
    if (!this.trafficReady) {
      this.traffic.clear()
      for (const { row, building, air } of this.roster)
        if (!building && !air) {
          this.traffic.add(row.x + row.y * w)
          const to = row.combat?.moving
          if (to) this.traffic.add(to.x + to.y * w)
        }
      this.trafficReady = true
    }
    for (let x = r.x + d.solidRows; x < r.x + d.width; x++)
      for (let y = r.y; y < r.y + d.height; y++) if (this.traffic.has(x + y * w)) return true
    return false
  }
  private sampled: Client['view']['rows'] | undefined
  private guard: ReturnType<typeof coarseClip> | undefined
  private readonly nearby: Row[] = []
  private readonly poses: Sprite[] = []
  private sampleTime = -1
  private sampleAlpha = -1
  private collect() {
    const { land, game: g } = this
    const clip = coarseClip(land)
    const guard = this.guard
    // Several renders can use the same publication. Keep a small margin
    // while scrolling, and still check the exact viewport on every frame.
    // Beam sources are global even if both endpoints are outside the crop.
    if (
      this.sampled !== g.view.rows ||
      !guard ||
      clip.left < guard.left ||
      clip.top < guard.top ||
      clip.right > guard.right ||
      clip.bottom > guard.bottom
    ) {
      // Preview and remote adapters may edit an array in place. Only
      // retain the engine's immutable publication across renders.
      this.sampled = Object.isFrozen(g.view.rows) ? g.view.rows : undefined
      this.walls.clear()
      this.links.length = this.nearby.length = this.poses.length = 0
      const region = (this.guard = coarseClip(land, 360))
      for (const row of g.view.rows) {
        if (row.combat?.tractor || row.combat?.designating) this.links.push(row)
        if (row.combat?.inbound || contains(region, (row.x - row.y) * 30, (row.x + row.y) * 15))
          this.nearby.push(row)
      }
    }
    this.picked = undefined
    this.roster.length = 0
    this.painted.clear()
    this.trafficReady = false
    for (const row of this.links) {
      const mark = row.combat?.designating
      if (mark)
        this.painted.set(
          mark.target,
          designationTint(this.now - mark.start, g.sprites.trace(mark.weapon)?.targetColorAdd),
        )
    }
    // Pausing freezes the world, not the camera or the factory doors.
    if (this.sampleTime !== this.now || this.sampleAlpha !== this.alpha) {
      this.poses.length = 0
      this.sampleTime = this.now
      this.sampleAlpha = this.alpha
    }
    for (let i = 0; i < this.nearby.length; i++) {
      const row = this.nearby[i]!
      if (!row.combat?.inbound && !contains(clip, (row.x - row.y) * 30, (row.x + row.y) * 15)) continue
      let current = this.poses[i]
      if (!current || current.open || current.roof) current = this.poses[i] = this.sprite(row)
      if (
        land.inView(current.pos) ||
        (current.lift > 0 && land.inView({ x: current.pos.x, y: current.pos.y - current.lift }))
      )
        this.roster.push(current)
    }
  }
  draw(fraction?: number, showHealth = true, aftermath = 0) {
    this.alpha = Math.max(0, Math.min(1, fraction ?? 1))
    this.now = this.game.time + (fraction === undefined ? 0 : this.alpha)
    const { game: g, ctx: c, land } = this
    if (!g.build) this.placement = undefined
    land.begin(c)
    const bounds = viewBounds(land, 4)
    this.markers.begin((land.zoom * land.canvas.width) / Math.max(1, land.width), bounds)

    for (const { key, pos, at } of land.visibleAttached)
      if (land.inView(pos) && !isWater(g, at))
        g.ground.draw(c, key, pos.x, pos.y, 0, g.ground.sample(key, this.now))
    for (const spot of g.scars.values()) {
      const p = land.iso(spot),
        age = this.now - spot.at
      if (age < 1 || !land.inView(p, 36)) continue
      c.save()
      c.globalAlpha *= Math.max(
        0,
        Math.min(spot.image.startsWith('ground:') ? 1 : 0.74, (1350 - age) / 300),
      )
      c.translate(p.x, p.y)
      c.scale(spot.scale, spot.scale)
      if (spot.image.startsWith('crater:')) {
        paintCrater(c, spot)
      } else g.sprites.draw(c, spot.image, 0, 0)
      c.restore()
    }
    if (g.budget.rubble)
      for (const at of g.budget.rubble) {
        const p = land.iso(at)
        if (!land.inView(p, 300)) continue
        g.sprites.draw(c, 'actor:' + at.type + ':rubble', p.x, p.y, 0)
      }
    const at = this.pointer ? land.pick(this.pointer) : undefined
    this.collect()
    this.ambience.advance(g, this.roster, this.now)
    if (this.onLoops && !g.quiet) {
      const sources = new Map<string, Point>()
      const take = (name: string | undefined, r: Point, pos: Point) => {
        if (!name || !g.sprites.sounds?.groups[name]?.loop) return
        const prior = sources.get(name)
        if (!prior || distance(pos, land.center) < distance(land.iso(prior), land.center))
          sources.set(name, r)
      }
      for (const { pos, key, at } of land.visibleAttached)
        if (land.inView(pos) && g.remembers(at.x + at.y * g.rules.map.width))
          take(g.ground.animation(key)?.report, at, pos)
      for (const { row: r, pos } of this.roster) {
        const style = g.sprites.actor(r.type)?.sounds
        if (!style || r.combat?.disabled) continue
        take(style.ambientsound, r, pos)
        if (r.own?.status?.bomb) take(g.sprites.sounds?.globals.bombticking, r, pos)
        if (r.combat?.draining) take(g.sprites.animation('fx:drain')?.report, r, pos)
        if (
          building(g.catalog[r.type]!)
            ? (g.sprites.actor(r.type)?.windows?.length
                ? postDamaged(g.rules, r)
                : damagedAt(g.rules, r)) && g.sprites.actor(r.type)?.fireOffsets?.length
            : r.hp * 4 < r.maxHp && g.catalog[r.type]!.group !== 'infantry'
        )
          take(g.sprites.animation('fx:fire01')?.report, r, pos)
        if (r.own?.status?.charge === g.catalog[r.type]!.charge && g.catalog[r.type]?.special) {
          const key = 'actor:' + r.type + ':'
          if (this.now - (g.motion.get(r.id)?.charge ?? -1000) >= g.sprites.duration(key + 'arming'))
            take(g.sprites.animation(key + 'ready')?.report, r, pos)
        }
        const flying = g.catalog[r.type]?.fixedWing && r.combat?.offset && r.combat.altitude
        if ((r.combat?.moving || flying) && !isEngine(g, r)) take(style.movesound, r, pos)
        const fired = g.firing.get(r.id)
        if (fired && g.time - fired.tick <= 8)
          take(g.sprites.trace(fired.signal.weapon)?.report?.[0], r, pos)
      }
      for (const { tick, signal } of g.notices) {
        if (
          signal.type !== 'battle:trace' ||
          !signal.planes ||
          (signal.origin && g.catalog[signal.origin.unit]?.strikeTeam?.aircraft)
        )
          continue
        const left = signal.due + 1 - this.now
        if (this.now >= tick && left < 22 && left > -24) {
          const target = { x: signal.aimX, y: signal.aimY }
          take('migmoveloop', target, land.iso(target))
        }
      }
      if (g.origin) take('chronosphereselect', g.origin, land.iso(g.origin))
      this.ambience.mix(g, land, sources)
      this.onLoops(sources)
    }
    this.hover = this.pointer ? this.pick(this.pointer) : undefined
    const queue: Draw[] = []
    // Share the sprite pass with ore and flat scenery. Flush before any
    // direct Canvas painting to preserve the original back-to-front order.
    const layer = this.layer.begin(c, this.roster.length)
    this.markers.layer = g.sprites.layer = g.ground.layer = layer
    g.sprites.clip = g.ground.clip = bounds
    try {
      const ore = g.knownOre
      for (const { key, pos: p } of land.visibleOre) {
        if (!land.inView(p, 60)) continue
        const field = ore.get(key)!
        if (!g.ground.draw(c, oreKey(field), p.x, p.y)) {
          layer?.flush()
          c.fillStyle = field.kind === 'ore' ? '#f2c449' : '#72ebe1'
          for (let i = 0; i < Math.min(5, field.amount); i++) {
            c.beginPath()
            c.ellipse(p.x + ((i * 13) % 29) - 14, p.y + ((i * 7) % 11) - 5, 4, 3, 0, 0, 2 * Math.PI)
            c.fill()
          }
        }
        const seed = (Math.imul(field.x, 1327) ^ Math.imul(field.y, 7151)) >>> 0
        const phase = (this.now + seed) % ((field.kind === 'gem' ? 160 : 260) + (seed % 140))
        if (phase < 12)
          g.sprites.draw(c, 'fx:spark', p.x + (seed % 29) - 14, p.y - 7 + (seed % 11), 0, phase * 0.5)
      }
      for (const a of g.budget.hazards) {
        const p = land.iso(a.at),
          radius = a.range * 42.43
        if (!land.inView(p, radius)) continue
        layer?.flush()
        c.save()
        c.translate(p.x, p.y)
        c.globalAlpha *= a.intensity === undefined ? 1 : Math.max(0.15, a.intensity / 100)
        c.scale(1, 0.5)
        const tint = c.createRadialGradient(0, 0, 0, 0, 0, radius)
        tint.addColorStop(0, '#65ff2477')
        tint.addColorStop(0.72, '#7cff2033')
        tint.addColorStop(1, '#81ff2000')
        c.fillStyle = tint
        c.fillRect(-radius, -radius, radius * 2, radius * 2)
        c.restore()
      }
      for (const at of g.budget.crates) {
        const p = land.iso(at)
        if (!g.ground.draw(c, 'crate', p.x, p.y)) {
          layer?.flush()
          c.fillStyle = '#bc8851'
          c.fillRect(p.x - 10, p.y - 9, 20, 13)
          c.strokeStyle = '#553412'
          c.strokeRect(p.x - 10, p.y - 9, 20, 13)
        }
      }
      for (const { sprite, pos, flat } of land.visibleDecor) {
        if (!land.inView(pos)) continue
        const key = land.terrain.decoration(sprite, g.broken)
        if (!key) continue
        if (flat) {
          g.ground.draw(c, key, pos.x, pos.y)
          continue
        }
        let age = this.now / 5
        if (sprite.name.startsWith('tibtre')) {
          const vent = g.notices.findLast(
            (e) =>
              e.signal.type === 'battle:notice' &&
              e.signal.kind === 'ore:spawned' &&
              e.signal.x === sprite.x &&
              e.signal.y === sprite.y,
          )
          const elapsed = vent ? this.now - vent.tick : Infinity
          age = elapsed >= 0 && elapsed < 24 ? (elapsed * g.ground.size(key)) / 24 : 0
        }
        const cover = land.cover(sprite)
        if (cover) this.clip(cover, layer)
        g.ground.draw(c, key + ':shadow', pos.x, pos.y, 0, age)
        if (cover) this.unclip(layer)
        queue.push({
          depth: pos.y + 15 * land.level(sprite),
          cover,
          paint: () => {
            g.ground.draw(c, key, pos.x, pos.y, 0, age)
          },
        })
      }
      const tree = (cell: Point, pos: Point) => {
        const f = this.tree(cell)
        const cover = land.cover(cell)
        if (cover) this.clip(cover, layer)
        g.ground.draw(c, 'mirage:shadow', pos.x, pos.y, 0, f)
        if (cover) this.unclip(layer)
        queue.push({
          depth: pos.y + 15 * land.level(cell),
          cover,
          paint: () => {
            g.ground.draw(c, 'mirage', pos.x, pos.y, 0, f)
          },
        })
      }
      for (const cell of g.budget.scenery ?? []) {
        const pos = land.iso(cell)
        if (land.inView(pos)) tree(cell, pos)
      }
      // Map objects outside LocalSize can project into the viewport. They
      // have no simulation entity and must stay out of the selection roster.
      if (!g.shroud)
        for (const item of g.data.landscape.border) {
          const pos = land.iso(item)
          const d = g.catalog[item.type]
          if (!d || !land.inView(pos)) continue
          const key = 'actor:' + item.type
          const cover = land.cover(item, d.width, d.height)
          if (cover) this.clip(cover, layer)
          g.sprites.draw(c, key + ':base', pos.x, pos.y)
          g.sprites.draw(c, key + ':shadow', pos.x, pos.y)
          if (cover) this.unclip(layer)
          queue.push({
            depth: pos.y + 15 * land.level(item) + (d.width + d.height - 2) * 9,
            cover,
            paint: () => {
              if (item.hp > 128 || !g.sprites.draw(c, key + ':damaged', pos.x, pos.y))
                g.sprites.draw(c, key, pos.x, pos.y)
            },
          })
        }
      // Old sightings are scenery only. They never become selectable entities.
      for (const [cell, memory] of g.structures) {
        if (g.contacts.has(cell) || (g.shroud && !memory.seen)) continue
        const pos = land.iso(memory)
        if (!land.inView(pos)) continue
        const key = 'actor:' + memory.type,
          d = g.catalog[memory.type]!
        const cover = land.cover(memory, d.width, d.height)
        if (cover) this.clip(cover, layer)
        g.sprites.draw(c, key + ':base', pos.x, pos.y, memory.owner)
        g.sprites.draw(c, key + ':shadow', pos.x, pos.y)
        if (cover) this.unclip(layer)
        queue.push({
          depth: pos.y + 15 * land.level(memory) + (d.width + d.height - 2) * 9,
          cover,
          paint: () => {
            c.save()
            if (memory.seen) c.globalAlpha = 0.72
            if (!memory.damaged || !g.sprites.draw(c, key + ':damaged', pos.x, pos.y, memory.owner))
              g.sprites.draw(c, key, pos.x, pos.y, memory.owner)
            c.restore()
          },
        })
      }
      for (const [id, end] of this.openUntil) if (end < g.time) this.openUntil.delete(id)
      this.routes.clear()
      for (const sprite of this.roster) {
        const { row: r, pos, air } = sprite,
          d = g.catalog[r.type]!,
          key = 'actor:' + r.type
        if ((r.combat?.packingUntil ?? 0) > this.now) continue
        if (
          !g.observer &&
          r.combat?.camouflaged &&
          g.ground.exists('mirage') &&
          (this.now + 17 * r.id) % 120 < 36
        ) {
          tree(r, pos)
          if (g.selected.has(r.id) || this.hover?.id === r.id) this.indicator(sprite)
          continue
        }
        const disguise = g.observer ? undefined : r.own?.status?.disguise
        const visible = disguise ? { ...sprite, row: { ...r, ...disguise } } : sprite
        const highlight = g.selected.has(r.id) || this.hover?.id === r.id
        let cover = land.cover(r, d.width, d.height)
        // Most units beside a cliff never touch its projected edge.
        // Avoid breaking an entire sprite batch for their empty margins.
        const radius = d.group === 'infantry' ? 24 : d.group === 'naval' || air ? 80 : 46
        if (
          cover &&
          !sprite.building &&
          !cover.overlaps(pos.x - radius, pos.y - radius, 2 * radius, 2 * radius)
        )
          cover = undefined
        const shadow =
          cover &&
          !sprite.building &&
          !r.combat?.moving &&
          !cover.overlaps(pos.x - radius, pos.y - 22, 2 * radius, 52)
            ? undefined
            : cover
        if (shadow) this.clip(shadow, layer)
        if (!sprite.building) tracks(c, g, visible, this.now)
        if (sprite.building) {
          const tint = this.painted.get(r.id)
          const base = () => g.sprites.draw(c, key + ':base', pos.x, pos.y, paintOwner(r))
          if (tint) g.sprites.tintActor(tint, base)
          else base()
          // Ground selection belongs behind the open roof and factory interior.
          if (highlight) this.indicator(sprite)
          const gate = r.combat?.gate
          if (gate?.air && g.sprites.exists(key + ':roofopen') && g.sprites.exists(key + ':roof')) {
            sprite.roof = true
          } else if (!gate?.air && d.exit && g.sprites.exists(key + ':open')) {
            const busy = !!gate || this.occupiedGate(r)
            if (busy) this.openUntil.set(r.id, g.time + 6)
            if (this.openUntil.has(r.id)) {
              sprite.open = true
            }
          }
          if (tint) g.sprites.tintActor(tint, () => factoryInterior(c, g, sprite))
          else factoryInterior(c, g, sprite)
          castShadow(c, g, sprite, this.now, g.tag(r.type, 'wall') ? this.connected(r) : 0)
        } else if (!castShadow(c, g, visible, this.now, 0)) {
          this.markers.shadow(c, pos.x + 4, pos.y + 2, d.group === 'infantry' ? 7 : air ? 19 : 17)
        }
        if (highlight && !sprite.building) this.indicator(sprite)
        if (shadow) this.unclip(layer)
        queue.push({
          depth: actorDepth(g, sprite, this.now) + 15 * land.level(r),
          cover: air ? land.cover(r, d.width, d.height, sprite.lift) : cover,
          sprite: visible,
        })
      }
      if (this.routes.size) {
        layer?.flush()
        this.drawRoutes()
      }
      // WaveClass is depth tested. A beam reaching a power plant
      // disappears behind its facade, and leaves the turret visible.
      for (const row of this.links) {
        const mark = row.combat?.designating
        const link = mark ?? row.combat?.tractor
        if (!link) continue
        const style = g.sprites.trace(link.weapon)
        if (!mark && !style?.magnetic) continue
        const victim = g.row(link.target)
        if (!victim) continue
        const a = this.sprite(row),
          b = this.sprite(victim)
        if (!land.inView(a.pos, 340) && !land.inView(b.pos, 340)) continue
        const box = g.catalog[victim.type]!
        const anchor = b.building
          ? {
              x: b.pos.x + 15 * (box.width - box.height),
              y: b.pos.y + 7.5 * (box.width + box.height - 2),
            }
          : { x: b.pos.x, y: b.pos.y - b.lift }
        const actor = g.sprites.actor(row.type)
        const slot =
          actor?.mounts[link.weapon] ??
          (mark ? actor?.mounts.secondary : undefined) ??
          actor?.mounts.primary
        if (mark) {
          const offset = slot ? mount(heading(row, victim), slot[0], slot[1], slot[2]) : { x: 0, y: -14 }
          const start = { x: a.pos.x + offset.x, y: a.pos.y + offset.y - a.lift }
          const color = g.sprites.laserColor(row.owner) ?? '#ff5555'
          // The live pointer terminates on the ground under the marked
          // structure and can be hidden by the walls and roof.
          layer?.flush()
          designationBeam(c, start, anchor, this.now, color)
          continue
        }
        if (!style?.magnetic) continue
        const ray = magneticRay(
          { x: a.pos.x, y: a.pos.y - a.lift },
          anchor,
          heading(row, victim),
          a.heading,
          slot,
          actor?.turret?.offset ?? 0,
          style.magnetic,
        )
        layer?.flush()
        const overlay = magneticBeam(
          c,
          ray.start,
          ray.end,
          this.now,
          style.magnetic,
          style.color,
          link.start === undefined ? 20 : this.now - link.start,
          ray.cross,
          victim.combat?.altitude ?? 0,
        )
        if (overlay)
          queue.push({
            depth: actorDepth(g, b, this.now) + 15 * land.level(b.row) + 0.1,
            paint: () => {
              layer?.flush()
              overlay()
            },
          })
      }
      queue.sort((a, b) => a.depth - b.depth)
      for (const item of queue) {
        if (item.cover) this.clip(item.cover, layer)
        if ('sprite' in item) this.actor(item.sprite)
        else item.paint()
        if (item.cover) this.unclip(layer)
      }
      // Keep emission order when two launch rails overlap in projection.
      // The newest flame covers the spent smoke of the previous rocket.
      for (const plume of g.exhaust.items) {
        const p = land.iso(plume)
        p.x += 30 * (plume.dx - plume.dy)
        p.y += 15 * (plume.dx + plume.dy) - heightPixels(plume.lift)
        if (!land.inView(p, 90)) continue
        for (let i = 0; i < plume.layers; i++) fx(c, g, p, plume.name, this.now - plume.tick)
      }
    } finally {
      g.sprites.clip = g.ground.clip = undefined
      this.markers.layer = g.sprites.layer = g.ground.layer = undefined
      layer?.end()
    }
    for (const row of this.links) {
      const link = row.combat?.tractor
      if (!link || g.sprites.trace(link.weapon)?.magnetic) continue
      const victim = g.row(link.target)
      if (!victim) continue
      const a = this.sprite(row),
        b = this.sprite(victim)
      if (!land.inView(a.pos, 340) && !land.inView(b.pos, 340)) continue
      const box = g.catalog[victim.type]!
      const endpoint = b.building
        ? {
            x: b.pos.x + 15 * (box.width - box.height),
            y: b.pos.y + 7.5 * (box.width + box.height - 2) - 23,
          }
        : { x: b.pos.x, y: b.pos.y - b.lift - 7 }
      const slots = g.sprites.actor(row.type)?.mounts
      const slot = slots?.[link.weapon] ?? slots?.primary
      const offset = slot ? mount(heading(row, victim), slot[0], slot[1], slot[2]) : { x: 0, y: -14 }
      const start = { x: a.pos.x + offset.x, y: a.pos.y + offset.y - a.lift }
      if (g.rules.strategy?.weapons[link.weapon]?.effect === 'erase')
        temporalBeam(c, start, endpoint, this.now)
      else magneticBeam(c, start, endpoint, this.now)
    }
    for (const seg of g.budget.beams ?? []) {
      const a = land.iso(seg.a),
        b = land.iso(seg.b)
      const draw = seg.temporal ? temporalBeam : magneticBeam
      draw(c, { x: a.x, y: a.y - 17 }, { x: b.x, y: b.y - 42 }, this.now)
    }
    if (g.notices.length || g.view.info.seekers?.length) paintEffects(c, g, land, this.now + aftermath)
    land.fog(c)
    paintSky(c, g, this.now + aftermath, g.budget.storm === 'active', g.budget.dominatorUntil)
    // CHRONOAR loops on the local source selection only. No order or
    // ability:origin event is sent until the destination is confirmed.
    if (g.tool === 'special' && g.origin) {
      const p = land.iso(g.origin)
      const frame = g.sprites.sample('fx:chronoIn', this.now - g.originTick, 'loop')
      g.sprites.draw(c, 'fx:chronoIn', p.x, p.y - 5, g.player, frame)
    }
    // The inbound order can originate in shroud.
    if (g.budget.intentLines?.length) {
      this.routes.clear()
      for (const line of g.budget.intentLines)
        this.addRoute(land.iso(line.from), land.iso(line.to), line.attack ? '#ff6c54' : '#dc89ff')
      this.drawRoutes()
    }
    if (g.selected.size && g.tool === 'select') {
      const shown = new Set<string>()
      for (const r of g.choices) {
        if (!building(g.catalog[r.type]!)) continue
        const key = r.owner + ':' + r.type
        if (shown.has(key)) continue
        shown.add(key)
        this.coverage(r.type, r.owner)
      }
    }
    if (g.drafts.active || g.selected.size) drawPlans(c, g, land, this.now)
    this.labels.length = 0
    this.markers.beginOverlay(c, this.roster.length)
    for (const s of this.roster) {
      if (s.building) this.status(s)
      if (s.row.combat?.bomb) {
        const d = g.catalog[s.row.type]!
        g.sprites.draw(
          c,
          'fx:bombcurs',
          s.pos.x + (s.building ? 15 * (d.width - d.height) : 0),
          s.pos.y - (s.building ? 75 : s.lift + 48),
          0,
          this.now * 0.6,
        )
      }
      if (s.row.combat?.rank) this.insignia(s)
      if (
        showHealth &&
        (g.healthBars ||
          g.selected.has(s.row.id) ||
          this.hover?.id === s.row.id ||
          (s.row.own && s.row.hp < s.row.maxHp))
      )
        this.health(s)
    }
    this.markers.endOverlay(c)
    // Hover labels, ammunition and power status stay above clustered bars.
    for (const { row, x, y, width } of this.labels) this.caption(row, x, y, width)
    g.signals.draw(c, land)
    const mark = this.beacon
    if (mark && this.now - mark.time < 14) {
      const point = land.iso(mark.at)
      c.strokeStyle = mark.color
      c.lineWidth = 2
      c.beginPath()
      c.ellipse(
        point.x,
        point.y,
        18 - (this.now - mark.time),
        9 - (this.now - mark.time) / 2,
        0,
        0,
        Math.PI * 2,
      )
      c.stroke()
    }
    const site = g.blueprint ?? at
    if (site && g.tool === 'place' && g.build) this.preview(site)
    else if (at && g.tool === 'special') {
      const launcher = g.row(g.launcher)
      const ability = launcher && g.catalog[launcher.type]!.special
      const native = g.rules.strategy?.timing
      const product = launcher && g.catalog[launcher.type]
      const blast = product?.payload && g.rules.weapons[product.payload]
      const size =
        native && ability === 'storm'
          ? g.rules.strategy!.stormRadius
          : native && ability === 'strike' && blast
            ? blast.radius / CELL
            : (product?.range ?? 2)
      const p = land.iso(at)
      c.beginPath()
      if (
        ability === 'shield' ||
        ability === 'teleport' ||
        ability === 'control' ||
        (native && ability === 'storm')
      ) {
        diamond(c, land.iso({ x: at.x - size, y: at.y - size }), 2 * size + 1, 2 * size + 1)
      } else c.ellipse(p.x, p.y, size * 42, size * 21, 0, 0, Math.PI * 2)
      c.strokeStyle = '#ffcc6b'
      c.fillStyle = '#ffbf3930'
      c.lineWidth = 1.5
      c.fill()
      c.stroke()
      if (native && ability === 'control' && blast) {
        c.beginPath()
        const radius = blast.radius / CELL
        c.ellipse(p.x, p.y, radius * 42, radius * 21, 0, 0, Math.PI * 2)
        c.strokeStyle = '#f38a68'
        c.stroke()
      }
      if (native && ability === 'force') {
        c.strokeStyle = '#8edcff'
        for (const row of g.view.rows) {
          const card = g.catalog[row.type]!
          if (
            !building(card) ||
            !allied(g.rules, g.player, row.owner) ||
            !withinForceShield(g.rules, at, row, card, size)
          )
            continue
          c.beginPath()
          diamond(c, land.iso(row), card.width, card.height)
          c.stroke()
        }
      }
    }
    if (this.drag && this.pointer && boxDrag(this.drag, this.pointer)) {
      const a = land.world(this.drag),
        b = land.world(this.pointer)
      c.lineWidth = 1 / land.zoom
      c.strokeStyle = '#b5fc9b'
      c.fillStyle = 'rgba(100,235,126,.10)'
      c.fillRect(a.x, a.y, b.x - a.x, b.y - a.y)
      c.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y)
    }
    land.drawRadar()
  }
  private actor(s: Sprite) {
    const mask = s.building && this.game.tag(s.row.type, 'wall') ? this.connected(s.row) : 0
    const mark = s.building && this.painted.get(s.row.id)
    const draw = () => paintActor(this.ctx, this.game, s, this.now, mask)
    let visible = false
    if (mark) {
      this.game.sprites.tintActor(mark, () => {
        visible = draw()
      })
    } else visible = draw()
    if (!visible) this.placeholder(s, Math.round(s.pos.x), Math.round(s.pos.y - s.lift))
  }
  // Keep mod prototypes and incomplete local installations playable.
  private placeholder(s: Sprite, x: number, y: number) {
    this.game.sprites.flush()
    const c = this.ctx,
      g = this.game,
      r = s.row,
      d = g.catalog[r.type]!
    const color = g.colors[r.owner] ?? '#abb2bb'
    c.save()
    c.lineWidth = 1.5
    c.fillStyle = color
    c.strokeStyle = '#121820'
    c.beginPath()
    if (s.building) {
      diamond(c, s.pos, d.width, d.height)
      c.fillStyle = '#1a2430df'
      c.strokeStyle = color
      c.fill()
      c.stroke()
      const w = Math.max(25, Math.min(100, 20 * (d.width + d.height)))
      const title = g.label(r.type),
        cx = x + (d.width - d.height) * 15,
        cy = y + (d.width + d.height - 2) * 7.5
      c.fillStyle = color
      c.fillRect(cx - w / 2, cy - 15, w, 4)
      c.fillStyle = '#f2f5f9'
      c.textAlign = 'center'
      c.font = 'bold 12px sans-serif'
      c.fillText(title, cx, cy + 4, w)
    } else {
      if (s.air) {
        c.moveTo(x, y - 19)
        c.lineTo(x + 20, y + 8)
        c.lineTo(x, y + 1)
        c.lineTo(x - 20, y + 8)
        c.closePath()
      } else if (d.group === 'infantry') {
        c.ellipse(x, y - 7, 5, 9, 0, 0, Math.PI * 2)
      } else c.roundRect(x - 14, y - 15, 28, 18, 4)
      c.fill()
      c.stroke()
      if (d.group !== 'infantry') {
        c.fillStyle = '#102036'
        c.textAlign = 'center'
        c.font = 'bold 10px sans-serif'
        c.fillText(g.tag(r.type, 'mcv') ? tr('基地车') : g.label(r.type).slice(0, 2), x, y - 3, 23)
      }
    }
    c.restore()
  }
  private indicator(s: Sprite) {
    const { ctx: c, game: g } = this,
      { pos: p, row: r } = s
    const d = g.catalog[r.type]!,
      color =
        !g.focus && r.owner
          ? g.colors[r.owner]!
          : r.owner === g.player
            ? '#79ff65'
            : allied(g.rules, r.owner, g.player)
              ? '#68e7ff'
              : r.owner
                ? '#fa5652'
                : '#fede7e'
    if (s.building) {
      this.game.sprites.flush()
      c.lineWidth = 1.6
      c.strokeStyle = color
      c.fillStyle = color + '12'
      c.beginPath()
      diamond(c, p, d.width, d.height)
      c.fill()
      c.stroke()
    } else this.markers.ring(c, p.x, p.y, d.group === 'infantry' ? 12 : 24, color)
    if (r.own && g.selected.has(r.id) && !g.drafts.orders.has(r.id) && !r.own.status?.plan) {
      const o = r.own.order
      const target =
        o.kind === 'attack'
          ? g.row(o.target)
          : o.kind === 'move' || o.kind === 'bombard'
            ? o.destination
            : r.own.status?.rally
      if (target) {
        const to = this.land.iso(target)
        const color = o.kind === 'attack' || o.kind === 'bombard' ? '#ff4939' : '#b4ff75'
        this.addRoute(p, to, color)
      }
    }
  }
  private addRoute(a: { x: number; y: number }, b: { x: number; y: number }, color: string) {
    let path = this.routes.get(color)
    if (!path) this.routes.set(color, (path = new Path2D()))
    path.moveTo(a.x, a.y)
    path.lineTo(b.x, b.y)
  }
  private drawRoutes() {
    const {
      ctx: c,
      land: { zoom },
    } = this
    c.save()
    c.setLineDash([8 / zoom, 4 / zoom])
    c.lineDashOffset = -(this.now % 12) / zoom
    for (const [color, path] of this.routes) {
      c.strokeStyle = '#04140e9c'
      c.lineWidth = 4 / zoom
      c.stroke(path)
      c.strokeStyle = color
      c.lineWidth = 2.3 / zoom
      c.stroke(path)
    }
    c.restore()
  }
  private status(s: Sprite) {
    const { ctx: c, game: g } = this,
      { row: r, pos } = s,
      d = g.catalog[r.type]!
    const x = Math.round(pos.x + (d.width - d.height) * 15)
    if (r.combat?.repairing) {
      const repairTicks = g.motion.get(r.id)?.repairTicks ?? 0
      const y = Math.round(pos.y + (d.width + d.height - 2) * 7.5 - 31)
      if (!g.sprites.draw(c, 'status:repair', x, y, 0, repairTicks / 3)) {
        c.fillStyle = '#9bff85'
        c.fillRect(x - 8, y - 2, 16, 4)
        c.fillRect(x - 2, y - 8, 4, 16)
      }
    }
    const producer = r.own?.status?.primary && unitLane(d)
    if (producer && g.multipleFactories.has(producer) && !r.combat?.construction) {
      const y = Math.round(pos.y + (d.width + d.height) * 9)
      c.save()
      c.translate(x, y)
      c.scale(1 / this.land.zoom, 1 / this.land.zoom)
      c.font = 'bold 13px "Microsoft YaHei",sans-serif'
      c.textAlign = 'center'
      c.strokeStyle = '#12161d'
      c.lineWidth = 3
      c.fillStyle = '#ffe573'
      c.strokeText(tr('主要'), 0, 0)
      c.fillText(tr('主要'), 0, 0)
      c.restore()
    }
  }
  private insignia(s: Sprite) {
    const small = this.game.catalog[s.row.type]!.group === 'infantry',
      z = this.land.zoom
    const medal = 'status:rank' + s.row.combat!.rank
    if (
      this.game.sprites.draw(
        this.ctx,
        medal,
        s.pos.x + (small ? 5 : 10),
        s.pos.y - s.lift + (small ? 1 : 5),
      )
    )
      return
    const scale = Math.max(0.78, Math.min(1.2, z)) / z
    this.markers.rank(
      this.ctx,
      s.pos.x + (small ? 10 : 18),
      s.pos.y - s.lift - (small ? 20 : 22),
      s.row.combat!.rank,
      scale,
    )
  }
  private health(s: Sprite) {
    const { row: r, pos, air } = s,
      { ctx: c, game: g } = this
    const d = g.catalog[r.type]!,
      ratio = r.hp / r.maxHp,
      w = s.building ? Math.max(38, 12 * (d.width + d.height)) : d.group === 'infantry' ? 22 : 38
    const x = Math.round(pos.x + (s.building ? 15 * (d.width - d.height) : 0) - w / 2),
      y = Math.round(pos.y) - (s.building ? 55 : air ? s.lift + 35 : d.group === 'infantry' ? 36 : 33)
    const selected = g.selected.has(r.id)
    const h = selected ? Math.max(6, Math.ceil(4 / this.land.zoom)) : 4
    const scenery =
      !r.owner &&
      (g.tag(r.type, 'scenery') || g.tag(r.type, 'repairhut') || /^(calit|tibtre|tstlamp)/.test(r.type))
    if (!g.tag(r.type, 'wall') && !scenery) this.markers.health(c, x, y, w, h, ratio, selected)
    if (r.combat?.care) {
      const flash = g.time - (r.combat.healedAt ?? -100) < 10
      this.markers.care(c, x - 10, y + h / 2, r.combat.care, flash)
    }
    const status = r.own?.status ?? r.combat?.inspection
    if (
      this.hover?.id === r.id ||
      (selected && g.selected.size === 1) ||
      status?.cargo ||
      status?.ammo ||
      r.own?.status?.awaitingFunds ||
      r.combat?.passengers ||
      r.combat?.disabled
    )
      this.labels.push({ row: r, x, y, width: w })
  }
  private caption(r: Row, x: number, y: number, w: number) {
    const { game: g, ctx: c } = this,
      d = g.catalog[r.type]!
    if (this.hover?.id === r.id || (g.selected.has(r.id) && g.selected.size === 1)) {
      c.textAlign = 'center'
      c.font = 'bold 12px "Microsoft YaHei", sans-serif'
      c.lineWidth = 3
      c.strokeStyle = '#080b10'
      c.fillStyle = '#f4f3db'
      const disguise = r.own?.status?.disguise ?? r.combat?.inspection?.disguise
      let name = g.label(r.type)
      if (g.observer) {
        if (disguise) name += tr('  伪装为 {0}', g.label(disguise.type))
        else if (r.combat?.camouflaged) name += tr('  伪装中')
      }
      c.strokeText(name, x + w / 2, y - 6)
      c.fillText(name, x + w / 2, y - 6)
    }
    const status = r.own?.status ?? r.combat?.inspection,
      meta = r.combat!
    // Occupied and empty pips share one scale. A large passenger can
    // consume several slots even though it is a single actor.
    const capacity =
      d.occupants &&
      (g.tag(r.type, 'garrison') ||
        g.tag(r.type, 'transport') ||
        g.tag(r.type, 'open') ||
        g.tag(r.type, 'bio'))
        ? d.occupants
        : 0
    const n = capacity
      ? Math.min(capacity, status?.used ?? meta.occupiedSlots ?? meta.passengers)
      : meta.passengers ||
        (status?.cargo ? Math.ceil((status.cargo * 5) / Math.max(1, d.storage)) : 0) ||
        status?.ammo ||
        0
    for (let k = 0; k < Math.max(n, capacity); k++) {
      c.fillStyle = '#0c141a'
      c.fillRect(x + k * 5, y + 5, 5, 5)
      c.fillStyle = k >= n ? '#485965' : status?.cargo ? '#fed263' : '#9bd3ff'
      c.fillRect(x + 1 + k * 5, y + 6, 3, 3)
    }
    if (r.own?.status?.awaitingFunds || meta.disabled) {
      c.fillStyle = '#ffe488'
      c.font = 'bold 14px sans-serif'
      c.textAlign = 'left'
      c.fillText(meta.disabled ? 'ϟ' : '$', x + w + 3, y + 6)
    }
  }
  // Placement and selection share the radius, center and styles. Use only
  // published rows so a range ring can never disclose an unseen building.
  private coverage(type: string, owner: number, preview?: Point) {
    const { game: g, ctx: c, land } = this
    const d = g.catalog[type]!
    if (!building(d) || !(d.group === 'defense' || d.gapRadius || d.psychicDetectionRadius)) return
    const unit = g.rules.units[type]!
    const range = Math.max(
      d.gapRadius,
      d.psychicDetectionRadius ?? 0,
      ...[...unit.weapons, d.secondary, ...d.antiAir].map((k) => (g.rules.weapons[k]?.range ?? 0) / CELL),
    )
    if (!range) return
    const radius = 30 * Math.SQRT2 * range
    const ring = (origin: Point, focus: boolean) => {
      // Psychic detection uses the simulation's central tile even on a
      // two-by-two foundation. Other towers keep their foundation center.
      const center = d.psychicDetectionRadius
        ? land.iso({ x: origin.x + Math.floor(d.width / 2), y: origin.y + Math.floor(d.height / 2) })
        : land.iso(origin)
      if (!land.inView(center, radius + 60)) return
      c.save()
      c.lineWidth = (focus ? 2 : 1.5) / land.zoom
      if (!focus) c.setLineDash([7 / land.zoom, 4 / land.zoom])
      c.strokeStyle = focus ? '#fff379' : '#71daff'
      c.fillStyle = focus ? '#ffe7550e' : '#42d6ff08'
      c.beginPath()
      c.ellipse(
        center.x + (d.psychicDetectionRadius ? 0 : 15 * (d.width - d.height)),
        center.y + (d.psychicDetectionRadius ? 0 : 7.5 * (d.width + d.height - 2)),
        radius,
        radius / 2,
        0,
        0,
        Math.PI * 2,
      )
      c.fill()
      c.stroke()
      c.restore()
    }
    for (const r of g.view.rows)
      if (r.owner === owner && r.type === type && (preview || !g.selected.has(r.id))) ring(r, false)
    if (preview) ring(preview, true)
    else for (const r of g.choices) if (r.owner === owner && r.type === type) ring(r, true)
  }
  private preview(at: Point) {
    const { game: g, ctx: c, land } = this
    const { point, valid, d, extension, blocked } = this.site(at),
      p = land.iso(point)
    c.save()
    const unit = g.rules.units[g.build]!
    const anchored =
      valid ||
      g.view.rows.some((r) => {
        const a = g.catalog[r.type]!
        return (
          (r.owner === g.player ||
            (g.rules.map.match?.allyBase !== false &&
              allied(g.rules, g.player, r.owner) &&
              g.tag(r.type, 'yard'))) &&
          a.anchor &&
          withinBase(point, d, r, a)
        )
      })
    this.coverage(g.build, g.player, point)
    c.lineWidth = 1.55 / land.zoom
    for (let j = 0; j < d.height; j++)
      for (let i = 0; i < d.width; i++) {
        c.beginPath()
        const cell = { x: point.x + i, y: point.y + j }
        const free =
          anchored &&
          land.level(cell) === land.level(point) &&
          siteClear(g.publicMap, { width: 1, height: 1 }, unit.movement, cell, blocked, {
            has: (k) => g.sees(k),
          })
        c.fillStyle = free ? '#0eff4cbb' : '#ff172dcc'
        c.strokeStyle = free ? '#9cff95' : '#ffac8f'
        diamond(c, land.iso(cell))
        c.fill()
        c.stroke()
      }
    for (const cell of extension) {
      c.beginPath()
      diamond(c, land.iso(cell))
      c.fill()
      c.stroke()
    }
    const name = 'actor:' + g.build
    c.globalAlpha = 0.55
    const layers = g.sprites.actor(g.build)?.layerOrder ?? ['anim0']
    for (const layer of [
      ':base',
      ':shadow',
      '',
      ':back',
      ':front',
      ':charge',
      ...layers.map((id) => ':' + id),
      ':turret:0',
    ])
      g.sprites.draw(
        c,
        name + layer,
        p.x,
        p.y,
        g.player,
        layer.startsWith(':anim') ? Math.floor(g.sprites.size(name + layer) / 2) : 0,
      )
    c.globalAlpha = 1
    c.beginPath()
    diamond(c, p, d.width, d.height)
    c.strokeStyle = valid ? '#b4ff95' : '#ff8679'
    c.lineWidth = 1.5
    c.stroke()
    c.restore()
  }
}
