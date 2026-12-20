import {
  paintOwner,
  turret,
  mount,
  rocketPose,
  mobilePose,
  makeFrame,
} from '@ra2remake/view/apps/render/poses.js'
export { turret, mount, rocketPose, mobilePose, makeFrame }
import type { Client } from './client.js'
import type { Sprite } from './motion.js'
import { isWater, sparks, glow } from './particles.js'
import { direction, readyAnimation } from './motion.js'

export type ActorView = Pick<
  Client,
  'rules' | 'sprites' | 'catalog' | 'motion' | 'firing' | 'notices' | 'time' | 'tag' | 'budget'
>
export function tracks(c: CanvasRenderingContext2D, g: ActorView, s: Sprite, now: number) {
  const r = s.row
  if (s.air || !r.combat?.moving) return
  const def = g.catalog[r.type]!,
    wet = isWater(g, r)
  if (!wet && (def.group === 'infantry' || !g.sprites.actor(r.type)?.voxel)) return
  if (wet && def.group === 'infantry' && !g.sprites.actor(r.type)?.naval) return
  const since = now - (g.motion.get(r.id)?.moving ?? now)
  const interval = wet ? 6 : 5
  const offset = (r.id * 7 + now) % interval
  for (let i = 0; i < (wet ? 3 : 2); i++) {
    const age = offset + i * interval
    if (age > since + 1) return
    const back = mount(s.heading, -85 - age * (wet ? 18 : 14), wet ? 0 : (i ? -1 : 1) * 46)
    const key = wet ? 'fx:wake' : 'fx:smokey'
    c.save()
    c.globalAlpha *= wet ? 0.8 - age / 30 : 0.15 * (1 - age / 10)
    g.sprites.scaled(
      c,
      key,
      Math.round(s.pos.x + back.x),
      Math.round(s.pos.y + back.y),
      (age * g.sprites.size(key)) / (wet ? 18 : 10),
      wet ? 1 : 0.4,
      wet ? 1 : 0.33,
    )
    c.restore()
  }
}

export function castShadow(
  c: CanvasRenderingContext2D,
  g: ActorView,
  s: Sprite,
  now: number,
  mask: number,
) {
  const b = g.sprites,
    r = s.row,
    k = 'actor:' + r.type,
    { x, y } = s.pos
  if (s.building) {
    s.pose = makeFrame(g, s, now)
    if (s.pose) return b.draw(c, s.pose.key + ':shadow', x, y, 0, s.pose.frame)
    if (g.tag(r.type, 'wall')) return b.draw(c, k + ':wall-shadow' + mask, x, y)
    return (
      (r.hp * 2 <= r.maxHp && b.draw(c, k + ':damaged:shadow', x, y)) || b.draw(c, k + ':shadow', x, y)
    )
  }
  const shot = g.firing.get(r.id)
  if (shot) {
    const style = b.trace(shot.signal.weapon)
    const flight = shot.signal.due + 1 - shot.tick
    if (
      style?.path === 'jump' &&
      style.projectile &&
      b.size(style.projectile) &&
      now >= shot.tick &&
      now - shot.tick < 2 * flight
    ) {
      s.launched = true
      return true
    }
  }
  const pose = (s.pose = mobilePose(g, s, now))
  if (!s.air && b.actor(r.type)?.embeddedShadow) return true
  const offset = Math.min(18, s.lift * 0.13)
  const painted = b.draw(c, pose.key + ':shadow', x + offset, y + offset * 0.42, 0, pose.frame)
  if (s.air) {
    // SHP flight shadow strips are often entirely transparent. Keep a
    // soft contact shadow even for those, centred on the ground plane.
    const size = g.catalog[r.type]!.group === 'infantry' ? 7 : Math.min(24, 12 + s.lift * 0.08)
    b.ellipse(c, x + offset, y + offset * 0.42, size, size * 0.46, painted ? '#03071745' : '#03071772')
    return true
  }
  return painted
}

