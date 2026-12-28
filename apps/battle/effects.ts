import { specialLightTicks } from '@ra2remake/engine/modules/tactics/api.js'
import { nuclearLight } from './effect-history.js'
import type { Land } from './land.js'
import type { Point, Signal } from '@ra2remake/engine/modules/tactics/api.js'
import { gunfire } from './gunfire.js'
import { casualty } from './casualties.js'
import { contact, fx, glow, isWater } from './particles.js'
import type { EffectView } from './particles.js'
import { interpolate, subcell, heightPixels } from './motion.js'

type Context = CanvasRenderingContext2D
type Notice = Extract<Signal, { type: 'battle:notice' }>
type Camera = Pick<Land, 'iso' | 'inView'>

// Global lighting ignores visibility and lies above the shroud, below the HUD.
export function paintSky(
  c: Context,
  g: Pick<EffectView, 'notices'> & Partial<Pick<EffectView, 'rules'>>,
  now: number,
  storm: boolean,
  dominatorUntil?: number,
) {
  const span = specialLightTicks(g.rules?.strategy?.controlDelay)
  const strength = (age: number, duration: number) =>
    0.42 * Math.max(0, Math.min(1, (age + 1) / 8, (duration - age) / 48))
  let white = 0,
    red = dominatorUntil ? strength(now + span - dominatorUntil - 1, span) : 0
  for (const { signal, tick } of g.notices) {
    if (signal.type !== 'battle:notice' || tick > now) continue
    const age = now - tick
    if (
      signal.unit === 'strike' &&
      (signal.kind === 'ability:launched' || signal.kind === 'ability:impact')
    ) {
      // The launch predicts the impact. The impact itself covers late
      // observers without restarting the flash or stacking two washes.
      const offset = signal.kind === 'ability:launched' ? age - signal.amount : age
      const { lead, tail, ramp } = nuclearLight
      if (offset >= -lead && offset < tail)
        white = Math.max(white, 0.82 * Math.min(1, (offset + lead + 1) / ramp, (tail - offset) / ramp))
    }
    if (signal.kind === 'ability:launched' && signal.unit === 'control')
      red = Math.max(red, strength(age, specialLightTicks(signal.amount)))
  }
  if (!storm && !red && !white) return
  c.save()
  c.resetTransform()
  const wash = (color: string, strength: number) => {
    c.globalAlpha = strength
    c.fillStyle = color
    c.fillRect(0, 0, c.canvas.width, c.canvas.height)
  }
  if (storm) wash('#071123', 0.39)
  if (red) wash('#df081a', red)
  if (white) wash('#fff9df', white)
  c.restore()
}

function projectedBlast(land: Camera, x: number, y: number) {
  const ix = Math.round(x / 256),
    iy = Math.round(y / 256)
  const p = land.iso({ x: ix, y: iy }),
    u = x / 256 - ix,
    v = y / 256 - iy
  return { x: p.x + 30 * (u - v), y: p.y + 15 * (u + v) }
}

function offsetPosition(land: Camera, p: Point, offset?: { to: Point; travel: number }) {
  if (!offset) return p
  const to = land.iso(offset.to),
    t = offset.travel / 1000
  return { x: p.x + (to.x - p.x) * t, y: p.y + (to.y - p.y) * t }
}

