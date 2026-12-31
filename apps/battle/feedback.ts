import { isEngine } from './motion.js'
import { isWater } from './particles.js'
import { deathEffect, crashDelay } from './casualties.js'
import { allied, building } from '@ra2remake/engine/modules/tactics/api.js'
import type { Point, Row, Signal } from '@ra2remake/engine/modules/tactics/api.js'
import type { Client } from './client.js'
import type { ActorStyle } from '@ra2remake/view/apps/bridge.js'

export type Response =
  | 'select'
  | 'move'
  | 'attack'
  | 'secondary'
  | 'enter'
  | 'capture'
  | 'special'
  | 'deploy'
  | 'harvest'
  | 'return'
const fallback: Record<Response, string[]> = {
  select: ['select'],
  move: ['move'],
  attack: ['attack', 'move'],
  secondary: ['secondaryweaponattack', 'attack', 'move'],
  enter: ['enter', 'specialattack', 'move'],
  capture: ['capture', 'enter', 'specialattack', 'move'],
  special: ['specialattack', 'attack', 'move'],
  deploy: ['deploy', 'specialattack', 'move'],
  harvest: ['harvest', 'move'],
  return: ['enter', 'move'],
}
export function response(
  style: ActorStyle | undefined,
  action: Response,
  disabled = false,
  enslaved = false,
) {
  const sounds = style?.sounds
  if (!sounds) return
  if (action === 'select') {
    if (disabled && sounds.voiceselectdeactivated) return sounds.voiceselectdeactivated
    if (enslaved && sounds.voiceselectenslaved) return sounds.voiceselectenslaved
  }
  for (const key of fallback[action]) if (sounds['voice' + key]) return sounds['voice' + key]
  return undefined
}

// Resolve just one speaker for a group order. Prefer the unit the player
// actually clicked. No query is made for any other player's orders.
export function reply(game: Client, action: Response, units = game.owned, target?: Row) {
  if (game.auto || !units.length) return
  for (const r of units) {
    if (!r.own) continue
    let intent = action
    if (target && action === 'attack') {
      const d = game.catalog[r.type]!,
        victim = game.catalog[target.type]!,
        type = game.rules.units[target.type]!
      if (d.demolition && building(victim)) intent = 'special'
      else if (
        (r.combat?.deployed && d.alternate) ||
        (d.secondary &&
          (building(victim) ||
            (type.movement === 'air' && !target.combat?.parked) ||
            (d.marine && !victim.marine)))
      )
        intent = 'secondary'
    }
    const id = response(
      game.sprites.actor(r.type),
      intent,
      r.combat?.disabled,
      game.tag(r.type, 'worker'),
    )
    if (id) {
      game.sound(id, { bus: 'unit' })
      return
    }
  }
  if (action === 'select') game.sound('select', { bus: 'ui' })
}
// The overview can inspect every house, including private rows. Only
// explicit battlefield-wide lines may be heard without a selected seat.
function broadcast(g: Client, id: string, priority = 1, cooldown = 1400) {
  if (id) g.sound(id, { bus: 'eva', priority, cooldown })
}
export function announce(g: Client, id: string, priority = 1, cooldown = 1400) {
  if (g.focus !== 0) broadcast(g, id, priority, cooldown)
}
export function globalSound(g: Client, key: string, at?: Point) {
  const name = g.sprites.sounds?.globals[key]
  if (name) g.sound(name, at ? { at } : { bus: 'ui' })
}
function localSound(g: Client, type: string, slot: string, at: Point) {
  const name = g.sprites.actor(type)?.sounds[slot]
  if (name) g.sound(name, { at })
  return name
}
const ready: Record<string, string> = {
  strike: 'nuclearmissileready',
  shield: 'ironcurtainready',
  force: 'forceshieldready',
  control: 'psychicdominatorready',
  storm: 'lightningstormready',
  teleport: 'chronosphereready',
  mutate: 'geneticmutatorready',
  airdrop: 'paratroopersready',
  scan: 'spyplaneready',
}
const launched: Record<string, string> = {
  strike: 'nuclearmissilelaunched',
  shield: 'ironcurtainactivated',
  force: 'forceshieldactivated',
  control: 'psychicdominatoractivated',
  storm: 'lightningstormcreated',
  teleport: 'chronosphereactivated',
  mutate: 'geneticmutatoractivated',
  scan: 'spyplaneenroute',
}
const detected: Record<string, string> = {
  strike: 'nuclearsilodetected',
  shield: 'ironcurtaindetected',
  teleport: 'chronospheredetected',
  storm: 'weatherdeviceready',
  control: 'psychicdominatordetected',
  mutate: 'geneticmutatordetected',
}
export const launchSounds: Record<string, string> = {
  strike: 'nukelaunch',
  teleport: 'chronospheremove',
  storm: 'weatherintro',
  mutate: 'geneticmutatoractivate',
  shield: 'ironcurtain',
  force: 'forceshield',
}
const rewards: Record<string, string> = {
  armor: 'cratearmour',
  firepower: 'cratefire',
  speed: 'cratespeed',
  heal: 'healcrate',
  money: 'cratemoney',
  veteran: 'cratepromote',
  unit: 'crateunit',
  reveal: 'cratereveal',
}
const bonuses: Record<string, string> = {
  armor: 'unitarmorupgraded',
  firepower: 'unitfirepowerupgraded',
  speed: 'unitspeedupgraded',
  veteran: 'unitpromoted',
}

