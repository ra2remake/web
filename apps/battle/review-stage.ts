import type { Client } from './client.js'
import type { ActorView } from './actors.js'
import { magneticBeam, magneticRay } from './gunfire.js'
import { castShadow, paintActor, tracks, factoryInterior } from './actors.js'
import { paintEffects, paintSky } from './effects.js'
import { updateMotion, heightPixels } from './motion.js'
import { bindTrajectory } from './projectile.js'
import { previewSpecial } from './review-special.js'
import { cruisingHeight, previewAttack, previewCrash, previewPass } from './review-shot.js'
import type { Sprite } from './motion.js'
import { building, descentTicks, parachuteHeight } from '@ra2remake/engine/modules/tactics/api.js'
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
  private target(
    ctx: CanvasRenderingContext2D,
    t: number,
    at: Point,
    pos: Point,
    type: string,
    owner: number,
    state: Partial<NonNullable<Row['combat']>> = {},
    altitude = 0,
    drop?: number,
  ) {
    const view = this.view,
      card = view.catalog[type],
      def = view.rules.units[type]
    if (!card || !def) return
    const hp = def.hp
    const row: Row = {
      id: 2,
      owner,
      type,
      ...at,
      hp,
      maxHp: hp,
      combat: {
        facing: 5,
        parked: false,
        rank: 0,
        subcell: 0,
        moving: null,
        working: false,
        travel: 0,
        deployed: false,
        passengers: 0,
        shield: false,
        disabled: false,
        ...state,
      },
    }
    const base = {
      x: pos.x - (card.width - card.height) * 15,
      y: pos.y - (card.width + card.height - 2) * 7.5,
    }
    const sample: Sprite = {
      row,
      pos: base,
      air: altitude > 0,
      lift: heightPixels(altitude),
      heading: state.facing ?? 5,
      aim: state.facing ?? 5,
      building: building(card),
      open: false,
    }
    const timing = view.rules.strategy?.timing,
      duration = descentTicks(timing)
    if (drop !== undefined && drop < duration) {
      sample.drop = drop
      sample.air = true
      sample.lift = heightPixels(parachuteHeight(timing, duration - drop))
    }
    const motion = updateMotion({ ...view, row: () => undefined }, row, undefined, undefined)
    motion.phase = 0
    if (state.attached) motion.attached = 0
    view.motion.set(row.id, motion)
    if (sample.building) view.sprites.draw(ctx, 'actor:' + type + ':base', base.x, base.y, owner)
    castShadow(ctx, view, sample, t, 0)
    paintActor(ctx, view, sample, t)
  }
  private last?: { type: string; weapon: string; prone: boolean; plan: ReturnType<typeof previewAttack> }
  private attack(type: string, weapon: string, prone = false) {
    if (this.last?.type !== type || this.last.weapon !== weapon || this.last.prone !== prone)
      this.last = { type, weapon, prone, plan: previewAttack(this.g, type, weapon, prone) }
    return this.last.plan
  }
  private buildTime(type: string, pack = false) {
    const d = this.g.catalog[type]!
    const mine = d.worker && this.g.rules.strategy?.timing?.slaveMiner
    if (mine) return mine.transformDelay
    const frames =
      d.buildup || Math.max(10, Math.round(this.g.sprites.duration('actor:' + type + ':make')))
    return pack ? Math.min(frames, 24) : frames
  }
  span(p: PreviewPose) {
    const target = this.g.catalog[p.type]!.deploy
    if (p.action === 'deploy' && target) return 24 + this.buildTime(target)
    const { deployment, jumpjet } = this.g.catalog[p.type]!
    if (p.action === 'deploy' && deployment && jumpjet)
      return Math.ceil(jumpjet.height / jumpjet.climb) + deployment.frames * deployment.hold + 18
    if (p.action === 'pack' && target) return this.buildTime(p.type, true) + 18
    if (p.action === 'make') return this.buildTime(p.type) + 10
    if (p.action === 'special') return previewSpecial(this.g, p.type, p.owner).span
    if ((p.action === 'attack' || p.action === 'fireprone') && p.weapon)
      return this.attack(p.type, p.weapon, p.action === 'fireprone').span
    if (p.action === 'blackout') return 160
    if (p.action === 'ready')
      return Math.max(110, this.g.sprites.duration('actor:' + p.type + ':arming') + 55)
    if (p.action === 'work' || p.action === 'idle' || p.action === 'damage') {
      const prefix = 'actor:' + p.type + ':'
      const list =
        p.action === 'work' ? ['anim5', 'special'] : (this.g.sprites.actor(p.type)?.layerOrder ?? [])
      return Math.min(480, Math.max(110, ...list.map((k) => this.g.sprites.duration(prefix + k) + 15)))
    }
    if (p.action === 'occupy') return 140
    if (p.action === 'bunker') return 156
    if (p.action === 'crawl') return 74
    if (p.action === 'panic') return 140
    if (p.action === 'death')
      return Math.max(70, (previewCrash(this.g, p.type, p.heading)?.duration ?? 0) + 40)
    return p.action === 'walk' ? 48 : 110
  }
  draw(p: PreviewPose, t: number, footprint?: string): boolean {
    const { canvas, g, view } = this
    const change = g.catalog[p.type]!.deploy
    if (change && g.catalog[change]) {
      if (p.action === 'deploy' && t >= 8) return this.draw({ ...p, type: change, action: 'make' }, t - 8)
      if (p.action === 'pack' && t >= this.buildTime(p.type, true))
        return this.draw({ ...p, type: change, action: 'idle' }, t - this.buildTime(p.type, true), p.type)
    }
    const { type, action, weapon, owner } = p,
      card = g.catalog[type]!,
      unit = g.rules.units[type]!
    const isBuilding = building(card),
      flying = unit.movement === 'air'
    // Keep the plinth and camera fixed while one actor replaces another.
    const subject = footprint ?? (action === 'deploy' && change && g.catalog[change] ? change : type)
    const pad = g.catalog[subject]!
    const attack = (action === 'attack' || action === 'fireprone') && !!weapon
    const panic = action === 'panic' || (action === 'damage' && card.fraidyCat && !card.fearless)
    const cover =
      action === 'crawl' ||
      action === 'fireprone' ||
      (action === 'damage' && !panic && card.crawls && !card.fearless)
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
    const specialPlan = action === 'special' ? previewSpecial(g, type, owner) : undefined
    const attackPlan = attack ? this.attack(type, weapon, action === 'fireprone') : undefined
    const altitude = flying ? cruisingHeight(g, type) : undefined
    const cruise =
      altitude === undefined ? (flying ? (g.sprites.actor(type)?.lift ?? 55) : 0) : heightPixels(altitude)
    const crash = action === 'death' && flying ? previewCrash(g, type, p.heading) : undefined
    const travel = crash ? speed({ x: crash.x - 9, y: crash.y - 9 }) : { x: 0, y: 0 }
    const reach = Math.max(cruise, attackPlan?.lift ?? 0)
    const airbornePreview = !!specialPlan?.plane
    const radius = Math.min(3, Math.max(1, Math.floor((pad.width + pad.height) / 4)))
    const bounds = building(pad) && !special && !attack ? g.sprites.actor(subject)?.bounds : undefined
    const originX = (pad.width - pad.height) * 15,
      originY = 16 - (pad.width + pad.height - 2) * 7.5
    const top = bounds ? Math.min(-128, originY + bounds.top - 12) : 0
    const bottom = bounds
      ? Math.max(108, originY + bounds.bottom + 12, 16 + (2 * radius + 1) * 15 + 6)
      : 0
    const limit = bounds
      ? Math.max(30 * (2 * radius + 1) + 5, originX - bounds.left + 12, bounds.right - originX + 12)
      : 0
    const zoom =
      Math.min(
        size.width /
          (attack
            ? Math.max(425, (attackPlan?.gap ?? 0) * 60 + 165)
            : special
              ? 600
              : Math.max(limit * 2, 300, Math.abs(travel.x) + 170)),
        size.height /
          Math.max(
            airbornePreview ? 420 : special ? 395 : building(pad) ? Math.max(245, bottom - top) : 198,
            reach + 140 + Math.abs(travel.y),
          ),
      ) *
      p.zoom *
      scale
    ctx.imageSmoothingEnabled = false
    ctx.setTransform(
      zoom,
      0,
      0,
      zoom,
      w / 2,
      bounds
        ? h / 2 - (zoom * (top + bottom)) / 2
        : h * (airbornePreview ? 0.75 : special && !attackPlan?.planes.length ? 0.7 : 0.54),
    )
    const pose = attack ? 1 : p.heading
    const wet = card.marine && unit.movement !== 'air'
    const terrain = wet ? 'w' : 'g'
    view.rules.map.tiles[9] = terrain.repeat(16)
    if (specialPlan) view.rules.map.tiles[specialPlan.aim.y] = 'g'.repeat(16)
    if (attackPlan?.gap) view.rules.map.tiles[attackPlan.aim.y] = (attackPlan.wet ? 'w' : 'g').repeat(16)
    const landing = action === 'deploy' && unit.tags.includes('deploy-to-land')
    const approach = card.jumpjet ? Math.ceil(card.jumpjet.height / card.jumpjet.climb) : 6
    const mounted = !!(attackPlan?.deployed && card.deployment)
    const lift =
      p.status === 'lifted'
        ? 40 + Math.sin(t * 0.4) * 3
        : flying
          ? cruise * (mounted ? 0 : landing ? Math.max(0, 1 - t / approach) : 1)
          : 0
    const baseX = specialPlan ? -30 * specialPlan.gap : attackPlan ? -30 * attackPlan.gap : -travel.x / 2,
      baseY = (Math.max(lift, attackPlan?.lift ?? 0) - travel.y) / 2 + (building(pad) ? 16 : 6)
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
        parked: mounted || (landing && t >= approach),
        ...(landing &&
        card.deployment &&
        t >= approach &&
        t < approach + card.deployment.frames * card.deployment.hold
          ? { deploymentFrame: Math.floor((t - approach) / card.deployment.hold) }
          : {}),
        rank: 0,
        subcell: 0,
        moving:
          action === 'walk' || action === 'carry' || (action === 'crawl' && t >= 7) || (panic && t >= 1)
            ? { x: 10, y: 8 }
            : null,
        working: action === 'work' || action === 'unload',
        ...(action === 'carry'
          ? { harvest: 'carry' }
          : action === 'unload'
            ? { harvest: 'unload' }
            : action === 'work' && g.tag(type, 'miner')
              ? { harvest: 'load' }
              : {}),
        travel: 0,
        deployed: (action === 'deploy' && (!landing || t >= approach)) || !!attackPlan?.deployed,
        shield: false,
        passengers: 0,
        disabled: false,
      },
    }
    const meta = r.combat!
    if (action === 'occupy' && t >= 26 && t < 108) meta.passengers = 1
    if (action === 'bunker' && g.tag(type, 'tankbunker')) {
      meta.passengers = 1
      meta.exposedVehicle = g.catalog.ytnk ? 'ytnk' : 'htnk'
      meta.bunker = {
        from: { x: r.x - 1, y: r.y },
        door: { x: r.x, y: r.y },
        start: 0,
        entered: 11,
        aligned: 49,
        linked: 86,
        heading: 2,
      }
    }
    if (cover && t >= 1) {
      if (t < 51) meta.proneAt = 1
      else meta.riseAt = 51
    }
    if (panic && t >= 1 && t < 101) meta.panic = true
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
      ...(altitude === undefined ? {} : { altitude }),
      ...(crash ? { crash } : {}),
    }
    const slot: Sprite = {
      row: r,
      pos: point,
      air: flying && lift > 0,
      lift,
      heading: pose,
      aim: pose,
      building: isBuilding,
      open: action === 'work' && !!card.exit && g.sprites.exists('actor:' + type + ':open'),
    }
    view.firing.clear()
    view.notices.length = 0
    if (action === 'make' || action === 'pack')
      meta.construction = {
        start: 0,
        end: this.buildTime(type, action === 'pack'),
        ...(action === 'pack' ? { reverse: true } : {}),
      }
    const context = { ...view, row: () => undefined }
    const m = updateMotion(context, r, undefined, undefined)
    m.body = m.aim = pose
    m.stopped = -133
    m.phase = 0
    m.active = meta.working
    if (action === 'occupy') m.garrison = t >= 108 ? 108 : 26
    if (action === 'blackout') {
      meta.disabled = t >= 36 && t < 108
      m.powerLost = meta.disabled
      m.phase = t < 36 ? 0 : t < 108 ? 36 : -72
    }
    if (action === 'work' && card.extraPower && g.tag(type, 'bio') && t >= 30) {
      meta.passengers = 1
      m.garrison = 30
    }
    if (action === 'make' && t >= this.buildTime(type)) {
      m.layerStart = this.buildTime(type)
      m.phase = -m.layerStart
    }
    if (action === 'deploy' || (attackPlan?.deployed && card.deployFireDelay)) m.stance = 0
    if (m.active) m.activity = 0
    if (panic || action === 'crawl') m.moving = panic ? 1 : 7
    if (action === 'damage') m.hit = 0
    if (action === 'ready') m.charge = 0
    if (action === 'special') m.launch = 0
    view.motion.set(actor, m)
    this.pad(ctx, { x: baseX, y: baseY }, radius, wet)
    if (Math.abs(travel.x) > 70 || Math.abs(travel.y) > 40)
      this.pad(ctx, { x: baseX + travel.x, y: baseY + travel.y }, 1, false)
    if (attackPlan) {
      const {
        aim,
        gap,
        wet: water,
        target,
        altitude,
        centered,
        team,
        payload,
        rounds,
        release,
        span,
      } = attackPlan
      const arm = g.rules.strategy!.weapons[weapon]!
      if (card.fixedWing && arm.guidance) {
        const pass = previewPass(g, type, t - release, g.rules.weapons[weapon]!.rof)
        slot.pos = { x: point.x + pass.x, y: point.y + pass.y }
        slot.aim = slot.heading = pass.heading
        if (pass.bank) meta.bank = pass.bank
      }
      const destination: WitnessedUnit = {
        id: 2,
        owner: attackPlan.friendly ? owner : owner === 2 ? 1 : 2,
        unit: target,
        subcell: 0,
        facing: 5,
        airborne: altitude > 0,
        altitude,
      }
      if (attackPlan.preparation) meta.railEmpty = true
      else meta.warming = t >= attackPlan.trigger && t < release
      m.trigger = attackPlan.trigger
      for (const [i, round] of rounds.entries()) {
        const { tick, impact, second } = round
        const trace = {
          type: 'battle:trace' as const,
          weapon,
          origin,
          actor,
          x: r.x,
          y: r.y,
          aimX: aim.x,
          aimY: aim.y,
          ...(!centered ? { destination } : {}),
          ...attackPlan.trace,
          secondBarrel: second,
          due: (attackPlan.magnetic ? span : impact) - 1,
        }
        if (round.samples) bindTrajectory(trace, round.samples)
        const shot = { tick: tick - attackPlan.preparation, signal: trace }
        if (t >= shot.tick) view.firing.set(actor, shot)
        if (!card.radialFireSegments && i && t >= rounds[i - 1]!.tick && t < tick) meta.burstIndex = i
        if (attackPlan.magnetic) continue
        view.notices.push(shot)
        if (
          attackPlan.friendly ||
          arm.effect === 'drain' ||
          arm.effect === 'psi-building' ||
          g.rules.weapons[weapon]!.mode === 'control'
        )
          continue
        if (attackPlan.planes.length) continue
        this.fragments(aim.x, aim.y, weapon, impact, owner, 1)
        for (let plane = 0; plane < (team?.planes ?? 1); plane++)
          for (let j = 0; j < (payload?.burst ?? 1); j++)
            view.notices.push({
              tick: impact + plane * (team?.spacing ?? 0) + j * (payload?.delay ?? 0),
              signal: {
                type: 'weapon:impact',
                weapon: team?.weapon ?? weapon,
                ...aim,
                ...attackPlan.blast,
                ...(altitude ? { air: true, subject: destination } : {}),
              },
            })
      }
      if (!centered && g.rules.units[target]) {
        const pos = { x: -baseX, y: baseY }
        if (gap) this.pad(ctx, pos, 1, water)
        const hit = t >= rounds[0]!.impact
        const controlled =
          hit && (arm.effect === 'psi-building' || g.rules.weapons[weapon]!.mode === 'control')
        const phase = t - release
        const flight =
          attackPlan.pull[Math.max(0, Math.min(attackPlan.pull.length - 1, Math.floor(phase)))]
        if (flight) {
          const rel = speed({ x: flight.x - aim.x, y: flight.y - aim.y })
          pos.x += rel.x
          pos.y += rel.y
        }
        const z = flight?.z ?? altitude
        let overlay: (() => void) | undefined
        if (phase >= 0 && attackPlan.magnetic && (!flight || flight.linked)) {
          const ports = g.sprites.actor(type)?.mounts
          const port = ports?.[weapon] ?? ports?.primary
          const ray = magneticRay(
            point,
            { x: pos.x, y: pos.y - heightPixels(z) },
            1,
            1,
            port,
            g.sprites.actor(type)?.turret?.offset ?? 0,
            attackPlan.magnetic,
          )
          overlay = magneticBeam(
            ctx,
            ray.start,
            ray.end,
            t,
            attackPlan.magnetic,
            g.sprites.trace(weapon)?.color,
            phase + 1,
            ray.cross,
            z,
          )
        }
        this.target(
          ctx,
          t,
          aim,
          pos,
          target,
          controlled ? owner : destination.owner,
          {
            ...(flight && z ? { lifted: true, altitude: z } : {}),
            controlled,
            draining: hit && arm.effect === 'drain',
            ...(hit && arm.effect === 'squid'
              ? { attached: 'grapple' }
              : hit && arm.effect === 'infest'
                ? { attached: 'infestation' }
                : {}),
          },
          z,
        )
        overlay?.()
      }
    }
    if (action === 'work' && isBuilding && g.tag(type, 'yard')) {
      view.notices.push({
        tick: -(card.buildup ?? 0),
        signal: {
          type: 'battle:notice',
          kind: 'production:placed',
          owner,
          unit: type,
          x: r.x,
          y: r.y,
          amount: 1,
        },
      })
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
      factoryInterior(ctx, view, slot)
      castShadow(ctx, view, slot, t, 0)
      visible = paintActor(ctx, view, slot, t)
    }
    if (attackPlan?.planes.length && attackPlan.team) {
      for (const [index, plane] of attackPlan.planes.entries()) {
        const { aircraft, at, fire, missiles, altitude, hold } = plane
        const { aim, team } = attackPlan
        const pass = previewPass(g, aircraft, t - fire, hold)
        const pos = speed({ x: at.x - 9, y: at.y - 9 })
        this.target(
          ctx,
          t,
          at,
          { x: baseX + pos.x + pass.x, y: baseY + pos.y + pass.y },
          aircraft,
          owner,
          { facing: pass.heading, bank: pass.bank },
          altitude,
        )
        const origin: WitnessedUnit = {
          id: 3 + index,
          owner,
          unit: aircraft,
          facing: 1,
          subcell: 0,
          airborne: true,
          altitude,
        }
        for (const { travel, second } of missiles) {
          view.notices.push(
            {
              tick: fire,
              signal: {
                type: 'battle:trace',
                weapon: team.weapon,
                origin,
                actor: origin.id,
                ...at,
                aimX: aim.x,
                aimY: aim.y,
                due: fire + travel - 1,
                secondBarrel: second,
                destination: {
                  id: 2,
                  unit: attackPlan.target,
                  owner: owner === 1 ? 2 : 1,
                  facing: 5,
                  airborne: false,
                  subcell: 0,
                },
              },
            },
            { tick: fire + travel, signal: { type: 'weapon:impact', weapon: team.weapon, ...aim } },
          )
        }
      }
    }
    if (specialPlan) {
      const { notices, aim, impact, ability, target, allied } = specialPlan
      const age = t - impact
      view.notices.push(...notices)
      const pos = { x: -baseX, y: baseY }
      this.pad(ctx, pos, 2, false)
      const team = allied || (ability === 'control' && age >= 0) ? owner : owner === 2 ? 1 : 2
      const before = ability === 'teleport' && age < 0
      const targetPos = before ? { x: pos.x - 60, y: pos.y } : pos
      const transformed = ability === 'mutate' && age >= g.sprites.duration('fx:mutate')
      const { plane, count } = specialPlan
      if (plane) {
        const speed = ((view.rules.units[plane]?.speed ?? 3800) * Math.SQRT2 * 30) / 25600
        const first = pos.x - (count ? Math.floor(count / 2) * 5 * speed : 0)
        for (let i = 0; i < count && age >= 5 * i; i++) {
          this.target(
            ctx,
            t,
            aim,
            { x: first + i * 5 * speed, y: pos.y + (i % 2 ? 9 : -9) },
            target,
            team,
            {},
            0,
            age - i * 5,
          )
        }
        this.target(
          ctx,
          t,
          aim,
          { x: first + age * speed, y: pos.y },
          plane,
          owner,
          { facing: 1 },
          view.rules.strategy?.timing?.flightLevel ?? 1500,
        )
      }
      if (ability === 'strike' && age >= 0) {
        view.notices.push({
          tick: impact,
          signal: {
            type: 'unit:destroyed',
            ...aim,
            subject: { id: 2, owner: team, unit: target, subcell: 0, facing: 5, airborne: false },
            weapon: card.payload,
          },
        })
      } else if (ability !== 'airdrop' && !(ability === 'mutate' && age >= 0 && !transformed)) {
        this.target(ctx, t, aim, targetPos, transformed ? 'brute' : target, transformed ? owner : team, {
          shield: age >= 0 && (ability === 'force' || ability === 'shield'),
          forceShield: age >= 0 && ability === 'force',
          erasing: before,
          controlled: age >= 0 && ability === 'control',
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
    if (specialPlan) paintSky(ctx, view, t, specialPlan.ability === 'storm')
    return visible
  }
}