function notice(c: Context, g: EffectView, f: Notice, p: Point, n: number, tick: number) {
  const b = g.sprites
  const show = (name: string, age = n, x = 0, y = -5) =>
    fx(c, g, { x: p.x + x, y: p.y + y }, name, age, f.owner)
  if (f.kind === 'water:bubble' && f.bubble) {
    show(
      'bbblelrg',
      n,
      ((f.bubble.x - f.x * 256 - f.bubble.y + f.y * 256) * 30) / 256,
      ((f.bubble.x - f.x * 256 + f.bubble.y - f.y * 256) * 15) / 256,
    )
    return
  }
  if (f.kind === 'water:trail' && f.trail && n <= f.amount) {
    const dx = f.trail.x - f.x,
      dy = f.trail.y - f.y,
      t = 1 - n / f.amount
    c.save()
    c.beginPath()
    c.moveTo(p.x + 30 * (dx - dy) * t, p.y + 15 * (dx + dy) * t)
    c.lineTo(p.x + 30 * (dx - dy) * Math.min(1, t + 0.08), p.y + 15 * (dx + dy) * Math.min(1, t + 0.08))
    c.strokeStyle = '#c3f5ff'
    c.lineWidth = 2
    c.stroke()
    c.restore()
    return
  }
  if (f.kind === 'ability:takeoff') {
    const age = n - 10
    if (age >= 0 && age < 54) {
      const lift = age * age * 0.62
      c.save()
      c.beginPath()
      c.rect(p.x - 55, p.y - 2200, 110, 2185)
      c.clip()
      b.draw(c, 'shot:nkmslup', p.x, p.y + 124 - lift)
      if (lift >= 140) show('v3trail', age % 9, 0, 145 - lift)
      c.restore()
    }
    return
  }
  if (f.kind === 'ability:activated' && f.unit === 'teleport') {
    show('teleport')
    if (n < 15) glow(c, p, 78, '#69ebff', 0.65 * (1 - n / 15))
    return
  }
  if (f.kind === 'ability:origin') {
    show('chronoOut')
    return
  }
  if (f.kind === 'ability:launched' && f.unit === 'mutate' && n <= f.amount) {
    const radius = (210 * (n + 1)) / (1 + f.amount)
    c.save()
    c.strokeStyle = '#b8ff80'
    c.globalAlpha = 0.72
    c.lineWidth = 3
    c.beginPath()
    c.ellipse(p.x, p.y, radius, radius * 0.5, 0, 0, Math.PI * 2)
    c.stroke()
    c.restore()
    glow(c, p, radius * 0.6, '#83ff5f', 0.38)
  }
  if (f.kind === 'ability:mutation') {
    const pos = subcell(p, f.amount)
    fx(c, g, pos, 'mutate', n, f.owner)
    return
  }
  if (f.kind === 'unit:packing') {
    const key = 'actor:' + f.unit + ':make'
    if (n < f.amount) {
      const frame = Math.max(0, b.size(key) - 1 - Math.floor((n * b.size(key)) / f.amount))
      b.draw(c, key + ':shadow', p.x, p.y, 0, frame)
      b.draw(c, key, p.x, p.y, f.owner, frame)
    }
    return
  }
  if (f.kind === 'building:sold') {
    if (g.rules.strategy?.products[f.unit]?.sellDelay) return
    const key = 'actor:' + f.unit + ':make'
    if (n < b.duration(key)) {
      const frame = b.size(key) - 1 - b.sample(key, n)
      b.draw(c, key + ':shadow', p.x, p.y, 0, frame)
      b.draw(c, key, p.x, p.y, f.owner, frame)
    }
    return
  }
  if (f.kind === 'unit:teleport') show('warpIn', n * 3)
  if (f.kind === 'unit:warpout') show('warpOut', n * 6)
  if (f.kind === 'crate:collected') {
    const reward = f.amount > 0 ? 'money' : f.unit
    const key = 'crate-' + (powerupArt[reward] ?? reward)
    show(b.size('fx:' + key) ? key : 'spark', n * 0.65, 0, -n * 0.65)
  }
  if (f.kind === 'bridge:collapsed') {
    const side = (f.x + f.y) % 2 ? 1 : -1
    show(side === 1 ? 'twlt050' : 'twlt070', n)
    show('twlt036', n - 5, side * 14, -12)
    show('smokey', n * 0.65 - 5, -side * 8, -n * 0.56)
    show('h2o_exp1', n - 12, side * 6, 15)
    if (n < 27) {
      c.save()
      for (let i = 0; i < 6; i++) {
        const t = n - i * 0.9
        if (t < 0 || t > 21) continue
        c.fillStyle = i % 2 ? '#62594a' : '#373632'
        c.save()
        c.translate(p.x + Math.sin(i * 3.8 + f.y) * t * 1.45, p.y - 4 - t * (2 + i * 0.4) + t * t * 0.24)
        c.rotate(t * (i % 2 ? -0.35 : 0.28))
        c.fillRect(-4, -2, 8, 4)
        c.restore()
      }
      c.restore()
    }
    return
  }
  if (f.kind === 'bridge:repaired') show('spark', n * 0.5)
  const variant =
    (Math.imul(f.x, 1061) + Math.imul(f.y, 79) + (f.kind === 'ability:cloud' ? f.amount : 0) + tick) % 3
  const choose = (key: string) => (variant > 0 && b.size('fx:' + key + variant) ? key + variant : key)
  if (f.kind === 'ability:cloud') {
    const cloud = choose('stormCloud')
    // The midpoint of each cloud coincides with the actual strike.
    // Top of the bolt lies half a WCLBOLT sheet above the tile.
    const frames = b.size('fx:' + cloud)
    const stage = Math.floor((n * (Math.floor(frames / 2) + 1)) / Math.max(1, f.amount))
    if (stage < frames) b.draw(c, 'fx:' + cloud, p.x, p.y - 185, 0, stage)
  } else if (f.kind === 'ability:impact') {
    switch (f.unit) {
      case 'strike':
        show('nukeanim')
        if (n < 12) glow(c, p, 210, '#ffbe61', 1 - n / 12)
        break
      case 'storm':
        if (f.amount) {
          show(choose('stormBolt'))
          show('storm')
          if (n < 4) glow(c, p, 96, '#98bbff', 1 - n / 4)
          break
        }
        show('stormCloud', n + 22, 0, -173)
        for (const [offset, x, y] of [
          [0, 0, 0],
          [5, -44, 20],
          [10, 36, 13],
          [17, -16, -20],
          [24, 33, -17],
        ] as const) {
          show('stormBolt', n - offset, x, y)
          show('storm', n - offset, x, y)
          if (n >= offset && n < offset + 4)
            glow(c, { x: p.x + x, y: p.y + y }, 80, '#98bbff', 1 - (n - offset) / 4)
        }
        break
      case 'control':
        show('control', n, 0, 0)
        break
      case 'shield':
        show('shield', n, 0, 0)
        if (n < 14) show('ironfx', n)
        break
      case 'force':
        show(f.unit)
        break
      case 'mutate':
        if (n < 12) glow(c, p, 110, '#a4ff74', 0.65 * (1 - n / 12))
        break
      case 'scan':
        show('sparkle')
        break
    }
  } else if (f.kind === 'ability:launched') {
    switch (f.unit) {
      case 'storm':
        if (f.amount <= 45 && n >= 23 && n < 45) show('stormCloud', n - 23, 0, -173)
        break
      case 'control':
        // The first animation continues high above the impact. The second
        // starts on the ground at DominatorFireAtPercentage.
        show('controlCloud', n, 0, -heightPixels(750))
        break
      case 'strike': {
        const age = n - f.amount + nuclearLight.lead
        if (age >= -48 && age < 0) {
          const y = p.y + age * 15
          b.draw(c, 'shot:nkmsldn', p.x, y)
          show('v3trail', n % 9, 0, y - p.y - 155)
        } else if (age >= 0 && n < f.amount) {
          const span = b.duration('fx:nukeball')
          if (span) show('nukeball', (age * span) / nuclearLight.lead, 0, 0)
          else glow(c, p, 20 + age, '#ffe879', 0.9)
        }
        break
      }
      case 'airdrop':
        if (n < (f.amount || 80)) show('target', n % 10)
        if (n < f.amount * 2) {
          const h = f.heading ?? 1,
            angle = ((h - 2) * Math.PI) / 4,
            dx = Math.round(Math.cos(angle)),
            dy = Math.round(Math.sin(angle))
          const vx = 30 * (dx - dy),
            vy = 15 * (dx + dy),
            t =
              ((n - f.amount) * 2.25 * (g.rules.strategy?.airdropSpeedPercent ?? 100)) /
              (100 * Math.hypot(vx, vy))
          b.draw(c, 'shot:pdplane:dir' + 4 * h, p.x + t * vx, p.y - 125 + t * vy, f.owner, n)
        }
        break
    }
  }
}