function notice(g: Client, f: Extract<Signal, { type: 'battle:notice' }>) {
  if (g.focus === 0 && (f.kind.startsWith('production:') || f.kind === 'building:captured')) return
  const d = g.catalog[f.unit],
    ours = g.focus !== 0 && f.owner === g.player
  switch (f.kind) {
    case 'production:accepted':
      if (ours && !g.auto && d) announce(g, building(d) ? 'building' : 'training')
      break
    case 'production:ready':
      if (d && building(d)) announce(g, 'constructioncomplete', 2)
      break
    case 'unit:announced': {
      const sound = g.sprites.actor(f.unit)?.sounds.createsound
      // The base edition has the SEAL sample but lacks a SealCreated group.
      const cue =
        f.unit === 'ghost' && g.sprites.sounds?.groups.sealcreated
          ? 'sealcreated'
          : f.unit === 'ghost' && (!sound || !g.sprites.sounds?.groups[sound])
            ? 'chronocommandocreated'
            : sound
      if (cue) g.sound(cue, { bus: 'broadcast' })
      break
    }
    case 'production:delivered':
      announce(g, 'unitready', 1, 1800)
      if (f.factory) localSound(g, f.factory, 'createunitsound', f)
      break
    case 'production:primary':
      announce(g, 'primarybuildingselected', 2, 300)
      break
    case 'production:placed': {
      const cue = localSound(g, f.unit, 'createsound', f)
      if (cue !== 'placebuilding') g.sound('placebuilding', { bus: 'ui' })
      break
    }
    case 'unit:recycled':
      {
        const actor = g.sprites.actor(f.unit)
        const blast = actor?.explosions[0]
        const cue = actor?.sounds.diesound || (blast && g.sprites.animation('fx:' + blast)?.report)
        g.sound(cue || 'blast', { at: f })
        globalSound(g, 'entergrinder', f)
      }
      break
    case 'production:lost':
      announce(g, 'canceled')
      break
    case 'building:sold':
      announce(g, 'structuresold')
      globalSound(g, 'sell', f)
      break
    case 'player:defeated':
      if (!ours) broadcast(g, 'playerdefeated', 2)
      break
    case 'building:captured':
      if (ours)
        announce(
          g,
          g.sprites.actor(f.unit)?.captureEva ||
            (d?.group === 'civilian' ? 'techbuildingcaptured' : 'buildingcaptured'),
          2,
        )
      else if (d?.group === 'civilian') announce(g, 'techbuildinglost', 2)
      break
    case 'building:repaired':
      if (ours) announce(g, 'structurerepaired')
      globalSound(g, 'buildingrepaired', f)
      break
    case 'building:entered':
      if (g.tag(f.unit, 'engineer')) break
      if (g.view.rows.some((r) => r.x === f.x && r.y === f.y && g.tag(r.type, 'garrison'))) {
        announce(g, 'structuregarrisoned')
        globalSound(g, 'buildinggarrisoned', f)
      }
      break
    case 'building:infiltrated':
      if (ours)
        announce(
          g,
          (d?.power ?? 0) > 0
            ? 'buildinginfiltratedpowersabotaged'
            : d && g.tag(f.unit, 'refinery')
              ? 'buildinginfcashstolen'
              : d?.provides.includes('tech')
                ? 'buildinginftechstolen'
                : 'buildinginfiltrated',
          3,
        )
      else
        announce(
          g,
          (d?.power ?? 0) > 0
            ? 'powersabotaged'
            : d && g.tag(f.unit, 'refinery')
              ? 'cashstolen'
              : d?.producers.includes('infantry')
                ? 'firepowertechstolen'
                : d?.producers.includes('vehicle')
                  ? 'armortechstolen'
                  : 'technologystolen',
          2,
        )
      break
    case 'crate:collected': {
      // The observer has already checked sight at the pickup cell.
      // Crate sounds are global cues, even when the camera is elsewhere.
      const key = rewards[f.amount > 0 ? 'money' : f.unit]
      const cue = key && (g.sprites.sounds?.globals[key] ?? key)
      if (cue) g.sound(cue, { bus: 'broadcast' })
      if (ours && bonuses[f.unit]) announce(g, bonuses[f.unit]!)
      break
    }
    case 'bridge:repaired':
      broadcast(g, 'bridgerepaired')
      globalSound(g, 'repairbridge', f)
      break
    case 'ability:charging':
      if (detected[f.unit]) broadcast(g, detected[f.unit]!, 2, 3000)
      break
    case 'ability:ready':
      announce(
        g,
        f.unit === 'scan' && g.budget.faction === 'yuri' ? 'psychicrevealready' : (ready[f.unit] ?? ''),
        2,
      )
      break
    case 'ability:launched':
      // The global Yuri sample belongs to PDFXCLD. The ground ring and
      // impact sound follow at DominatorFireAtPercentage.
      if (f.unit === 'control') g.sound('psychicdominatoractivate', { bus: 'broadcast' })
      if (f.unit === 'strike') g.sound('nukesiren', { bus: 'broadcast' })
      break
    case 'ability:activated': {
      const reveal = f.unit === 'scan' && g.budget.faction === 'yuri'
      const line = launched[f.unit]
      if (!reveal && line && g.sprites.sounds?.eva[g.budget.faction]?.[line]) broadcast(g, line, 3)
      const name = reveal ? 'psychicrevealactivate' : launchSounds[f.unit]
      if (name) g.sound(name)
      break
    }
    case 'ability:impact':
      if (f.unit === 'airdrop') announce(g, 'reinforcementshavearrived', 2)
      if (f.unit === 'storm') g.sound('weatherstrike', { at: f })
      if (f.unit === 'strike') g.sound('nukeexplosion', { at: f })
      if (f.unit === 'control') g.sound('psychicdominatoropen')
      if (f.unit === 'teleport') g.sound('chronosphereopen', { at: f })
      break
    case 'unit:panic':
      if (f.unit)
        localSound(g, f.unit, 'voicespecialattack', f) || localSound(g, f.unit, 'voiceselect', f)
      break
    case 'unit:warpout':
      // The origin and arrival share one sample. Play it only at arrival.
      break
    case 'unit:teleport':
      if (!f.unit || !localSound(g, f.unit, 'chronoinsound', f)) globalSound(g, 'chronoin', f)
      break
    case 'unit:deployed':
      localSound(g, f.unit, 'deploysound', f)
      break
  }
}
export function signalSound(g: Client, f: Signal, lethal = false) {
  if (g.quiet) return
  switch (f.type) {
    case 'battle:notice':
      notice(g, f)
      return
    case 'game:ended': {
      if (g.focus === 0) {
        broadcast(g, 'battlecontrolterminated', 4)
        return
      }
      const result = g.view.info.outcome
      const won =
        (f.winner !== null && allied(g.rules, g.player, f.winner)) || result?.winners?.includes(g.player)
      announce(
        g,
        won
          ? 'youarevictorious'
          : f.winner || result?.winners
            ? 'youhavelost'
            : 'battlecontrolterminated',
        4,
      )
      return
    }
    case 'command:result':
      if (f.rejected && !g.auto) {
        g.sound('menuscold', { bus: 'ui' })
        announce(g, f.rejected === 'SITE_BLOCKED' ? 'cannotdeployhere' : 'unabletocomply')
      }
      return
    case 'battle:trace': {
      const style = g.sprites.trace(f.weapon),
        report = style?.report
      // Flare traces repeat as long as Boris paints the target.
      const airstrike = g.rules.strategy?.weapons[f.weapon]?.effect === 'airstrike'
      if (report?.length && (!airstrike || f.planes)) {
        const sound = report[(f.actor ?? 0) % report.length]!
        if (!g.sprites.sounds?.groups[sound]?.loop) {
          const welding = g.rules.strategy?.weapons[f.weapon]?.effect === 'drone-repair'
          if (airstrike) g.sound(sound)
          else g.sound(sound, welding ? { at: f, cooldown: 750 } : { at: f })
        }
      }
      if (f.planes && f.origin) {
        if (g.focus !== 0 && f.origin.owner === g.player) announce(g, 'airstrikeinitiated', 2)
        const team = g.catalog[f.origin.unit]?.strikeTeam
        const cue = team && g.sprites.trace(team.weapon)?.report?.[0]
        if (cue && team && !team.aircraft)
          for (let i = 0; i < f.planes; i++)
            g.sound(cue, {
              at: { x: f.aimX, y: f.aimY },
              delay: Math.max(1, team.arrival - 6 + i * team.spacing),
            })
      }
      return
    }
    case 'weapon:impact': {
      const style = f.weapon ? g.sprites.trace(f.weapon) : undefined
      const sound =
        style?.splashReport && !f.air && isWater(g, f) ? style.splashReport : style?.impactReport
      if (sound) g.sound(sound, { at: f })
      return
    }
    case 'control:acquired':
      globalSound(g, 'yurimindcontrol', f)
      return
    case 'control:released':
      globalSound(g, 'mindcleared', f)
      return
    case 'unit:destroyed':
    case 'unit:damaged': {
      const u = f.subject
      if (!u) return
      const own = g.focus !== 0 && u.owner === g.player,
        structure = building(g.catalog[u.unit]!)
      if (f.weapon && g.rules.strategy?.weapons[f.weapon]?.effect === 'erase') {
        if (f.type === 'unit:destroyed') {
          const sound = g.sprites.animation('fx:warpAway')?.report
          if (sound) g.sound(sound, { at: f })
          if (own && !structure) announce(g, 'unitlost', 1, 3200)
        }
        return
      }
      if (f.type === 'unit:damaged') {
        if (own && structure) {
          announce(g, 'ourbaseisunderattack', 3, 11500)
          const siren = g.sprites.sounds?.globals.baseunderattack
          if (siren) g.sound(siren, { cooldown: 11500 })
        } else if (g.focus !== 0 && !own && u.owner && structure && allied(g.rules, g.player, u.owner))
          announce(g, 'ourallyisunderattack', 2, 20000)
        else if (own && g.tag(u.unit, 'miner')) announce(g, 'oreminerunderattack', 3, 10500)
        const effect = g.sprites.actor(u.unit)?.sounds
        const hurt =
          effect?.damagesound ||
          effect?.voicefeedback ||
          (structure ? g.sprites.sounds?.globals.buildingdamage : undefined)
        if (hurt && !lethal) g.sound(hurt, { at: f, cooldown: structure ? 3200 : 4500 })
      } else {
        if (own && !structure && !g.tag(u.unit, 'insignificant')) announce(g, 'unitlost', 1, 3200)
        const s = g.sprites.actor(u.unit)?.sounds
        const sound =
          (f.weapon === 'crush' && s?.crushsound) ||
          (u.airborne && s?.voicecrashing) ||
          (isWater(g, f) && s?.sinkingsound) ||
          s?.diesound ||
          (structure && g.sprites.sounds?.globals.buildingdie)
        if (sound) g.sound(sound, { at: f, cooldown: 180 })
        const actor = g.sprites.actor(u.unit)
        const anim =
          structure || g.catalog[u.unit]?.group !== 'infantry'
            ? actor?.explosions[u.id % actor.explosions.length]
            : 'die' + deathEffect(g, u, f.weapon)
        const report = anim ? g.sprites.animation('fx:' + anim)?.report : undefined
        const delay = crashDelay(g, u)
        const impact =
          u.airborne && (isWater(g, f) ? g.sprites.animation('fx:h2o_exp1')?.report : s?.impactlandsound)
        if (impact) g.sound(impact, { at: f, delay })
        else if (report && report !== sound) g.sound(report, { at: f, cooldown: 175, delay })
        if (u.airborne && s?.crashingsound !== sound) localSound(g, u.unit, 'crashingsound', f)
      }
    }
  }
}