export function paintMobile(
  c: CanvasRenderingContext2D,
  g: ActorView,
  s: Sprite,
  now: number,
  x: number,
  y: number,
) {
  const b = g.sprites,
    r = s.row,
    pose = s.pose ?? mobilePose(g, s, now)
  if (s.drop !== undefined)
    b.draw(c, 'fx:parachute', x, y - 19, paintOwner(r), Math.min(38, Math.round(s.drop * 3)))
  const missile = r.combat?.missile
  const flight = missile && b.trace(missile.weapon)
  let drawn = false
  if (missile && flight?.path === 'rocket' && !flight.tilt && flight.projectile) {
    // Keep the deck's vertical pose at release, banking towards the
    // projected flight direction as the rocket clears the launcher.
    const angle = ((s.heading - 1) * Math.PI) / 4
    const t = missile.progress
    const horizontal = 4 * t * (1 - t)
    c.save()
    c.translate(x, y)
    c.rotate(Math.atan2((horizontal * Math.sin(angle)) / 2 - (1 - 2 * t), horizontal * Math.cos(angle)))
    drawn = b.draw(c, flight.projectile + ':dir4', 0, 0, paintOwner(r))
    c.restore()
  }
  if (!drawn) drawn = b.draw(c, pose.key, x, y, paintOwner(r), pose.frame)
  if ((r.combat?.warming || r.combat?.burstIndex) && g.catalog[r.type]!.group === 'naval') {
    const gun = r.combat.warming
      ? [...g.rules.units[r.type]!.weapons, g.catalog[r.type]!.secondary].find(
          (id) => g.rules.strategy?.weapons[id]?.windup,
        )
      : g.firing.get(r.id)?.signal.weapon
    const salvo = gun && g.rules.strategy?.weapons[gun]
    const rocket = gun && b.trace(gun)?.projectile
    if (salvo && salvo.windup && rocket) {
      const start =
        r.combat.releaseAt !== undefined
          ? r.combat.releaseAt - salvo.windup
          : (g.motion.get(r.id)?.trigger ?? now)
      const t = !r.combat.warming ? 1 : Math.min(1, Math.max(0, (now - start) / salvo.windup))
      for (let i = r.combat.burstIndex ?? 0; i < salvo.burst; i++) {
        const port = x + 10 * (i - (salvo.burst - 1) / 2)
        c.save()
        c.translate(port, y - 6 - 14 * t)
        c.rotate((-Math.PI / 2) * t)
        b.draw(c, rocket + ':dir4', 0, 0, paintOwner(r))
        c.restore()
        glow(c, { x: port, y: y - 7 }, 5 + 7 * t, '#ffaa4f', 0.65 * t)
      }
    }
  }
  if (r.combat?.warming && pose.key.includes(':empty:')) {
    const unit = g.rules.units[r.type]!,
      gun = unit.weapons[0]
    const trace = gun ? b.trace(gun) : undefined
    if (trace?.tilt) {
      const { initial, final, pause } = trace.tilt
      const n =
        now -
        (r.combat.releaseAt !== undefined
          ? r.combat.releaseAt - unit.windup
          : (g.motion.get(r.id)?.trigger ?? now))
      const t = Math.max(0, Math.min(1, (n - pause) / Math.max(1, unit.windup - pause)))
      const port = b.actor(r.type)?.mounts.primary
      const offset = port ? mount(s.heading, ...port) : { x: 0, y: -14 }
      b.draw(
        c,
        rocketPose(trace, s.heading, initial + (final - initial) * t),
        x + offset.x,
        y + offset.y,
        paintOwner(r),
      )
    }
  }
  turret(c, g, s, now, x, y)
  if (r.hp * 2 < r.maxHp && g.catalog[r.type]!.group !== 'infantry') {
    b.draw(c, 'fx:smokey', x - 2, y - 11, 0, (now + r.id) / 2)
    if (r.hp * 4 < r.maxHp) b.draw(c, 'fx:fire01', x + 5, y - 8, 0, now + r.id)
  }
  if (r.combat?.working && b.actor(r.type)?.voxel) {
    const count = Math.floor(b.size('fx:harvest') / 8)
    if (count)
      b.draw(
        c,
        'fx:harvest',
        x,
        y,
        0,
        (7 - (Math.round(s.heading) % 8)) * count + (Math.floor(now) % count),
      )
  }
  return drawn
}