// The seeker turns as its target crosses the original line of fire.
// Draw only the current visible segment. Extrapolating the nominal
// flight duration would leave a second rocket after an interception.
function paintSeekers(c: Context, g: EffectView, land: Camera, now: number) {
  const rounds = g.view?.info.seekers
  if (!rounds) return
  const fraction = Math.max(0, Math.min(1, now - g.time))
  for (const round of rounds) {
    const { x, y, z, vx, vy, vz, owner, age } = round
    const at = (past: number) => {
      const t = 1 - fraction + past
      const p = projectedBlast(land, x - vx * t, y - vy * t)
      return { x: p.x, y: p.y - heightPixels(Math.max(0, z - vz * t)) }
    }
    const here = at(0)
    if (!land.inView(here, 180)) continue
    const style = g.sprites.trace(round.weapon)
    const rear = at(1)
    const dx = here.x - rear.x,
      dy = here.y - rear.y
    if (style?.smoke && !style.torpedo) {
      const life = Math.min(age - 1, 7)
      for (let i = life; i > 0; i--) {
        const p = at(i)
        p.y -= i * 0.8
        fx(c, g, p, style.smoke, (i + fraction) * 1.5)
      }
    }
    if (style?.trail) {
      c.save()
      c.lineWidth = 1.6
      c.strokeStyle = style.trail
      for (let i = 0; i < Math.min(4, age - 1); i++) {
        const p = at(i),
          q = at(i + 1)
        c.globalAlpha = 0.8 - i * 0.19
        c.beginPath()
        c.moveTo(p.x, p.y)
        c.lineTo(q.x, q.y)
        c.stroke()
      }
      c.restore()
    }
    const name = style?.projectile
    if (name) {
      const count = g.sprites.size(name)
      const rad = Math.atan2(-dx, -dy)
      if (
        count &&
        g.sprites.draw(
          c,
          name,
          here.x,
          here.y,
          owner,
          (Math.round((rad * count) / (2 * Math.PI)) + count) % count,
        )
      )
        continue
      if (!count) {
        c.save()
        c.translate(here.x, here.y)
        c.rotate(Math.atan2(dy, dx))
        const drawn = g.sprites.draw(c, name + ':dir4', 0, 0, owner)
        c.restore()
        if (drawn) continue
      }
    }
    glow(c, here, 4, '#ffe0a1', 0.8)
  }
}

