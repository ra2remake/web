import {
  CELL,
  startPull,
  advancePull,
  flightTicks,
  radialDirection,
  guidedLaunch,
  guidedFlight,
  planeFall,
  rocketPath,
  shellFlight,
  shellTrajectory,
  sonicArrival,
  turretMuzzle,
  verticalBomb,
  wreckDuration,
  type WitnessedUnit,
} from '@ra2remake/engine/modules/tactics/api.js'
import type { Client } from './client.js'
import { heightPixels } from './motion.js'

type Library = Pick<Client, 'catalog' | 'rules' | 'sprites'>
export function cruisingHeight(g: Library, type: string) {
  const d = g.catalog[type]!
  return (
    d.jumpjet?.height ??
    (d.fixedWing ? (d.flightLevel ?? g.rules.strategy?.timing?.flightLevel) : undefined)
  )
}

export function previewCrash(g: Library, type: string, facing: number): WitnessedUnit['crash'] {
  const d = g.catalog[type]!,
    height = cruisingHeight(g, type)
  if (!height) return
  if (d.jumpjet?.crashable) return { x: 9, y: 9, height, duration: wreckDuration(d.jumpjet, height) }
  if (!d.fixedWing) return
  const { duration, x, y } = planeFall(
    height,
    { x: 0, y: 0 },
    Math.floor(g.rules.units[type]!.speed / 100),
    Math.trunc((facing * 32767) / 4),
  )
  return { x: 9 + x / 256, y: 9 + y / 256, height, duration }
}

// Start at the release point, fly through the shot for one ROF, then
// bank away at the aircraft's own ROT. The gallery has no airfield.
export function previewPass(
  g: Pick<Library, 'catalog' | 'rules'>,
  type: string,
  elapsed: number,
  hold: number,
) {
  const stride = Math.floor(g.rules.units[type]!.speed / 100)
  const rate = ((g.catalog[type]!.flightTurnRate ?? 2) * Math.PI) / 128
  const turn = Math.min(Math.PI, Math.max(0, elapsed - hold) * rate)
  const back = Math.max(0, elapsed - hold - Math.PI / rate)
  const radius = stride / rate
  const forward = stride * (Math.min(elapsed, hold) - back) + radius * Math.sin(turn)
  const bank = turn > 0 && turn < Math.PI ? (g.catalog[type]!.rollAngle ?? 0) : 0
  return {
    bank,
    x: (forward * 30 * Math.SQRT2) / 256,
    y: (radius * (1 - Math.cos(turn)) * 15 * Math.SQRT2) / 256,
    heading: 1 + (turn * 4) / Math.PI,
  }
}