export function paintBuilding(
  c: CanvasRenderingContext2D,
  g: ActorView,
  s: Sprite,
  now: number,
  x: number,
  y: number,
) {
  const b = g.sprites,
    r = s.row,
    meta = r.combat!,
    motion = g.motion.get(r.id)!,
    d = g.catalog[r.type]!
  const k = 'actor:' + r.type
  if (s.pose) return b.draw(c, s.pose.key, x, y, paintOwner(r), s.pose.frame)
  const damaged = r.hp * 2 <= r.maxHp
  const name = (suffix: string) =>
    damaged && b.exists(k + suffix + ':damaged') ? k + suffix + ':damaged' : k + suffix
  const shot = g.firing.get(r.id)
  const fired =
    meta.warming ||
    (shot && motion.trigger >= 0 && shot.tick === motion.trigger + g.rules.units[r.type]!.windup)
      ? now - motion.trigger
      : now - (shot?.tick ?? -1000)
  const work = now - motion.activity
  const launch = now - motion.launch
  const phase = motion.phase + (meta.disabled ? 0 : now - g.time)
  let drawn = false
  const layer = (id: string, ticks = phase, mode: 'loop' | 'once' | 'source' = 'source') => {
    const key = name(':' + id)
    const timing = b.animation(key)
    if (!timing || (timing.garrisoned && !meta.passengers)) return
    if (meta.disabled && (timing.powered || d.producers.includes('aircraft'))) return
    const frame = b.sample(key, ticks, mode)
    b.draw(c, key + ':shadow', x, y, 0, frame)
    if (b.draw(c, key, x, y, paintOwner(r), frame)) drawn = true
  }
  const length = (id: string) => b.duration(name(':' + id))
  if (g.tag(r.type, 'tankbunker')) {
    const tank = meta.exposedVehicle
    const lift = now - motion.garrison
    if (tank) layer('special2', lift)
    else if (lift < length('special4')) layer('special4', lift, 'once')
    else layer('special2', 0)
    if (tank) {
      b.draw(c, 'actor:' + tank + ':dir' + direction(s.aim), x, y - 6, paintOwner(r))
      turret(c, g, { ...s, heading: s.aim }, now, x, y - 6, tank)
      layer('special', lift)
    } else if (lift < length('special3')) layer('special3', lift, 'once')
    else layer('special', 0)
    return drawn
  }
  // Both open-door sprites are foreground cutouts. The scene paints the
  // corresponding interior behind the departing vehicle.
  drawn = b.draw(c, name(s.roof ? ':roofopen' : s.open ? ':open' : ''), x, y, paintOwner(r))
  if (b.size(k + ':charge')) {
    if (d.special === 'strike' && launch < b.duration('fx:launch'))
      b.draw(c, 'fx:launch', x + (d.width - d.height) * 15, y, 0, b.sample('fx:launch', launch))
    const full = readyAnimation(g.rules, r)
    const ready = now - motion.charge
    if (!meta.disabled && launch < length('launch')) layer('launch', launch, 'once')
    else if (full && !meta.disabled && ready < length('arming')) layer('arming', ready, 'once')
    else if (full && !meta.disabled) layer('ready', ready - length('arming'))
    else layer('charge', phase)
  }
  const dock = d.producers.includes('naval')
  const active = motion.active && !meta.disabled
  const repair = g.tag(r.type, 'depot') || (d.marine && !!length('special2'))
  const layers = b.actor(r.type)?.layerOrder ?? []
  for (const label of layers) {
    if (dock && !active) {
      layer(label, 0, 'once')
      continue
    }
    if (repair && active && label === 'anim0') continue
    if (g.tag(r.type, 'yard') && label === 'anim1') layer(label, 0, 'once')
    else layer(label, phase + (r.id % 23))
  }
  if (g.tag(r.type, 'yard')) {
    const complete = g.notices.findLast(
      (v) =>
        v.signal.type === 'battle:notice' &&
        v.signal.owner === r.owner &&
        v.signal.kind === 'production:placed' &&
        now - v.tick >= (g.catalog[v.signal.unit]?.buildup ?? 0),
    )
    if (complete && complete.signal.type === 'battle:notice') {
      const age = now - complete.tick - (g.catalog[complete.signal.unit]?.buildup ?? 0)
      if (age < length('anim5')) layer('anim5', age, 'once')
    }
  } else if (active) layer('anim5', work, 'loop')
  if (!meta.disabled) {
    if (repair) {
      if (active) {
        if (work < length('special')) layer('special', work, 'once')
        else layer('special2', work - length('special'), 'loop')
      } else if (!dock && work < length('special3')) layer('special3', work, 'once')
    } else if (g.tag(r.type, 'refinery') || g.tag(r.type, 'grinder')) {
      const event = g.notices.findLast(
        (e) =>
          e.signal.type === 'battle:notice' &&
          (e.signal.kind === 'harvest:delivered' || e.signal.kind === 'building:entered') &&
          e.signal.owner === r.owner &&
          e.signal.x >= r.x - 1 &&
          e.signal.x <= r.x + d.width &&
          e.signal.y >= r.y - 1 &&
          e.signal.y <= r.y + d.height,
      )
      if (event && now - event.tick < length('special')) layer('special', now - event.tick, 'once')
    } else if (fired < length('special')) layer('special', fired, 'once')
    else if (active && length('special')) layer('special', work, 'loop')
  }
  turret(c, g, s, now, x, y)
  if (damaged) {
    const offsets = b.actor(r.type)?.fireOffsets
    const spots = offsets?.length ? offsets : [{ x: -9, y: -6 }]
    const count = Math.max(1, Math.ceil(spots.length * (1 - r.hp / r.maxHp)))
    for (let i = 0; i < count; i++) {
      const spot = spots[i]!,
        t = now + r.id + 13 * i
      b.draw(c, i % 2 ? 'fx:fire02' : 'fx:fire01', x + spot.x, y + spot.y, 0, t * 0.65)
      b.draw(c, 'fx:smokey', x + spot.x, y + spot.y - 22, 0, t * 0.5)
    }
  }
  return drawn
}