// The original Powerups table and the public reward names differ.
const powerupArt: Record<string, string> = {
  shield: 'invulnerability',
  storm: 'ionstorm',
  ore: 'tiberium',
  reinforce: 'pod',
  shroud: 'darkness',
  strike: 'icbm',
}

export function paintEffects(c: Context, g: EffectView, land: Camera, now = g.time) {
  paintSeekers(c, g, land, now)
  const b = g.sprites
  for (const { tick, signal: f } of g.notices) {
    const n = now - tick
    if (n < 0 || f.x < 0 || f.y < 0) continue
    if (
      n >= 80 &&
      !(
        f.type === 'unit:destroyed' &&
        n < (f.subject?.sinkTicks ?? (f.subject?.debrisSeed !== undefined ? 150 : 0))
      ) &&
      !(f.type === 'battle:notice' && (f.kind === 'ability:cloud' || f.kind === 'ability:launched')) &&
      f.type !== 'battle:trace'
    )
      continue
    const p = land.iso(f)
    if (f.type === 'battle:trace') {
      const length = Math.max(1, f.due + 1 - tick)
      if (
        n >
          Math.max(
            23,
            length * 2,
            f.supportBeam ? (g.rules.strategy?.prismDuration ?? 0) : (b.trace(f.weapon)?.duration ?? 0),
          ) &&
        !f.planes &&
        !b.trace(f.weapon)?.targetFlash
      )
        continue
      const trace = b.trace(f.weapon)
      const target = f.target && trace?.homing && trace.path !== 'sonic' && g.row?.(f.target)
      const aim = target
        ? interpolate(land, target, undefined, false, 1)
        : land.iso({ x: f.aimX, y: f.aimY })
      if (!land.inView(p, 320) && !land.inView(aim, 320)) continue
      const start = offsetPosition(land, p, f.origin?.offset)
      const end =
        f.dropX !== undefined && f.dropY !== undefined
          ? projectedBlast(land, f.dropX, f.dropY)
          : target
            ? aim
            : offsetPosition(land, aim, f.destination?.offset)
      gunfire(
        c,
        g,
        contact(g, start, f.origin),
        f.dropHeight === undefined
          ? contact(g, end, f.destination, !!target, target ? target.combat?.altitude : undefined)
          : end,
        f,
        n,
        length,
        tick,
      )
      continue
    }
    if (!land.inView(p, 320) && !(f.type === 'battle:notice' && f.unit === 'airdrop')) continue
    if (f.type === 'unit:destroyed' || f.type === 'unit:damaged')
      casualty(c, g, f, p, n, f.subject?.crash ? land.iso(f.subject.crash) : undefined)
    else if (f.type === 'weapon:impact') {
      const style = f.weapon ? b.trace(f.weapon) : undefined
      if (style?.magnetic || style?.noImpact) continue
      const water = !f.air && (f.blastZ ?? 0) <= 0 && isWater(g, f)
      const id =
        water && style?.splash ? style.splash : (style?.impact ?? (water ? 'h2o_exp3' : 'twlt026'))
      const hit =
        f.blastX !== undefined && f.blastY !== undefined
          ? projectedBlast(land, f.blastX, f.blastY)
          : contact(g, offsetPosition(land, p, f.subject?.offset), f.subject)
      if (f.blastZ !== undefined) hit.y -= heightPixels(f.blastZ)
      else
        hit.y -=
          f.air && !f.subject
            ? 60
            : style?.beam === 'light' || f.weapon?.startsWith('gun:debris-')
              ? 0
              : 5
      fx(c, g, hit, id, n)
      if (n < 4 && style?.bright && style.beam !== 'light') glow(c, hit, 32, '#ff9742', 1 - n / 4)
    } else if (f.type === 'control:acquired') fx(c, g, { x: p.x, y: p.y - 42 }, 'acquired', n)
    else if (f.type === 'battle:notice') notice(c, g, f, p, n, tick)
  }
}