export function changedUnit(g: Client, r: Row, old?: Row) {
  const ours = g.focus !== 0 && r.owner === g.player && r.own
  const d = g.catalog[r.type]!,
    c = r.combat!,
    prev = old?.combat
  if (!prev) {
    if (ours && !building(d) && !g.tag(r.type, 'global-creation')) localSound(g, r.type, 'createsound', r)
    return
  }
  if ((prev.diving && c.surfaced) || (prev.surfaced && c.diving)) globalSound(g, 'cloak', r)
  if (c.attached === 'grapple' && !prev.attached) g.sound('squidattack', { at: r, cooldown: 2200 })
  if (c.warming && !prev.warming && building(d)) {
    const cue = g.sprites.animation('actor:' + r.type + ':special')?.report
    if (cue) g.sound(cue, { at: r })
  }
  if (
    d.special &&
    (r.own?.status?.charge ?? c.recharge?.charge) === d.charge &&
    (old?.own?.status?.charge ?? prev.recharge?.charge) !== d.charge
  ) {
    const cue = g.sprites.animation('actor:' + r.type + ':arming')?.report
    if (cue) g.sound(cue, { at: r })
  }
  if (r.own && c.rank > prev.rank) {
    if (ours) announce(g, 'unitpromoted', 2, 2200)
    globalSound(g, c.rank === 2 ? 'upgradeelite' : 'upgradeveteran', r)
  }
  if (c.disabled !== prev.disabled) {
    if (ours) {
      if (g.tag(r.type, 'robot'))
        announce(g, c.disabled ? 'robottanksoffline' : 'robottanksbackonline', 2, 10000)
      else if (d.powered && g.tag(r.type, 'guard') && c.disabled)
        announce(g, 'basedefensesoffline', 2, 13000)
      else if (d.powered && g.tag(r.type, 'superweapon') && d.special === 'storm' && c.disabled)
        announce(g, 'weathercontroloffline', 2, 10000)
    }
    localSound(g, r.type, c.disabled ? 'notworkingsound' : 'workingsound', r)
    localSound(g, r.type, c.disabled ? 'deactivatesound' : 'activatesound', r)
  }
  if (g.catalog[r.type]?.deployment) {
    if (c.deploymentFrame !== undefined && prev.deploymentFrame === undefined)
      localSound(g, r.type, c.deployed ? 'deploysound' : 'undeploysound', r)
  } else if (prev.deployed !== c.deployed)
    localSound(g, r.type, c.deployed ? 'deploysound' : 'undeploysound', r)
  if (prev.parked !== c.parked) localSound(g, r.type, c.parked ? 'auxsound2' : 'auxsound1', r)
  if (prev.passengers > 0 && !c.passengers && ours && g.tag(r.type, 'garrison'))
    announce(g, 'structureabandoned')
  if (prev.passengers !== c.passengers)
    localSound(
      g,
      r.type,
      c.passengers > prev.passengers ? 'entertransportsound' : 'leavetransportsound',
      r,
    )
  if (prev.facing !== c.facing) localSound(g, r.type, 'turretrotatesound', r)
  if (g.motion.get(r.id)?.engineStart === g.time) {
    const sound = g.sprites.actor(r.type)?.sounds.movesound
    if (sound && (isEngine(g, r) || !g.sprites.sounds?.groups[sound]?.loop))
      g.sound(sound, { at: r, cooldown: 120 })
  }
  if (old && (old.x !== r.x || old.y !== r.y) && isWater(g, r) !== isWater(g, old))
    localSound(g, r.type, isWater(g, r) ? 'enterwatersound' : 'leavewatersound', r)
  if (ours && old && old.hp < r.maxHp && r.hp === r.maxHp) {
    if (old.own?.status?.repairing) {
      announce(g, 'structurerepaired')
    } else if (old.own?.status?.mission?.kind === 'service') announce(g, 'unitrepaired')
  }
}