// State overlays are attached to the observed actor, not the tile on which
// a shell arrived. They survive movement and vanish as soon as visibility
// is lost, the effect is cleared or the unit leaves the field.
export function paintActor(c: CanvasRenderingContext2D, g: ActorView, s: Sprite, now: number, wall = 0) {
  if (s.launched) return true
  const { row: r, pos } = s,
    b = g.sprites,
    m = r.combat!,
    key = 'actor:' + r.type
  const x = Math.round(pos.x),
    y = Math.round(pos.y) - Math.round(s.lift)
  const since = now - (g.motion.get(r.id)?.attached ?? 0)
  const struggle =
    m.attached === 'grapple'
      ? 1.7 * Math.sin(since * 0.5)
      : m.attached === 'infestation' && since % 30 < 6
        ? 1.3 * Math.sin(since * 4)
        : 0
  let visible = false
  const paint = () => {
    if (s.building && g.tag(r.type, 'wall')) {
      visible =
        b.draw(c, key + (r.hp * 2 <= r.maxHp ? ':ruin' : ':wall') + wall, x, y, paintOwner(r)) ||
        b.draw(c, key, x, y, paintOwner(r))
    } else if (s.building) visible = paintBuilding(c, g, s, now, x, y)
    else visible = paintMobile(c, g, s, now, x + struggle, y)
  }
  if (m.shield) b.tintActor(m.forceShield ? 'force' : 'iron', paint)
  else if (m.erasing || m.phasing) {
    c.save()
    c.globalAlpha *= 0.63 + 0.25 * Math.cos(now * 0.38)
    b.tintActor('erasing', paint)
    c.restore()
    b.draw(c, 'fx:sparkle', x, y - 7, 0, b.sample('fx:sparkle', now, 'loop'))
  } else if (m.berserk) b.tintActor('berserk', paint)
  else if (m.diving) {
    c.save()
    c.globalAlpha *= 0.56
    paint()
    c.restore()
    b.ellipse(c, x, y - 5, 22, 9, '#1f96b766')
  } else paint()
  if (m.moving && !m.disabled && isWater(g, r) && !s.air)
    b.draw(c, 'fx:ripple', x, y, 0, b.sample('fx:ripple', now, 'loop'))
  if (m.draining) b.draw(c, 'fx:drain', x, y - 14, 0, b.sample('fx:drain', now, 'loop'))
  if (m.lifted || m.attached === 'infestation') b.flush()
  if (m.lifted) glow(c, { x, y: pos.y }, 14, '#d057ff', 0.32 + 0.12 * Math.sin(now * 0.4))
  if (m.attached === 'grapple') {
    const k = 'fx:sqdg_' + ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'][(m.facing + 1) % 8]
    // SQDG contains one grab and two rocking strips. Each strip stores
    // 8 directions of 10 frames, with the unit palette.
    const phase = Math.max(0, Math.floor(since / 30))
    const strip = phase === 0 ? 0 : 1 + ((phase - 1) % 2)
    const frame = strip * 80 + m.facing * 10 + Math.floor((since % 30) / 3)
    if (b.size('fx:grapple') >= 240) b.draw(c, 'fx:grapple', x, y - 15, 0, frame)
    else b.draw(c, k, x, y, 0, b.sample(k, since, 'loop'))
    b.draw(c, 'fx:wake', x, y, 0, b.sample('fx:wake', since, 'loop'))
  } else if (m.attached === 'infestation') {
    const t = since % 30
    sparks(c, { x: x + struggle, y: y - 12 }, t, r.id, 9)
    b.draw(c, 'fx:smokey', x + Math.cos(since * 0.08) * 5, y - 13, 0, since * 0.75)
  }

  if (m.controlled)
    b.draw(
      c,
      'fx:acquired',
      x,
      y - (s.building ? 64 : 36),
      paintOwner(r),
      b.sample('fx:acquired', now, 'loop'),
    )
  return visible
}
