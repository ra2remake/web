import type { Client } from './client.js'
import type { ActorView } from './actors.js'
import { castShadow, paintActor, tracks } from './actors.js'
import { paintEffects } from './effects.js'
import { updateMotion } from './motion.js'
import type { Sprite } from './motion.js'
import { building, CELL, flightTicks } from '@ra2remake/engine/modules/tactics/api.js'
import type { Point, Row, WitnessedUnit } from '@ra2remake/engine/modules/tactics/api.js'
import { diamond } from './land.js'

export interface PreviewPose {
  type: string
  action: string
  weapon: string
  heading: number
  zoom: number
  owner: number
  status?: string
}
const actor = 1
const speed = (p: Point) => ({ x: (p.x - p.y) * 30, y: (p.x + p.y) * 15 })

// This is a separate, synthetic observation. A preview never submits orders,
// advances a game tick, or writes to a real seat's memory or sound queue.
export class ReviewStage {
  private readonly view: ActorView
  private readonly tile: string
  private readonly ocean: string
  constructor(
    private readonly g: Client,
    readonly canvas: HTMLCanvasElement,
  ) {
    this.view = {
      catalog: g.catalog,
      budget: g.budget,
      rules: { ...g.rules, map: { ...g.rules.map, tiles: [] } },
      sprites: g.sprites,
      tag: g.tag.bind(g),
      notices: [],
      firing: new Map(),
      motion: new Map(),
      time: 0,
    }
    const parts = g.data.landscape.surface
    let tile = 'tile:0:0'
    const waters = new Map<string, number>()
    for (let n = 0; n < parts.length; n += 5) {
      const id = 'tile:' + parts[n + 3] + ':' + parts[n + 4]
      const terrain = g.rules.map.tiles[parts[n + 1]!]?.[parts[n]!]
      if (terrain === 'w' && g.ground.exists(id)) waters.set(id, (waters.get(id) ?? 0) + 1)
      if (terrain === 'g' && g.ground.exists(id) && (!g.ground.exists(tile) || parts[n + 3] === 0)) {
        tile = id
      }
    }
    this.ocean = [...waters].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
    this.tile = tile
  }
  private pad(ctx: CanvasRenderingContext2D, center: Point, n: number, wet: boolean) {
    const { x, y } = center
    for (let a = -n; a <= n; a++)
      for (let b = -n; b <= n; b++) {
        const p = { x: x + 30 * (a - b), y: y + 15 * (a + b) }
        ctx.beginPath()
        diamond(ctx, p)
        if (
          !this.g.ground.draw(ctx, wet ? this.ocean : this.tile, p.x, p.y, 0, Math.abs(a * 37 + b * 13))
        ) {
          ctx.fillStyle = wet ? '#1d5971' : '#284441'
          ctx.fill()
        }
        ctx.strokeStyle = '#071c274d'
        ctx.lineWidth = 0.5
        ctx.stroke()
      }
  }
  // Fixed illustrative directions keep the demo repeatable. Combat picks
  // actual recipients by range, hull, alliances and the available budget.
  private fragments(x: number, y: number, id: string, tick: number, owner: number, depth: number) {
    const split = this.g.rules.strategy!.weapons[id]?.shrapnel
    if (!split || depth > 2) return
    const rays =
      depth === 1
        ? [
            [-2, -2],
            [1, 2],
            [1, -1],
          ]
        : [
            [-1, -1],
            [1, 0],
          ]
    for (const [dx, dy] of rays.slice(0, split.count)) {
      const aimX = x + dx!,
        aimY = y + dy!,
        weapon = split.weapon
      this.view.notices.push(
        {
          tick,
          signal: { type: 'battle:trace', weapon, x, y, aimX, aimY, due: tick - 1, fragmentOwner: owner },
        },
        { tick, signal: { type: 'weapon:impact', weapon, x: aimX, y: aimY } },
      )
      this.fragments(aimX, aimY, weapon, tick, owner, depth + 1)
    }
  }
  span(p: PreviewPose) {
    const b = this.g.sprites
    if (p.action === 'make') return Math.max(20, Math.round(b.duration('actor:' + p.type + ':make')) + 10)
    if (p.action === 'special') return this.g.catalog[p.type]!.special === 'storm' ? 144 : 120
    if (p.action === 'attack') {
      const gun = this.g.rules.weapons[p.weapon],
        meta = this.g.rules.strategy!.weapons[p.weapon]
      const flight = gun ? flightTicks(18 * CELL * CELL, gun.speed, meta?.flight) : 0
      return Math.max(
        58,
        (meta?.windup ?? this.g.rules.units[p.type]!.windup) + Math.max(48, flight + 30),
        (this.g.catalog[p.type]?.strikeTeam?.arrival ?? 0) + 38,
      )
    }
    return p.action === 'walk' ? 48 : p.action === 'death' ? 70 : 110
  }
  draw(p: PreviewPose, t: number) {
    const { canvas, g, view } = this
    const { type, action, weapon, owner } = p,
      card = g.catalog[type]!,
      unit = g.rules.units[type]!
    const isBuilding = building(card),
      flying = unit.movement === 'air'
    const attack = action === 'attack' && !!weapon
    const size = canvas.getBoundingClientRect(),
      scale = Math.min(2, window.devicePixelRatio || 1)
    const w = Math.max(1, Math.round(size.width * scale)),
      h = Math.max(1, Math.round(size.height * scale))
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    const ctx = canvas.getContext('2d')!
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, w, h)
    const special =
      action === 'special' || (attack && g.rules.strategy!.weapons[weapon]?.effect === 'airstrike')
    const zoom =
      Math.min(
        size.width / (attack ? 425 : special ? 450 : 300),
        size.height / (special ? 355 : isBuilding ? 245 : 198),
      ) *
      p.zoom *
      scale
    ctx.imageSmoothingEnabled = false
    ctx.setTransform(zoom, 0, 0, zoom, w / 2, h * (special ? 0.7 : 0.54))
    const pose = attack ? 1 : p.heading
    const wet = card.marine && unit.movement !== 'air'
    const terrain = wet ? 'w' : 'g'
    view.rules.map.tiles[9] = terrain.repeat(16)
    view.rules.map.tiles[6] = 'g'.repeat(16)
    const landing = action === 'deploy' && unit.tags.includes('deploy-to-land')
    const lift =
      p.status === 'lifted'
        ? 40 + Math.sin(t * 0.4) * 3
        : flying
          ? (g.sprites.actor(type)?.lift ?? 55) * (landing ? Math.max(0, 1 - t / 6) : 1)
          : 0
    const baseX = attack ? -90 : 0,
      baseY = lift / 2 + (isBuilding ? 16 : 6)
    const point = {
      x: baseX - (card.width - card.height) * 15,
      y: baseY - (card.width + card.height - 2) * 7.5,
    }
    const r: Row = {
      type,
      owner,
      id: actor,
      x: 9,
      y: 9,
      maxHp: unit.hp,
      hp: action === 'damage' ? Math.max(1, Math.floor(unit.hp * 0.22)) : unit.hp,
      combat: {
        facing: Math.round(pose) % 8,
        parked: landing,
        rank: 0,
        subcell: 0,
        moving: action === 'walk' ? { x: 10, y: 8 } : null,
        working: action === 'work',
        travel: 0,
        deployed: action === 'deploy',
        shield: false,
        passengers: 0,
        disabled: false,
      },
    }
    const meta = r.combat!
    switch (p.status) {
      case 'shield':
      case 'force':
        meta.shield = true
        meta.forceShield = p.status === 'force'
        break
      case 'grapple':
      case 'infestation':
        meta.attached = p.status
        break
      case 'berserk':
      case 'erasing':
      case 'controlled':
      case 'draining':
      case 'lifted':
        meta[p.status] = true
        break
    }
    if (isBuilding) {
      const sample = g.view.rows.find((row) => row.own?.status)?.own
      if (sample?.status)
        r.own = { ...sample, status: { ...sample.status, charge: action === 'ready' ? card.charge : 0 } }
    }
    const origin: WitnessedUnit = {
      id: actor,
      owner,
      unit: type,
      facing: r.combat!.facing,
      subcell: 0,
      airborne: flying,
    }
    const slot: Sprite = {
      row: r,
      pos: point,
      air: flying && lift > 0,
      lift,
      heading: pose,
      aim: pose,
      building: isBuilding,
      open: action === 'work',
    }
    view.firing.clear()
    view.notices.length = 0
    if (action === 'make')
      r.combat!.construction = { start: 0, end: g.sprites.duration('actor:' + type + ':make') }
    const m = updateMotion(g, r, undefined, undefined)
    m.body = m.aim = pose
    m.stopped = -133
    m.phase = 0
    m.active = action === 'work'
    if (action === 'deploy') m.stance = 0
    if (action === 'work') m.activity = 0
    if (action === 'damage') m.hit = 0
    if (action === 'ready') m.charge = 0
    if (action === 'special') m.launch = 0
    view.motion.set(actor, m)
    this.pad(
      ctx,
      { x: baseX, y: baseY },
      Math.min(3, Math.max(1, Math.floor((card.width + card.height) / 4))),
      wet,
    )
    if (attack) {
      this.pad(ctx, { x: 90, y: baseY }, 1, false)
      const gun = g.rules.weapons[weapon]!
      const meta = g.rules.strategy!.weapons[weapon]!
      const team = meta.effect === 'airstrike' ? card.strikeTeam : undefined
      const duration = team ? team.arrival : flightTicks(18 * CELL * CELL, gun.speed, meta.flight)
      const release = meta.windup ?? unit.windup
      const trace = {
        type: 'battle:trace' as const,
        weapon,
        ...(team ? { planes: team.planes } : {}),
        origin,
        actor,
        x: r.x,
        y: r.y,
        aimX: r.x + 3,
        aimY: r.y - 3,
        due: g.sprites.trace(weapon)?.magnetic ? this.span(p) - 1 : release + duration - 1,
      }
      const shot = { tick: release, signal: trace }
      r.combat!.warming = t < release
      m.trigger = 0
      if (t >= release) view.firing.set(actor, shot)
      view.notices.push(shot)
      if (meta.windup && meta.burst > 1) {
        for (let i = 1; i < meta.burst; i++) {
          const offset = i * meta.delay
          if (t >= release + offset - meta.delay && t < release + offset) r.combat!.burstIndex = i
          view.notices.push(
            { tick: release + offset, signal: { ...trace, due: trace.due + offset } },
            {
              tick: release + offset + duration,
              signal: { type: 'weapon:impact', weapon, x: trace.aimX, y: trace.aimY },
            },
          )
        }
      }
      if (meta.effect !== 'drone-repair') {
        this.fragments(trace.aimX, trace.aimY, weapon, release + duration, owner, 1)
        const payload = team && g.rules.strategy!.weapons[team.weapon]
        for (let i = 0; i < (team?.planes ?? 1); i++)
          for (let j = 0; j < (payload?.burst ?? 1); j++)
            view.notices.push({
              tick: release + duration + i * (team?.spacing ?? 0) + j * (payload?.delay ?? 0),
              signal: {
                type: 'weapon:impact',
                weapon: team?.weapon ?? weapon,
                x: trace.aimX,
                y: trace.aimY,
              },
            })
      }
      if (!g.sprites.draw(ctx, 'actor:mtnk:dir20', 90, baseY, 2, t)) {
        ctx.beginPath()
        ctx.strokeStyle = '#ffdb7a'
        ctx.arc(90, baseY - 6, 12, 0, 2 * Math.PI)
        ctx.stroke()
      } else g.sprites.draw(ctx, 'actor:mtnk:turret:dir20', 90, baseY, 2)
    }
    if (action === 'work' && isBuilding && (g.tag(type, 'refinery') || g.tag(type, 'grinder')))
      view.notices.push({
        tick: 0,
        signal: {
          type: 'battle:notice',
          kind: g.tag(type, 'refinery') ? 'harvest:delivered' : 'building:entered',
          owner,
          unit: type,
          amount: 1,
          x: r.x,
          y: r.y,
        },
      })
    if (action === 'damage')
      view.notices.push({
        tick: 0,
        signal: { type: 'unit:damaged', x: r.x, y: r.y, subject: origin, weapon },
      })
    let visible = false
    if (action === 'death')
      view.notices.push({
        tick: 0,
        signal: { type: 'unit:destroyed', x: r.x, y: r.y, subject: origin, weapon },
      })
    else {
      const key = 'actor:' + type
      if (isBuilding) g.sprites.draw(ctx, key + ':base', point.x, point.y, owner)
      else tracks(ctx, view, slot, t)
      castShadow(ctx, view, slot, t, 0)
      visible = paintActor(ctx, view, slot, t)
    }
    if (action === 'special') {
      const effect = {
        x: r.x,
        y: r.y,
        type: 'battle:notice' as const,
        owner,
        unit: card.special,
        amount: 0,
      }
      if (card.special === 'storm') {
        view.notices.push({ tick: 0, signal: { ...effect, kind: 'ability:cloud', amount: 72 } })
        view.notices.push({ tick: 72, signal: { ...effect, kind: 'ability:impact', amount: 1 } })
      } else {
        view.notices.push({ tick: 0, signal: { ...effect, kind: 'ability:launched' } })
        view.notices.push({
          tick: card.special === 'strike' ? 60 : card.special === 'control' ? 45 : 10,
          signal: { ...effect, kind: 'ability:impact' },
        })
      }
    }
    const camera = {
      iso: (where: Point) => {
        const rel = speed({ x: where.x - r.x, y: where.y - r.y })
        const at = action === 'death' || action === 'damage' ? point : { x: baseX, y: baseY }
        return { x: rel.x + at.x, y: rel.y + at.y }
      },
      inView: () => true,
    }
    paintEffects(ctx, view, camera, t)
    return visible
  }
}