// Use stationary targets and the nominal burst delay. This keeps a scrubbed
// preview repeatable, including when it is playing over a live match.
export function previewAttack(g: Library, type: string, weapon: string, prone = false) {
  const card = g.catalog[type]!,
    cfg = g.rules.strategy!,
    unit = g.rules.units[type]!
  const gun = g.rules.weapons[weapon]!,
    meta = cfg.weapons[weapon]!,
    style = g.sprites.trace(weapon)
  const deployed =
    weapon === card.alternate && unit.tags.includes('deployable') && card.group === 'infantry'
  // Let Down finish and hold the stance briefly before firing.
  const trigger = prone ? 12 : 0
  const release = prone
    ? trigger + ((weapon === card.secondary ? card.secondaryProneWindup : card.proneWindup) ?? 0)
    : deployed && card.deployFireDelay !== undefined
      ? card.deployFireDelay
      : (meta.windup ?? unit.windup)
  const team = meta.effect === 'airstrike' ? card.strikeTeam : undefined
  const air = meta.air && !meta.ground
  const wet = !!(
    style?.torpedo ||
    style?.path === 'sonic' ||
    meta.effect === 'depth-charge' ||
    meta.effect === 'squid'
  )
  const centered = !!meta.centered || style?.path === 'pulse' || style?.path === 'radiation'
  const friendly = !!meta.electricAssault || meta.effect === 'drone-repair'
  const target = meta.electricAssault
    ? 'tesla'
    : style?.magnetic === 'shake' ||
        meta.effect === 'drain' ||
        meta.effect === 'psi-building' ||
        meta.effect === 'airstrike'
      ? 'gapowr'
      : air
        ? 'jumpjet'
        : wet
          ? 'lcrf'
          : meta.effect === 'bite'
            ? 'e1'
            : 'mtnk'
  const altitude = air ? (cruisingHeight(g, target) ?? 500) : 0
  // Keep the staged target outside the weapon's real minimum. A
  // Dreadnought cannot bend back onto a target four cells away.
  const gap =
    meta.vertical || centered
      ? 0
      : Math.max(
          meta.missile ? Math.ceil(meta.minimum / (Math.SQRT2 * CELL)) : 1,
          Math.min(3, Math.floor(gun.range / (Math.SQRT2 * CELL))),
        )
  const p = { x: 9, y: 9 },
    aim = { x: 9 + gap, y: 9 - gap },
    distance = Math.SQRT2 * gap * CELL
  const timing = cfg.timing
  const height = cruisingHeight(g, type) ?? 0
  const bomb = meta.vertical
    ? verticalBomb({ x: p.x * 256, y: p.y * 256, z: height }, aim, 1, card.muzzle, meta.vertical)
    : undefined
  let shell: ReturnType<typeof shellTrajectory> | undefined
  if (meta.arcing && gun.speed && timing && !meta.flight) {
    if (card.turretAnimX !== undefined && card.muzzle) {
      const m = turretMuzzle(gap * 256, -gap * 256, card)
      shell = shellFlight(
        gap * 256 - m.x,
        -gap * 256 - m.y,
        card.muzzle.height - altitude,
        timing.gravity,
      )
    } else shell = shellTrajectory(distance, card.muzzle, timing.gravity, altitude)
  }
  const preparation =
    meta.missile && meta.flight?.course?.initialPitch !== undefined ? (meta.windup ?? 0) : 0
  let peak = 0
  const fan = air && meta.guidance ? card.radialFireSegments : undefined
  // One complete sweep in the gallery. The live unit still scans and
  // reloads between individual launches.
  const rounds = Array.from({ length: fan ? Math.min(fan, 16) : meta.burst }, (_, i) => {
    const second = !fan && i % 2 === 1
    const delay = fan ? Math.max(gun.rof, timing?.guardRate ?? 0) + 1 : meta.delay
    const tick = release + (card.fixedWing && meta.guidance ? 0 : i * delay)
    const path =
      meta.flight?.course && meta.missile
        ? rocketPath(meta.flight, gun.speed, gap, -gap, 32, second, altitude)
        : undefined
    if (path?.length) for (const point of path) peak = Math.max(peak, point.z)
    const start = {
      ...guidedLaunch(p, 32, weapon === card.secondary ? undefined : card.muzzle, second),
      ...(card.fixedWing ? { z: height } : {}),
    }
    const samples = [start]
    const guided =
      meta.guidance && timing
        ? guidedFlight(
            start,
            aim,
            32,
            altitude,
            gun.speed,
            meta.guidance,
            undefined,
            air
              ? {
                  air: true,
                  start: tick,
                  id: i,
                  variation: cfg.missileRotVariation ?? 25,
                  samples,
                  ...(fan ? { radial: radialDirection(32, fan, i) } : {}),
                }
              : undefined,
          )
        : undefined
    if (air) for (const q of samples) peak = Math.max(peak, q.z)
    const duration =
      team?.arrival ??
      bomb?.ticks ??
      guided?.ticks ??
      shell?.ticks ??
      path?.length ??
      meta.diskCharge ??
      (meta.ambient ? sonicArrival(p, aim) : flightTicks(distance ** 2, gun.speed, meta.flight))
    return { tick, impact: tick + duration, second, ...(samples.length > 1 ? { samples } : {}) }
  })
  const payload = team && cfg.weapons[team.weapon]
  const last = rounds[rounds.length - 1]!
  // The gallery keeps just the local part of the approach. Each jet
  // releases both pylons at the same instant and the two weapons
  // trace their own trajectories to the painted building.
  const planes = []
  if (team?.aircraft && payload?.guidance) {
    const jet = team.aircraft,
      model = g.catalog[jet]!,
      missile = g.rules.weapons[team.weapon]!
    const altitude = cruisingHeight(g, jet) ?? 0
    peak = Math.max(peak, altitude)
    const reach = Math.max(1, Math.min(2.5, missile.range / (CELL * Math.SQRT2)))
    for (let i = 0; i < team.planes; i++) {
      const offset = (i - (team.planes - 1) / 2) * 0.875
      const at = { x: aim.x - reach + offset, y: aim.y + reach + offset }
      const missiles = []
      for (let j = 0; j < payload.burst; j++) {
        const second = j % 2 === 1
        const origin = guidedLaunch(at, 32, model.muzzle, second)
        origin.z += altitude
        const travel = guidedFlight(origin, aim, 32, 0, missile.speed, payload.guidance).ticks
        missiles.push({ travel, second })
      }
      const fire = Math.max(0, last.impact - missiles[0]!.travel) + i * team.spacing
      planes.push({ aircraft: jet, at, altitude, fire, missiles, hold: missile.rof })
    }
  }
  const end = planes.length
    ? Math.max(...planes.flatMap((p) => p.missiles.map((m) => m.travel + p.fire)))
    : last.impact +
      (team ? (team.planes - 1) * team.spacing : 0) +
      (payload ? (payload.burst - 1) * payload.delay : 0)
  const reload = g.sprites.actor(type)?.turret?.chargeFrames ? gun.rof : 0
  const pull: { x: number; y: number; z: number; linked: boolean }[] = []
  if (style?.magnetic === 'tractor' && timing?.magnetic) {
    const jet = timing.magnetic,
      c = startPull(aim, { x: p.x + 1, y: p.y - 1 }, jet)
    // Cache a complete flight. The viewer can then scrub in either
    // direction without retaining state or touching a live match.
    for (let age = 0; age < 600; age++) {
      if (age >= 3) advancePull(c, jet, age, 0, 16, 16)
      pull.push({ x: c.x / 256, y: c.y / 256, z: c.height, linked: c.released === undefined })
      if (c.fall && !c.height) break
    }
  }
  const span = Math.max(58, last.tick + Math.max(48, reload + 6), end + 35, release + pull.length + 16)
  const lift = Math.max(
    ...pull.map((v) => heightPixels(v.z)),
    heightPixels(peak),
    heightPixels(altitude),
    heightPixels((meta.flight?.altitude ?? 0) / 100),
    heightPixels(shell?.arcHeight ?? 0),
  )
  return {
    target,
    friendly,
    deployed,
    trigger,
    altitude,
    wet,
    centered,
    gap,
    aim,
    team,
    payload,
    planes,
    release,
    preparation,
    rounds,
    lift,
    span,
    pull,
    trace: {
      ...(team ? { planes: team.planes } : {}),
      ...(bomb
        ? { dropX: bomb.blast.x, dropY: bomb.blast.y, dropHeight: height + (card.muzzle?.height ?? 0) }
        : {}),
      ...(shell ? { arcHeight: shell.arcHeight } : {}),
    },
    blast: bomb ? { blastX: bomb.blast.x, blastY: bomb.blast.y, blastZ: 0 } : undefined,
    magnetic: style?.magnetic,
  }
}
